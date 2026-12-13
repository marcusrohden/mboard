import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import {
  claudeAppSessionLink,
  isAgentSessionId,
  type AgentSession,
  type AgentSessionOpened,
  type AgentSessionRecord,
} from '../../domain';
import type { RunHerdr } from './herdr';

const RESUME_COOL_DOWN_MS = 30_000;
const LEADING_DASHES_AND_SPACE = /^[\s-]+/;

export const OpenMessage = {
  notOpenable: 'mboard can open sessions from the Claude app or from a terminal in Herdr, and this one is neither.',
  noClaudeAppLink: "This session doesn't carry a link the Claude app gave it, so mboard can't open it there.",
  notInHerdr: (pid: number) => `Process ${pid} isn't running in a Herdr pane, so there's nothing to bring forward.`,
  invalidSession: "This session's id isn't one mboard can hand to a shell, so it can't be resumed.",
  unknownFolder: "This session didn't record its folder, and Claude Code resumes a session from its own folder.",
  alreadyResuming: 'This session is already being resumed. Give it a few seconds to appear.',
  alreadyRunning: 'Another process still has this session open. Resuming it again would damage its transcript.',
  noNewTab: "Herdr didn't report the new tab, so the session wasn't resumed.",
};

/** What the opener needs from the rest of main. */
export interface AgentSessionOpenerOptions {
  runHerdr: RunHerdr;
  /** The parent pid of a process, or `null` when it can't be read. */
  parentPid(pid: number): Promise<number | null>;
  /** Whether a live process, other than a spare, has the session open now. */
  isSessionRunning(configDir: string, sessionId: string): Promise<boolean>;
  /** Hands a `claude://` link to the system, which opens it in the Claude app. */
  openExternal(url: string): Promise<void>;
  /** A clock that always runs, for the resume cool-down. */
  elapsed: () => number;
  /** The home folder, whose `.claude` is the config folder Claude Code uses without `CLAUDE_CONFIG_DIR`. */
  home?: string;
}

interface HerdrPane {
  pane_id: string;
  tab_id: string;
  workspace_id: string;
  agent?: string | null;
}

interface HerdrProcessInfo {
  shell_pid?: number | null;
  foreground_processes?: readonly { pid: number }[];
}

/**
 * Opens an agent session where it lives (ADR 0022).
 *
 * - **A Claude app session** opens in the app, through the `claude://` link built from the id the app gave it.
 * - **A running CLI session** gets its Herdr pane brought forward: the pane whose foreground processes include the
 *   session's pid, or whose shell is the session's parent. It is never resumed a second time, since two processes
 *   writing one transcript damage it.
 * - **An ended CLI session** is resumed once, in a new focused Herdr tab, in its own folder and config folder. A
 *   second resume is refused while one is under way (the new process takes a few seconds to register) or while any
 *   live process has the session open.
 *
 * The one command typed into the new pane's shell holds only a session id checked to be a UUID. A pane Herdr can't
 * describe, such as one that closed mid-search, is skipped rather than failing the search. `~/.claude` is compared by
 * its real path, so a symlinked one still counts as the folder Claude Code uses without `CLAUDE_CONFIG_DIR`.
 */
export class AgentSessionOpener {
  readonly #options: AgentSessionOpenerOptions;
  readonly #defaultConfigDir: Promise<string>;
  readonly #recentResumes = new Map<string, number>();

  constructor(options: AgentSessionOpenerOptions) {
    this.#options = options;
    const defaultConfigDir = path.join(options.home ?? homedir(), '.claude');
    this.#defaultConfigDir = realpath(defaultConfigDir).catch(() => defaultConfigDir);
  }

  /** @throws Error with a user-presentable message when the session can't be opened. */
  async open({ state, record }: Pick<AgentSession, 'state' | 'record'>): Promise<AgentSessionOpened> {
    if (record.entrypoint === 'claude-desktop') return this.#openInClaude(record);
    if (record.entrypoint !== 'cli') throw new Error(OpenMessage.notOpenable);
    return state === 'ended' || !record.alive ? this.#resume(record) : this.#focus(record);
  }

  async #openInClaude(record: AgentSessionRecord): Promise<AgentSessionOpened> {
    const link = claudeAppSessionLink(record.hostSessionId);
    if (link === null) throw new Error(OpenMessage.noClaudeAppLink);
    await this.#options.openExternal(link);
    return 'openedInClaude';
  }

  async #focus(record: AgentSessionRecord): Promise<AgentSessionOpened> {
    const pane = await this.#findPane(record.pid);
    if (pane === null) throw new Error(OpenMessage.notInHerdr(record.pid));
    const { runHerdr } = this.#options;
    await runHerdr(['workspace', 'focus', pane.workspace_id]);
    await runHerdr(['tab', 'focus', pane.tab_id]);
    await runHerdr(['agent', 'focus', pane.pane_id]).catch(() => null);
    return 'focusedInHerdr';
  }

  async #resume(record: AgentSessionRecord): Promise<AgentSessionOpened> {
    if (!isAgentSessionId(record.sessionId)) throw new Error(OpenMessage.invalidSession);
    if (record.cwd === null || !path.isAbsolute(record.cwd)) throw new Error(OpenMessage.unknownFolder);

    this.#forgetOldResumes();
    const key = `${record.configDir}\u0000${record.sessionId}`;
    if (this.#recentResumes.has(key)) throw new Error(OpenMessage.alreadyResuming);
    this.#recentResumes.set(key, this.#options.elapsed());
    try {
      if (await this.#options.isSessionRunning(record.configDir, record.sessionId))
        throw new Error(OpenMessage.alreadyRunning);
      await this.#launchResume(record, record.cwd);
      return 'resumedInHerdr';
    } catch (error) {
      this.#recentResumes.delete(key);
      throw error;
    }
  }

  async #launchResume(record: AgentSessionRecord, cwd: string): Promise<void> {
    const label = (record.name ?? '').replace(LEADING_DASHES_AND_SPACE, '') || 'Claude session';
    const args = ['tab', 'create', '--cwd', cwd, '--label', label, '--focus'];
    if (path.resolve(record.configDir) !== (await this.#defaultConfigDir))
      args.push('--env', `CLAUDE_CONFIG_DIR=${record.configDir}`);
    const created = await this.#options.runHerdr(args);
    const paneId = paneIdOf(created);
    if (paneId === null) throw new Error(OpenMessage.noNewTab);
    await this.#options.runHerdr(['pane', 'run', paneId, `claude --resume ${record.sessionId}`]);
  }

  #forgetOldResumes(): void {
    const now = this.#options.elapsed();
    for (const [key, startedAt] of this.#recentResumes) {
      if (now - startedAt >= RESUME_COOL_DOWN_MS) this.#recentResumes.delete(key);
    }
  }

  async #findPane(pid: number): Promise<HerdrPane | null> {
    const { runHerdr } = this.#options;
    const parentPid = await this.#options.parentPid(pid);
    const workspaces = listAt<{ workspace_id: string }>(await runHerdr(['workspace', 'list']), 'workspaces');
    const paneLists = await Promise.all(
      workspaces.map(async (workspace) =>
        listAt<HerdrPane>(
          await runHerdr(['pane', 'list', '--workspace', workspace.workspace_id]).catch(() => null),
          'panes',
        ),
      ),
    );
    const panes = paneLists.flat();
    const agentPanesFirst = [...panes.filter((pane) => pane.agent), ...panes.filter((pane) => !pane.agent)];
    const infos = await Promise.all(
      agentPanesFirst.map(async (pane) =>
        processInfoOf(await runHerdr(['pane', 'process-info', '--pane', pane.pane_id]).catch(() => null)),
      ),
    );
    const index = infos.findIndex((info) => hostsProcess(info, pid, parentPid));
    return index === -1 ? null : (agentPanesFirst[index] ?? null);
  }
}

function hostsProcess(info: HerdrProcessInfo | null, pid: number, parentPid: number | null): boolean {
  if (info === null) return false;
  if ((info.foreground_processes ?? []).some((process) => process.pid === pid)) return true;
  return parentPid !== null && info.shell_pid === parentPid;
}

function resultOf(reply: unknown): Record<string, unknown> | null {
  const result = (reply as { result?: unknown } | null)?.result;
  return typeof result === 'object' && result !== null ? (result as Record<string, unknown>) : null;
}

function listAt<Item>(reply: unknown, key: string): Item[] {
  const list = resultOf(reply)?.[key];
  return Array.isArray(list) ? (list as Item[]) : [];
}

function processInfoOf(reply: unknown): HerdrProcessInfo | null {
  const info = resultOf(reply)?.['process_info'];
  return typeof info === 'object' && info !== null ? (info as HerdrProcessInfo) : null;
}

function paneIdOf(reply: unknown): string | null {
  const paneId = (resultOf(reply)?.['root_pane'] as { pane_id?: unknown } | undefined)?.pane_id;
  return typeof paneId === 'string' && paneId !== '' ? paneId : null;
}
