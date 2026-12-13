import {
  MAX_CHAT_MESSAGE_LENGTH,
  foldChat,
  hasControlCharacters,
  type AgentChatSnapshot,
  type AgentSessionRecord,
  type ChatCommand,
  type ChatEntry,
  type ChatKey,
} from '../../domain';
import { HERDR_TIMED_OUT, HerdrCommandError } from '../agent-sessions/herdr';
import { TranscriptLocator } from '../agent-sessions/transcript-locator';
import { TranscriptTail } from '../agent-sessions/transcript-tail';
import { HandoffMessage, Handoffs } from './handoffs';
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
  /** How long to wait before asking Herdr again for a session it doesn't run. */
  lookupMs?: number;
  handoffStepMs?: number;
  handoffTimeoutMs?: number;
  handoffClearTimeoutMs?: number;
  handoffSettleMs?: number;
}

const DEFAULTS = { pollMs: 1000, watchMs: 30_000, lookupMs: 10_000 };
const MAX_CONTINUATIONS = 16;

export const ChatMessage = {
  notInHerdr: "This session doesn't run in Herdr, so mboard can only show it. Open it in its terminal to reply.",
  gone: 'That session has ended.',
  blocked: 'Claude is waiting at a prompt in the terminal. Answer it first.',
  busy: 'Wait for Claude to finish its turn first.',
  notWorking: "Claude isn't mid-turn, so there's nothing to stop.",
  notBlocked: "Claude isn't waiting at a prompt any more.",
  oneKey: 'Press one key at a time.',
  empty: 'Type a message first.',
  tooLong: `Messages can be up to ${MAX_CHAT_MESSAGE_LENGTH.toLocaleString('en')} characters.`,
  controlCharacters: 'Messages can’t hold control characters. Remove them and send it again.',
  timedOut: "Herdr didn't answer in time, so it may have gone through. Check the conversation before trying again.",
  noTranscript: "mboard can't find this session's conversation, so it can't hand off.",
  handoffRunning: HandoffMessage.running,
  handoffFailed: HandoffMessage.noNote,
};

interface Watched {
  key: string;
  record: AgentSessionRecord;
  transcript: string | null;
  entries: ChatEntry[];
  /** The pane Herdr runs the session in, kept apart from the agent so a failed read doesn't lose it. */
  paneId: string | null;
  agent: HerdrAgent | null;
  /** When to ask Herdr again for the session's pane, after it wasn't found. */
  lookupAt: number;
  screen: string | null;
  continuedAs: string | null;
  notice: string | null;
}

/** A session the conversation went on in after a clear, before the Agents view has seen it. */
interface Continuation {
  record: AgentSessionRecord;
  paneId: string;
}

function configDirOf(key: string): string {
  return key.slice(0, key.lastIndexOf(':'));
}

function messageOf(error: unknown): Error {
  if (error instanceof HerdrCommandError) {
    if (error.code === 'agent_blocked') return new Error(ChatMessage.blocked);
    if (error.code === 'agent_not_found') return new Error(ChatMessage.notInHerdr);
    if (error.code === HERDR_TIMED_OUT) return new Error(ChatMessage.timedOut);
  }
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * The chat drawer's service (ADR 0027): the conversation of one session at a time, read from its transcript while
 * the drawer watches it, and what the person sends, typed into the session through Herdr. A session that doesn't
 * run in Herdr can only be read. The pane is always the one main found for the session, never one the renderer
 * named, and each action checks what Herdr says the agent is doing just before it. Handoffs run on their own, by
 * pane, whether or not the drawer shows them. A clear or a handoff gives the pane a new session; the snapshot then
 * names it in `continuedAs`, and watching that key carries on in the same pane.
 */
export class AgentChatService {
  readonly #options: Required<
    Omit<AgentChatServiceOptions, 'handoffStepMs' | 'handoffTimeoutMs' | 'handoffClearTimeoutMs' | 'handoffSettleMs'>
  >;
  readonly #tail = new TranscriptTail();
  readonly #locator: TranscriptLocator;
  readonly #handoffs: Handoffs;
  readonly #listeners = new Set<(snapshot: AgentChatSnapshot) => void>();
  readonly #continuations = new Map<string, Continuation>();
  #watched: Watched | null = null;
  #watchedUntil = 0;
  #timer: ReturnType<typeof setInterval> | null = null;
  #polling: Promise<void> | null = null;
  #fingerprint = '';

  constructor(options: AgentChatServiceOptions) {
    this.#options = { ...DEFAULTS, ...options };
    this.#locator = new TranscriptLocator(options.elapsed);
    this.#handoffs = new Handoffs({
      herdr: options.herdr,
      elapsed: options.elapsed,
      onChange: (paneId) => this.#onHandoffChange(paneId),
      stepMs: options.handoffStepMs,
      writeTimeoutMs: options.handoffTimeoutMs,
      clearTimeoutMs: options.handoffClearTimeoutMs,
      settleMs: options.handoffSettleMs,
    });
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
    this.#timer ??= setInterval(() => void this.#tick(), this.#options.pollMs);
    if (this.#polling !== null) await this.#polling.catch(() => undefined);
    await this.poll();
    return this.#snapshot();
  }

  /** Stops following, when the drawer closes. Handoffs carry on. */
  unwatch(): void {
    this.#stopTimer();
    this.#release();
  }

  /** Sends `text` as the person's next message. Claude Code queues it when Claude is mid-turn. */
  async send(key: string, text: string): Promise<void> {
    const trimmed = text.trim();
    if (trimmed === '') throw new Error(ChatMessage.empty);
    if (trimmed.length > MAX_CHAT_MESSAGE_LENGTH) throw new Error(ChatMessage.tooLong);
    if (hasControlCharacters(trimmed)) throw new Error(ChatMessage.controlCharacters);
    const agent = await this.#agentFor(key);
    this.#refuseDuringHandoff(agent);
    if (agent.status === 'blocked') throw new Error(ChatMessage.blocked);
    await this.#prompt(agent, trimmed);
    this.#pollSoon();
  }

  /** Presses Esc once, which stops Claude's turn, and stops a handoff the turn was writing. */
  async interrupt(key: string): Promise<void> {
    const agent = await this.#agentFor(key);
    if (agent.status !== 'working') throw new Error(ChatMessage.notWorking);
    this.#handoffs.cancel(agent.paneId);
    await this.#sendKeys(agent, ['esc']);
    this.#pollSoon();
  }

  /** Presses one key to answer the prompt the session is blocked at. */
  async answer(key: string, keys: readonly ChatKey[]): Promise<void> {
    if (keys.length !== 1) throw new Error(ChatMessage.oneKey);
    const agent = await this.#agentFor(key);
    if (agent.status !== 'blocked') throw new Error(ChatMessage.notBlocked);
    await this.#sendKeys(agent, keys);
    this.#pollSoon();
  }

  /** Compacts or clears the session's context, or hands off to a fresh session and clears this one. */
  async command(key: string, command: ChatCommand): Promise<void> {
    const agent = await this.#agentFor(key);
    this.#refuseDuringHandoff(agent);
    if (agent.status === 'blocked') throw new Error(ChatMessage.blocked);
    if (agent.status !== 'idle' && agent.status !== 'done') throw new Error(ChatMessage.busy);
    if (command === 'compact') await this.#prompt(agent, '/compact');
    if (command === 'clear') await this.#prompt(agent, '/clear');
    if (command === 'handoff') await this.#startHandoff(key, agent);
    this.#pollSoon();
  }

  /** Reads everything once. Polls never overlap. */
  async poll(): Promise<void> {
    this.#polling ??= this.#refresh().finally(() => {
      this.#polling = null;
    });
    await this.#polling;
  }

  /** Moves every handoff on once, as its own timer does. */
  async stepHandoffs(): Promise<void> {
    await this.#handoffs.step();
  }

  close(): void {
    this.unwatch();
    this.#handoffs.close();
  }

  /** Follows the session with `key`, found before the one followed now is let go. */
  #follow(key: string): void {
    const continuation = this.#continuations.get(key);
    const record = this.#options.recordOf(key) ?? continuation?.record;
    if (record === undefined) throw new Error(ChatMessage.gone);
    this.#release();
    this.#watched = {
      key,
      record,
      transcript: null,
      entries: [],
      paneId: continuation?.paneId ?? null,
      agent: null,
      lookupAt: 0,
      screen: null,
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
      console.error('mboard could not read the agent chat:', error instanceof Error ? error.message : error);
    }
  }

  #pollSoon(): void {
    this.poll().catch((error: unknown) =>
      console.error('mboard could not read the agent chat:', error instanceof Error ? error.message : error),
    );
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
    if (this.#watched === watched) this.#publish();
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
    const read = await this.#tail.read(watched.transcript);
    if (read === null) return;
    if (read.restarted) watched.entries = foldChat([], read.entries);
    else if (read.entries.length > 0) watched.entries = foldChat(watched.entries, read.entries);
  }

  /**
   * Reads what Herdr says the session's pane is doing. A pane that now runs another session has moved on, after a
   * clear or a handoff: the snapshot names that session, and the pane keeps being followed. Herdr missing or not
   * answering counts as the session not running in Herdr, until it answers again; a session Herdr doesn't run is
   * looked for again only now and then.
   */
  async #readAgent(watched: Watched): Promise<void> {
    const { herdr } = this.#options;
    try {
      let agent = watched.paneId === null ? null : await herdr.get(watched.paneId);
      if (watched.paneId !== null && agent === null) watched.paneId = null;
      if (watched.paneId === null && this.#options.elapsed() >= watched.lookupAt) {
        agent = await herdr.findBySession(watched.record.sessionId);
        watched.paneId = agent?.paneId ?? null;
        if (agent === null) watched.lookupAt = this.#options.elapsed() + this.#options.lookupMs;
      }
      if (agent !== null) this.#noteContinuation(watched, agent);
      watched.agent = agent;
      watched.screen = agent?.status === 'blocked' ? await herdr.screen(agent.paneId).catch(() => null) : null;
    } catch {
      watched.agent = null;
      watched.screen = null;
    }
    watched.notice = this.#handoffs.takeNotice(watched.paneId) ?? watched.notice;
  }

  /** Names the session the pane runs now, when it isn't the one followed, and remembers it so it can be followed. */
  #noteContinuation(watched: Watched, agent: HerdrAgent): void {
    const sessionNow = this.#handoffs.freshSessionOf(agent.paneId) ?? agent.sessionId;
    if (sessionNow === null || sessionNow === watched.record.sessionId) return;
    const key = `${configDirOf(watched.key)}:${sessionNow}`;
    watched.continuedAs = key;
    this.#continuations.delete(key);
    this.#continuations.set(key, { record: { ...watched.record, sessionId: sessionNow }, paneId: agent.paneId });
    while (this.#continuations.size > MAX_CONTINUATIONS) {
      const oldest = this.#continuations.keys().next().value;
      if (oldest === undefined) break;
      this.#continuations.delete(oldest);
    }
  }

  #onHandoffChange(paneId: string): void {
    const watched = this.#watched;
    if (watched === null || watched.paneId !== paneId) return;
    watched.notice = this.#handoffs.takeNotice(paneId) ?? watched.notice;
    if (watched.agent !== null) this.#noteContinuation(watched, watched.agent);
    this.#publish();
  }

  async #startHandoff(key: string, agent: HerdrAgent): Promise<void> {
    const watched = this.#watched?.key === key ? this.#watched : null;
    const record = watched?.record ?? this.#options.recordOf(key);
    if (record === undefined) throw new Error(ChatMessage.gone);
    const transcript =
      watched?.transcript ??
      (await this.#locator.locate(record.configDir, record.sessionId, record.cwd))?.transcript ??
      null;
    if (transcript === null) throw new Error(ChatMessage.noTranscript);
    await this.#handoffs.start({ paneId: agent.paneId, sessionId: record.sessionId, transcript }, (prompt) =>
      this.#prompt(agent, prompt),
    );
  }

  #refuseDuringHandoff(agent: HerdrAgent): void {
    if (this.#handoffs.stageOf(agent.paneId) !== null) throw new Error(ChatMessage.handoffRunning);
  }

  /**
   * The agent running the session with `key`, read afresh from Herdr: the pane already followed when it still runs
   * the session, else the one `agent list` names for it.
   */
  async #agentFor(key: string): Promise<HerdrAgent> {
    const watched = this.#watched?.key === key ? this.#watched : null;
    const record = watched?.record ?? this.#options.recordOf(key) ?? this.#continuations.get(key)?.record;
    if (record === undefined) throw new Error(ChatMessage.gone);
    if (watched !== null) watched.notice = null;
    const { herdr } = this.#options;
    try {
      const followed = watched?.paneId == null ? null : await herdr.get(watched.paneId);
      const agent =
        followed !== null && followed.sessionId === record.sessionId
          ? followed
          : await herdr.findBySession(record.sessionId);
      if (agent === null) throw new Error(ChatMessage.notInHerdr);
      if (watched !== null) {
        watched.agent = agent;
        watched.paneId = agent.paneId;
      }
      return agent;
    } catch (error) {
      throw messageOf(error);
    }
  }

  async #prompt(agent: HerdrAgent, text: string): Promise<void> {
    try {
      await this.#options.herdr.prompt(agent.paneId, text);
    } catch (error) {
      throw messageOf(error);
    }
  }

  async #sendKeys(agent: HerdrAgent, keys: readonly ChatKey[]): Promise<void> {
    try {
      await this.#options.herdr.sendKeys(agent.paneId, keys);
    } catch (error) {
      throw messageOf(error);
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
      handoff: this.#handoffs.stageOf(watched.paneId),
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
      snapshot.entries[0]?.id,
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
