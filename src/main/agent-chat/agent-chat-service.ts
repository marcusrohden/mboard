import {
  MAX_CHAT_MESSAGE_LENGTH,
  foldChat,
  latestReply,
  type AgentChatSnapshot,
  type AgentSessionRecord,
  type ChatCommand,
  type ChatEntry,
  type ChatKey,
  type HandoffStage,
} from '../../domain';
import { HerdrCommandError } from '../agent-sessions/herdr';
import { TranscriptLocator } from '../agent-sessions/transcript-locator';
import { TranscriptTail } from '../agent-sessions/transcript-tail';
import type { HerdrAgent, HerdrAgents } from './herdr-agents';

/** What the chat service needs from the rest of main. Timings are in milliseconds. */
export interface AgentChatServiceOptions {
  herdr: Pick<HerdrAgents, 'findBySession' | 'get' | 'prompt' | 'sendKeys' | 'screen'>;
  /** The record of the session with this key, as the Agents view last saw it. */
  recordOf(key: string): AgentSessionRecord | undefined;
  /** A clock that always runs, for watch periods and handoff time limits. */
  elapsed: () => number;
  pollMs?: number;
  watchMs?: number;
  handoffTimeoutMs?: number;
}

const DEFAULTS = { pollMs: 1000, watchMs: 30_000, handoffTimeoutMs: 5 * 60_000 };

export const ChatMessage = {
  notInHerdr: "This session doesn't run in Herdr, so mboard can only show it. Open it in its terminal to reply.",
  gone: 'That session has ended.',
  blocked: 'Claude is waiting at a prompt in the terminal. Answer it first.',
  busy: 'Wait for Claude to finish its turn first.',
  empty: 'Type a message first.',
  tooLong: `Messages can be up to ${MAX_CHAT_MESSAGE_LENGTH.toLocaleString('en')} characters.`,
  handoffRunning: 'A handoff is already under way.',
  handoffFailed: "Claude didn't write its handoff note in time, so nothing was cleared.",
};

const HANDOFF_PROMPT = [
  'Write a handoff note for continuing this work in a fresh session, as your whole reply, in Markdown.',
  'Cover the goal, what is done, what is left with next steps, decisions made and why, open questions,',
  'and the files that matter. Write it so someone with no memory of this conversation can carry on. Change nothing.',
].join(' ');

/** The message that starts the fresh session after a handoff, carrying the note. */
export function continuationPrompt(note: string): string {
  return `Here is the handoff note from the previous session on this work. Read it, then carry on from where it leaves off.\n\n${note}`;
}

interface Handoff {
  stage: HandoffStage;
  startedAt: number;
  /** How many lines the conversation had when the note was asked for, so the note is a reply after it. */
  askedAfter: number;
  note: string | null;
}

interface Watched {
  key: string;
  record: AgentSessionRecord;
  transcript: string | null;
  entries: ChatEntry[];
  agent: HerdrAgent | null;
  screen: string | null;
  handoff: Handoff | null;
  continuedAs: string | null;
  notice: string | null;
}

function configDirOf(key: string): string {
  return key.slice(0, key.lastIndexOf(':'));
}

/**
 * The chat drawer's service (ADR 0027): the conversation of one session at a time, read from its transcript while
 * the drawer watches it, and what the person sends, typed into the session through Herdr. A session that doesn't
 * run in Herdr can only be read. The pane is always the one main found for the session, never one the renderer
 * named. A clear or a handoff gives the pane a new session; the snapshot then names it in `continuedAs`.
 */
export class AgentChatService {
  readonly #options: Required<AgentChatServiceOptions>;
  readonly #tail = new TranscriptTail();
  readonly #locator: TranscriptLocator;
  readonly #listeners = new Set<(snapshot: AgentChatSnapshot) => void>();
  #watched: Watched | null = null;
  #watchedUntil = 0;
  #timer: ReturnType<typeof setInterval> | null = null;
  #polling: Promise<void> | null = null;
  #fingerprint = '';

  constructor(options: AgentChatServiceOptions) {
    this.#options = { ...DEFAULTS, ...options };
    this.#locator = new TranscriptLocator(options.elapsed);
  }

  onChange(listener: (snapshot: AgentChatSnapshot) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Starts following the session with `key`, or keeps following it for another watch period. */
  async watch(key: string): Promise<AgentChatSnapshot> {
    if (this.#watched?.key !== key) this.#follow(key);
    this.#watchedUntil = this.#options.elapsed() + this.#options.watchMs;
    if (this.#timer === null) this.#timer = setInterval(() => void this.#tick(), this.#options.pollMs);
    await this.poll();
    return this.#snapshot();
  }

  /** Stops following, when the drawer closes. */
  unwatch(): void {
    this.#stopTimer();
    this.#release();
  }

  /** Sends `text` as the person's next message. */
  async send(key: string, text: string): Promise<void> {
    const trimmed = text.trim();
    if (trimmed === '') throw new Error(ChatMessage.empty);
    if (trimmed.length > MAX_CHAT_MESSAGE_LENGTH) throw new Error(ChatMessage.tooLong);
    const agent = await this.#agentFor(key);
    await this.#prompt(agent, trimmed);
    void this.poll();
  }

  /** Presses Esc once, which stops Claude's turn. */
  async interrupt(key: string): Promise<void> {
    const agent = await this.#agentFor(key);
    await this.#options.herdr.sendKeys(agent.paneId, ['esc']);
    void this.poll();
  }

  /** Presses `keys` to answer the prompt the session is blocked at. */
  async answer(key: string, keys: readonly ChatKey[]): Promise<void> {
    const agent = await this.#agentFor(key);
    await this.#options.herdr.sendKeys(agent.paneId, keys);
    void this.poll();
  }

  /** Compacts or clears the session's context, or hands off to a fresh session and clears this one. */
  async command(key: string, command: ChatCommand): Promise<void> {
    const agent = await this.#agentFor(key);
    if (agent.status === 'working') throw new Error(ChatMessage.busy);
    if (command === 'compact') await this.#prompt(agent, '/compact');
    if (command === 'clear') await this.#prompt(agent, '/clear');
    if (command === 'handoff') await this.#startHandoff(key, agent);
    void this.poll();
  }

  /** Reads everything once. Polls never overlap. */
  async poll(): Promise<void> {
    if (this.#polling === null) {
      this.#polling = this.#refresh().finally(() => {
        this.#polling = null;
      });
    }
    await this.#polling;
  }

  close(): void {
    this.unwatch();
  }

  #follow(key: string): void {
    this.#release();
    const record = this.#options.recordOf(key);
    if (record === undefined) throw new Error(ChatMessage.gone);
    this.#watched = {
      key,
      record,
      transcript: null,
      entries: [],
      agent: null,
      screen: null,
      handoff: null,
      continuedAs: null,
      notice: null,
    };
    this.#fingerprint = '';
  }

  #release(): void {
    if (this.#watched?.transcript) this.#tail.forget(this.#watched.transcript);
    this.#watched = null;
  }

  async #tick(): Promise<void> {
    if (this.#options.elapsed() > this.#watchedUntil) {
      this.#stopTimer();
      return;
    }
    try {
      await this.poll();
    } catch (error) {
      console.error('mboard could not read the agent chat:', error);
    }
  }

  #stopTimer(): void {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
  }

  async #refresh(): Promise<void> {
    const watched = this.#watched;
    if (watched === null) return;
    await this.#readTranscript(watched);
    await this.#readAgent(watched);
    await this.#advanceHandoff(watched);
    this.#publish();
  }

  async #readTranscript(watched: Watched): Promise<void> {
    if (watched.transcript === null) {
      const location = await this.#locator.locate(
        watched.record.configDir,
        watched.record.sessionId,
        watched.record.cwd,
      );
      watched.transcript = location?.transcript ?? null;
    }
    if (watched.transcript === null) return;
    const entries = await this.#tail.readNew(watched.transcript);
    if (entries !== null && entries.length > 0) watched.entries = foldChat(watched.entries, entries);
  }

  /**
   * Follows the session's pane. A pane that now runs another session has moved on, after a clear or a handoff:
   * the snapshot names that session, and the pane keeps being followed so a handoff can finish there.
   */
  async #readAgent(watched: Watched): Promise<void> {
    const { herdr } = this.#options;
    let current = watched.agent === null ? null : await herdr.get(watched.agent.paneId);
    const sessionNow = current?.sessionId ?? null;
    if (sessionNow !== null && sessionNow !== watched.record.sessionId) {
      watched.continuedAs = `${configDirOf(watched.key)}:${sessionNow}`;
    }
    if (current === null || (sessionNow !== watched.record.sessionId && watched.continuedAs === null)) {
      current = await herdr.findBySession(watched.record.sessionId);
    }
    watched.agent = current;
    watched.screen = current?.status === 'blocked' ? await herdr.screen(current.paneId).catch(() => null) : null;
  }

  async #startHandoff(key: string, agent: HerdrAgent): Promise<void> {
    const watched = this.#watched;
    if (watched === null || watched.key !== key) throw new Error(ChatMessage.gone);
    if (watched.handoff !== null) throw new Error(ChatMessage.handoffRunning);
    await this.#prompt(agent, HANDOFF_PROMPT);
    watched.handoff = {
      stage: 'writing',
      startedAt: this.#options.elapsed(),
      askedAfter: watched.entries.length,
      note: null,
    };
  }

  /**
   * Moves a handoff on: once Claude has written its note and finished its turn, clears the session; once the pane
   * runs a fresh session and it is ready, sends it the note. Gives up, clearing nothing, if no note comes in time.
   */
  async #advanceHandoff(watched: Watched): Promise<void> {
    const handoff = watched.handoff;
    const agent = watched.agent;
    if (handoff === null || agent === null) return;
    const isReady = agent.status === 'idle' || agent.status === 'done';
    if (handoff.stage === 'writing') {
      const note = latestReply(watched.entries.slice(handoff.askedAfter));
      if (note !== null && isReady) {
        await this.#options.herdr.prompt(agent.paneId, '/clear');
        watched.handoff = { ...handoff, stage: 'clearing', note };
      } else if (this.#options.elapsed() - handoff.startedAt > this.#options.handoffTimeoutMs) {
        watched.handoff = null;
        watched.notice = ChatMessage.handoffFailed;
      }
      return;
    }
    if (handoff.stage === 'clearing' && watched.continuedAs !== null && isReady && handoff.note !== null) {
      await this.#options.herdr.prompt(agent.paneId, continuationPrompt(handoff.note));
      watched.handoff = { ...handoff, stage: 'continuing' };
      return;
    }
    if (handoff.stage === 'continuing') watched.handoff = null;
  }

  async #agentFor(key: string): Promise<HerdrAgent> {
    const watched = this.#watched?.key === key ? this.#watched : null;
    if (watched !== null) watched.notice = null;
    const record = watched?.record ?? this.#options.recordOf(key);
    if (record === undefined) throw new Error(ChatMessage.gone);
    const agent = await this.#options.herdr.findBySession(record.sessionId);
    if (agent === null) throw new Error(ChatMessage.notInHerdr);
    if (watched !== null) watched.agent = agent;
    return agent;
  }

  async #prompt(agent: HerdrAgent, text: string): Promise<void> {
    if (agent.status === 'blocked') throw new Error(ChatMessage.blocked);
    try {
      await this.#options.herdr.prompt(agent.paneId, text);
    } catch (error) {
      if (error instanceof HerdrCommandError && error.code === 'agent_blocked') throw new Error(ChatMessage.blocked);
      if (error instanceof HerdrCommandError && error.code === 'agent_not_found')
        throw new Error(ChatMessage.notInHerdr);
      throw error;
    }
  }

  #snapshot(): AgentChatSnapshot {
    const watched = this.#watched;
    if (watched === null) {
      return { key: '', entries: [], status: null, screen: null, handoff: null, continuedAs: null, notice: null };
    }
    return {
      key: watched.key,
      entries: watched.entries,
      status: watched.agent?.status ?? null,
      screen: watched.screen,
      handoff: watched.handoff?.stage ?? null,
      continuedAs: watched.continuedAs,
      notice: watched.notice,
    };
  }

  #publish(): void {
    const snapshot = this.#snapshot();
    const fingerprint = JSON.stringify([
      snapshot.key,
      snapshot.entries.length,
      snapshot.entries.at(-1)?.id,
      snapshot.status,
      snapshot.screen,
      snapshot.handoff,
      snapshot.continuedAs,
      snapshot.notice,
    ]);
    if (fingerprint === this.#fingerprint) return;
    this.#fingerprint = fingerprint;
    for (const listener of this.#listeners) listener(snapshot);
  }
}
