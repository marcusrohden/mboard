import {
  claudeAppSessionLink,
  type AgentSession,
  type AgentSessionOpened,
  type AgentSessionRecord,
} from '../../domain';
import type { RunHerdr } from './herdr';

export const OpenMessage = {
  notOpenable: 'mboard can open sessions from the Claude app or from a terminal in Herdr, and this one is neither.',
  noClaudeAppLink: "This session doesn't carry a link the Claude app gave it, so mboard can't open it there.",
  notInHerdr: (pid: number) => `Process ${pid} isn't running in a Herdr pane, so there's nothing to bring forward.`,
};

/** What the opener needs from the rest of main. */
export interface AgentSessionOpenerOptions {
  runHerdr: RunHerdr;
  /** The parent pid of a process, or `null` when it can't be read. */
  parentPid(pid: number): Promise<number | null>;
  /** Hands a `claude://` link to the system, which opens it in the Claude app. */
  openExternal(url: string): Promise<void>;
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
 * Opens a running agent session where it lives (ADR 0022, ADR 0023).
 *
 * - **A Claude app session** opens in the app, through the `claude://` link built from the id the app gave it.
 * - **A CLI session** gets its Herdr pane brought forward: the pane whose foreground processes include the
 *   session's pid, or whose shell is the session's parent. A pane Herdr can't describe, such as one that closed
 *   mid-search, is skipped rather than failing the search.
 */
export class AgentSessionOpener {
  readonly #options: AgentSessionOpenerOptions;

  constructor(options: AgentSessionOpenerOptions) {
    this.#options = options;
  }

  /** @throws Error with a user-presentable message when the session can't be opened. */
  async open({ record }: Pick<AgentSession, 'record'>): Promise<AgentSessionOpened> {
    if (record.entrypoint === 'claude-desktop') return this.#openInClaude(record);
    if (record.entrypoint !== 'cli') throw new Error(OpenMessage.notOpenable);
    return this.#focus(record);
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
