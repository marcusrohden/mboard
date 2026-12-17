import { herdrAgentForSession, type HerdrAgentStatus, type TerminalKey } from '../../domain';
import { HerdrCommandError, type RunHerdr } from '../agent-sessions/herdr';

/** A coding agent Herdr sees in one of its panes. */
export interface HerdrAgent {
  paneId: string;
  status: HerdrAgentStatus;
  /** The Claude Code session it runs, when Herdr knows it. */
  sessionId: string | null;
}

const STATUSES: readonly HerdrAgentStatus[] = ['idle', 'working', 'blocked', 'done', 'unknown'];
/** A Claude Code session id. Anything else Herdr reports is ignored, since it ends up in keys and file paths. */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCREEN_LINES = 40;

type Reply = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Reply {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function agentOf(value: unknown): HerdrAgent | null {
  if (!isRecord(value) || typeof value['pane_id'] !== 'string') return null;
  const status = STATUSES.includes(value['agent_status'] as HerdrAgentStatus)
    ? (value['agent_status'] as HerdrAgentStatus)
    : 'unknown';
  const session = value['agent_session'];
  const reported = isRecord(session) ? session['value'] : null;
  const sessionId = typeof reported === 'string' && SESSION_ID.test(reported) ? reported : null;
  return { paneId: value['pane_id'], status, sessionId };
}

function resultOf(reply: unknown): Reply | null {
  return isRecord(reply) && isRecord(reply['result']) ? reply['result'] : null;
}

/**
 * The coding agents running in Herdr, through its CLI (ADR 0027). Every command names its pane by the id Herdr
 * gave it, never by anything the renderer sent. Message text comes straight after the pane id, the place Herdr always
 * reads as the text, so text that looks like an option is typed as it is. Herdr has no `--` separator: one there
 * would be typed as the message and the real text refused as an unknown option.
 */
export class HerdrAgents {
  readonly #run: RunHerdr;

  constructor(run: RunHerdr) {
    this.#run = run;
  }

  /** The Claude agents in every Herdr pane, within `timeoutMs` when given. */
  async list(options?: { timeoutMs?: number }): Promise<HerdrAgent[]> {
    const agents = resultOf(await this.#run(['agent', 'list'], options))?.['agents'];
    return Array.isArray(agents) ? agents.flatMap((agent) => agentOf(agent) ?? []) : [];
  }

  /** The agent running the Claude Code session `sessionId`, if one is, picked as every view picks it (ADR 0070). */
  async findBySession(sessionId: string): Promise<HerdrAgent | null> {
    return herdrAgentForSession(await this.list(), sessionId);
  }

  /**
   * The agent in `paneId` now, or `null` when Herdr says the pane or its agent is gone. Rejects when Herdr can't be
   * asked, so a caller can tell "gone" from "can't tell right now".
   */
  async get(paneId: string): Promise<HerdrAgent | null> {
    try {
      return agentOf(resultOf(await this.#run(['agent', 'get', paneId]))?.['agent']);
    } catch (error) {
      if (error instanceof HerdrCommandError && error.code?.endsWith('_not_found') === true) return null;
      throw error;
    }
  }

  /** Types `text` into the agent and submits it, as the person would. Rejects while the agent is blocked. */
  async prompt(paneId: string, text: string): Promise<void> {
    await this.#run(['agent', 'prompt', paneId, text]);
  }

  /**
   * Types `text` into the pane as it is, without submitting it, as when writing an answer at a prompt, which `prompt`
   * refuses while the agent is blocked.
   */
  async typeText(paneId: string, text: string): Promise<void> {
    await this.#run(['pane', 'send-text', paneId, text]);
  }

  /** Presses `keys` in the agent's terminal, one after another. */
  async sendKeys(paneId: string, keys: readonly TerminalKey[]): Promise<void> {
    await this.#run(['agent', 'send-keys', paneId, ...keys]);
  }

  /**
   * The processes in the foreground of the pane `paneId`, by pid and the name they were started as, such as `claude`,
   * or `null` when Herdr says the pane is gone.
   */
  async foregroundProcesses(paneId: string): Promise<{ pid: number; name: string }[] | null> {
    try {
      const info = resultOf(await this.#run(['pane', 'process-info', '--pane', paneId]))?.['process_info'];
      const processes = isRecord(info) ? info['foreground_processes'] : undefined;
      if (!Array.isArray(processes)) return [];
      return processes.flatMap((process) => {
        if (!isRecord(process) || typeof process['pid'] !== 'number') return [];
        const name = typeof process['argv0'] === 'string' ? process['argv0'] : '';
        return [{ pid: process['pid'], name }];
      });
    } catch (error) {
      if (error instanceof HerdrCommandError && error.code?.endsWith('_not_found') === true) return null;
      throw error;
    }
  }

  /** Closes the pane `paneId`, and whatever still runs in it. */
  async closePane(paneId: string): Promise<void> {
    await this.#run(['pane', 'close', paneId]);
  }

  /** The agent's screen as it shows now, as text. */
  async screen(paneId: string): Promise<string> {
    const reply = await this.#run(['agent', 'read', paneId, '--source', 'visible', '--lines', String(SCREEN_LINES)]);
    if (reply === null) return '';
    return typeof reply === 'string' ? reply : JSON.stringify(reply);
  }
}
