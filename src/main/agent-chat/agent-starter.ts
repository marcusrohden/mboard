import { randomBytes } from 'node:crypto';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import {
  MAX_CHAT_MESSAGE_LENGTH,
  agentTabLabel,
  configDirLabel,
  hasControlCharacters,
  herdrAgentName,
  type AgentStartChoices,
  type AgentStartRequest,
  type AgentStartResult,
} from '../../domain';
import { HerdrCommandError, type RunHerdr } from '../agent-sessions/herdr';

/** What starting agents needs from the rest of main. Timings are in milliseconds. */
export interface AgentStarterOptions {
  runHerdr: RunHerdr;
  /** The Claude config folders the Agents view reads, by their real paths. */
  configDirs(): Promise<string[]>;
  home: string;
  /** Asks the person for a folder with the system's folder picker, or `null` when they cancel. */
  pickFolder(): Promise<string | null>;
  /** Resolves with whether the Agents view knows the session with `key`, after waiting a little for it to. */
  awaitSession(key: string): Promise<boolean>;
  /** Tells the person how a start that waited on them went, wherever they are in mboard. */
  onNotice(notice: string): void;
  sleep?: (milliseconds: number) => Promise<void>;
  isDirectory?: (folder: string) => Promise<boolean>;
  randomSuffix?: () => string;
  startTimeoutMs?: number;
  readyTimeoutMs?: number;
  sessionTimeoutMs?: number;
}

const DEFAULTS = { startTimeoutMs: 60_000, readyTimeoutMs: 5 * 60_000, sessionTimeoutMs: 20_000 };
const SESSION_POLL_MS = 500;
const HERDR_SLACK_MS = 10_000;
const MAX_PICKED_FOLDERS = 16;

/** What the person is told when an agent can't be started, or how one that waited went. */
export const AgentStartMessage = {
  notPicked: 'Choose the folder again, with Choose folder.',
  notFolder: "That folder isn't there any more. Choose another.",
  unknownConfig: "mboard doesn't know that Claude config folder. Choose one from the list.",
  empty: 'Write a first message for the agent.',
  tooLong: `The first message can be up to ${MAX_CHAT_MESSAGE_LENGTH.toLocaleString('en')} characters.`,
  controlCharacters: 'The first message can’t hold control characters.',
  noTab: "Herdr didn't open a tab for the agent. Check that Herdr is running.",
  notStarted: "Claude didn't start in Herdr, so mboard closed the tab it opened.",
  sentAfterWait: (label: string) => `mboard sent your first message to the new agent in ${label}.`,
  notReady: (label: string) =>
    `The new agent in ${label} wasn't ready within five minutes, so mboard didn't send your first message.`,
};

const defaultSleep = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

async function isFolder(folder: string): Promise<boolean> {
  try {
    return (await stat(folder)).isDirectory();
  } catch {
    return false;
  }
}

type Reply = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Reply {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringAt(value: unknown, ...keys: string[]): string | null {
  let current: unknown = value;
  for (const key of keys) current = isRecord(current) ? current[key] : undefined;
  return typeof current === 'string' ? current : null;
}

/** The pane, tab and workspace of a tab Herdr opened. */
interface OpenedTab {
  paneId: string;
  tabId: string;
  workspaceId: string | null;
}

/**
 * Starts new Claude Code agents in Herdr from the Agents view (ADR 0029). The person picks the folder with the
 * system's folder picker, which main remembers, so the renderer can't name a folder of its own; picks one of the
 * Claude config folders mboard reads; and writes the first message, since Herdr only knows a session once it has had
 * one. mboard opens a tab for the agent without taking focus, starts Claude in it, sends the message, and returns the
 * session's key for the chat to open on. If Claude asks something first, such as whether to trust the folder, mboard
 * shows that tab in Herdr and sends the message once Claude is ready.
 */
export class AgentStarter {
  readonly #options: Required<AgentStarterOptions>;
  readonly #picked: string[] = [];

  constructor(options: AgentStarterOptions) {
    this.#options = {
      ...DEFAULTS,
      sleep: defaultSleep,
      isDirectory: isFolder,
      randomSuffix: () => randomBytes(3).toString('hex'),
      ...options,
    };
  }

  /** The Claude config folders an agent can run under, shown as the person knows them. */
  async choices(): Promise<AgentStartChoices> {
    const dirs = await this.#options.configDirs();
    return { configDirs: dirs.map((dir) => ({ path: dir, label: configDirLabel(dir, this.#options.home) })) };
  }

  /** Asks the person for the folder to start an agent in, and remembers it as one they chose. */
  async pickFolder(): Promise<string | null> {
    const folder = await this.#options.pickFolder();
    if (folder === null) return null;
    const resolved = path.resolve(folder);
    const index = this.#picked.indexOf(resolved);
    if (index !== -1) this.#picked.splice(index, 1);
    this.#picked.push(resolved);
    if (this.#picked.length > MAX_PICKED_FOLDERS) this.#picked.shift();
    return resolved;
  }

  /** Starts an agent as `request` says. Rejects with what to fix when it can't, and starts nothing then. */
  async start(request: AgentStartRequest): Promise<AgentStartResult> {
    const message = await this.#validate(request);
    const label = agentTabLabel(path.basename(request.folder));
    const tab = await this.#openTab(request, label);
    const name = herdrAgentName(path.basename(request.folder), this.#options.randomSuffix());
    try {
      await this.#options.runHerdr(
        [
          'agent',
          'start',
          name,
          '--kind',
          'claude',
          '--pane',
          tab.paneId,
          '--timeout',
          String(this.#options.startTimeoutMs),
        ],
        { timeoutMs: this.#options.startTimeoutMs + HERDR_SLACK_MS },
      );
    } catch (error) {
      if (error instanceof HerdrCommandError && error.code === 'agent_not_ready') {
        await this.#show(tab);
        void this.#sendWhenReady(tab, message, label);
        return { kind: 'waiting' };
      }
      await this.#options.runHerdr(['tab', 'close', tab.tabId]).catch(() => null);
      throw new Error(AgentStartMessage.notStarted);
    }
    await this.#options.runHerdr(['agent', 'prompt', tab.paneId, '--', message]);
    const sessionId = await this.#sessionOf(tab.paneId);
    if (sessionId === null) return { kind: 'sent' };
    const key = `${request.configDir}:${sessionId}`;
    return (await this.#options.awaitSession(key)) ? { kind: 'started', key } : { kind: 'sent' };
  }

  /** The first message, trimmed, once the folder is one the person picked and the config folder one mboard reads. */
  async #validate(request: AgentStartRequest): Promise<string> {
    const message = request.message.trim();
    if (message === '') throw new Error(AgentStartMessage.empty);
    if (message.length > MAX_CHAT_MESSAGE_LENGTH) throw new Error(AgentStartMessage.tooLong);
    if (hasControlCharacters(message)) throw new Error(AgentStartMessage.controlCharacters);
    if (!this.#picked.includes(path.resolve(request.folder))) throw new Error(AgentStartMessage.notPicked);
    if (!(await this.#options.isDirectory(request.folder))) throw new Error(AgentStartMessage.notFolder);
    if (!(await this.#options.configDirs()).includes(request.configDir)) {
      throw new Error(AgentStartMessage.unknownConfig);
    }
    return message;
  }

  /**
   * Opens a tab for the agent in the folder, without taking focus. It runs under the chosen config folder, named
   * through `CLAUDE_CONFIG_DIR` unless it is `~/.claude`, which Claude Code uses when none is named.
   */
  async #openTab(request: AgentStartRequest, label: string): Promise<OpenedTab> {
    const isDefault = request.configDir === path.join(this.#options.home, '.claude');
    const env = isDefault ? [] : ['--env', `CLAUDE_CONFIG_DIR=${request.configDir}`];
    const reply = await this.#options
      .runHerdr(['tab', 'create', '--cwd', request.folder, '--label', label, '--no-focus', ...env])
      .catch(() => null);
    const paneId = stringAt(reply, 'result', 'root_pane', 'pane_id');
    const tabId = stringAt(reply, 'result', 'tab', 'tab_id');
    if (paneId === null || tabId === null) throw new Error(AgentStartMessage.noTab);
    return { paneId, tabId, workspaceId: stringAt(reply, 'result', 'tab', 'workspace_id') };
  }

  /** Brings the agent's tab to the front in Herdr, so the person can answer what Claude asks there. */
  async #show(tab: OpenedTab): Promise<void> {
    const { runHerdr } = this.#options;
    if (tab.workspaceId !== null) await runHerdr(['workspace', 'focus', tab.workspaceId]).catch(() => null);
    await runHerdr(['tab', 'focus', tab.tabId]).catch(() => null);
  }

  /** Waits for Claude to be ready after the person answered it, then sends the first message, and says how it went. */
  async #sendWhenReady(tab: OpenedTab, message: string, label: string): Promise<void> {
    const { runHerdr, readyTimeoutMs, onNotice } = this.#options;
    try {
      await runHerdr(
        ['agent', 'wait', tab.paneId, '--until', 'idle', '--until', 'done', '--timeout', String(readyTimeoutMs)],
        { timeoutMs: readyTimeoutMs + HERDR_SLACK_MS },
      );
      await runHerdr(['agent', 'prompt', tab.paneId, '--', message]);
      onNotice(AgentStartMessage.sentAfterWait(label));
    } catch {
      onNotice(AgentStartMessage.notReady(label));
    }
  }

  /** The Claude Code session the agent in `paneId` runs, once Herdr knows it, or `null` if it doesn't in time. */
  async #sessionOf(paneId: string): Promise<string | null> {
    const { runHerdr, sleep, sessionTimeoutMs } = this.#options;
    for (let waited = 0; waited <= sessionTimeoutMs; waited += SESSION_POLL_MS) {
      const reply = await runHerdr(['agent', 'get', paneId]).catch(() => null);
      const sessionId = stringAt(reply, 'result', 'agent', 'agent_session', 'value');
      if (sessionId !== null && /^[0-9a-f-]{36}$/i.test(sessionId)) return sessionId;
      await sleep(SESSION_POLL_MS);
    }
    return null;
  }
}
