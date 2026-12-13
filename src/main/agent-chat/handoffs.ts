import {
  MAX_CHAT_MESSAGE_LENGTH,
  NO_HANDOFF_NOTE,
  handoffNoteOf,
  readHandoffNote,
  withoutControlCharacters,
  type HandoffNoteReading,
  type HandoffStage,
} from '../../domain';
import { HERDR_TIMED_OUT, HerdrCommandError } from '../agent-sessions/herdr';
import { TranscriptTail } from '../agent-sessions/transcript-tail';
import type { HerdrAgent, HerdrAgents } from './herdr-agents';

/** What the handoffs need. Timings are in milliseconds. */
export interface HandoffsOptions {
  herdr: Pick<HerdrAgents, 'get' | 'prompt'>;
  /** A clock that always runs. */
  elapsed: () => number;
  /** Called whenever a handoff moves on, fails or finishes, with its pane. */
  onChange: (paneId: string) => void;
  /** Called with what the person should hear when a handoff stops short. */
  onNotice: (notice: string) => void;
  stepMs?: number;
  /** How long Claude has to write its note. */
  writeTimeoutMs?: number;
  /** How long the pane has to start a fresh session after `/clear`. */
  clearTimeoutMs?: number;
}

const DEFAULTS = { stepMs: 1000, writeTimeoutMs: 5 * 60_000, clearTimeoutMs: 60_000 };
const MAX_UNSENT_NOTES = 16;

/** What the person is told when a handoff stops short. */
export const HandoffMessage = {
  running: 'A handoff is under way. Wait for it to finish.',
  noNote: "Claude didn't write its handoff note in time, so nothing was cleared.",
  emptyTurn: 'Claude ended its turn without writing a handoff note, so nothing was cleared.',
  busyAfterNote: 'The session stayed busy after Claude wrote its handoff note, so nothing was cleared.',
  movedOn: 'The session moved on before Claude wrote its handoff note, so nothing was cleared.',
  stopped: 'The handoff was stopped, and nothing was cleared.',
  failedTurn: "Claude's turn ended in an error before its handoff note, so nothing was cleared.",
  tooLong: "Claude's handoff note is too long to send on, so nothing was cleared.",
  clearFailed: "mboard couldn't clear the session after Claude wrote its handoff note, so nothing was cleared.",
  noFreshSession:
    "The session didn't start afresh after /clear, so the handoff note wasn't sent. It is kept in the chat to send yourself.",
  freshNotReady:
    "The fresh session wasn't ready for the handoff note within a minute. It is kept in the chat to send yourself.",
  noteFailed: "mboard couldn't send the handoff note to the fresh session. It is kept in the chat to send yourself.",
  noteMayHaveSent:
    "Herdr didn't answer in time, so the handoff note may not have reached the fresh session. It is kept in the chat in case.",
};

/** The message that asks Claude for a handoff note, as its whole reply. */
export const HANDOFF_PROMPT = [
  'Write a handoff note for continuing this work in a fresh session, as your whole reply, in Markdown.',
  'Cover the goal, what is done, what is left with next steps, decisions made and why, open questions,',
  'and the files that matter. Write it so someone with no memory of this conversation can carry on. Change nothing.',
].join(' ');

/** The message that starts the fresh session after a handoff, carrying the note. */
export function continuationPrompt(note: string): string {
  return `Here is the handoff note from the previous session on this work. Read it, then carry on from where it leaves off.\n\n${withoutControlCharacters(note)}`;
}

/** The session a handoff starts from: its pane, its id and its transcript. */
export interface HandoffTarget {
  paneId: string;
  sessionId: string;
  transcript: string;
}

interface Job extends HandoffTarget {
  stage: HandoffStage;
  /** Whether the ask is still being sent, so no step reads the job yet. */
  isAsking: boolean;
  startedAt: number;
  stageStartedAt: number;
  tail: TranscriptTail;
  reading: HandoffNoteReading;
  note: string | null;
  /** When Claude's turn ended with the note, from which the session has as long again to be ready for `/clear`. */
  noteSeenAt: number | null;
  /** The session the pane runs after `/clear`, once one other than the original is seen. */
  freshSessionId: string | null;
}

const isReady = (agent: HerdrAgent): boolean => agent.status === 'idle' || agent.status === 'done';

/**
 * The handoffs under way (ADR 0027), one per pane, each run by main on its own clock whether or not the chat drawer
 * shows it. A handoff asks Claude for a note and reads it from the transcript after that ask. Once Claude's turn has
 * ended with the note written, and the pane still runs that session and is idle, it types `/clear`. Once the pane
 * runs a fresh session and is idle, it sends that session the note. Each step that types moves the stage on first,
 * so no step runs twice. A handoff that stops short tells the person why; one that stops after `/clear` keeps the
 * note, by pane, for the person to send.
 */
export class Handoffs {
  readonly #options: Required<HandoffsOptions>;
  readonly #jobs = new Map<string, Job>();
  /** The messages carrying notes a handoff couldn't send, by the session they belong in. */
  readonly #unsentNotes = new Map<string, string>();
  #timer: ReturnType<typeof setInterval> | null = null;
  #stepping: Promise<void> | null = null;
  #isClosed = false;

  constructor(options: HandoffsOptions) {
    this.#options = { ...DEFAULTS, ...options };
  }

  /**
   * Starts a handoff on the target's pane: marks where its transcript ends, then calls `ask` to send the handoff
   * prompt. Rejects, starting nothing, when one is already under way there or `ask` fails.
   */
  async start(target: HandoffTarget, ask: (prompt: string) => Promise<void>): Promise<void> {
    if (this.#jobs.has(target.paneId)) throw new Error(HandoffMessage.running);
    const now = this.#options.elapsed();
    const job: Job = {
      ...target,
      stage: 'writing',
      isAsking: true,
      startedAt: now,
      stageStartedAt: now,
      tail: new TranscriptTail(),
      reading: NO_HANDOFF_NOTE,
      note: null,
      noteSeenAt: null,
      freshSessionId: null,
    };
    this.#jobs.set(target.paneId, job);
    try {
      await job.tail.read(job.transcript);
      await ask(HANDOFF_PROMPT);
    } catch (error) {
      if (this.#isCurrent(job)) this.#jobs.delete(target.paneId);
      throw error;
    }
    if (!this.#isCurrent(job)) return;
    job.isAsking = false;
    this.#startTimer();
    this.#options.onChange(target.paneId);
  }

  /** Where the handoff on `paneId` has got to, or `null` when none is under way. */
  stageOf(paneId: string | null): HandoffStage | null {
    return paneId === null ? null : (this.#jobs.get(paneId)?.stage ?? null);
  }

  /** The session the handoff on `paneId` cleared to, once the pane runs it. */
  freshSessionOf(paneId: string | null): string | null {
    return paneId === null ? null : (this.#jobs.get(paneId)?.freshSessionId ?? null);
  }

  /** The message carrying a note a handoff couldn't send to `sessionId`, for the person to send themselves. */
  unsentNoteOf(sessionId: string): string | null {
    return this.#unsentNotes.get(sessionId) ?? null;
  }

  /** Forgets the note kept for `sessionId` in `paneId`, once the person has sent something there. */
  forgetUnsentNote(paneId: string, sessionId: string | null): void {
    if (sessionId !== null && this.#unsentNotes.delete(sessionId)) this.#options.onChange(paneId);
  }

  /**
   * Stops the handoff on `paneId` while Claude is still writing its note, when the person stops Claude's turn.
   * Returns whether it did: after `/clear`, a handoff can't be stopped.
   */
  cancel(paneId: string): boolean {
    const job = this.#jobs.get(paneId);
    if (job?.stage !== 'writing') return false;
    this.#fail(job, HandoffMessage.stopped);
    return true;
  }

  /** Moves every handoff on once. Steps never overlap. */
  async step(): Promise<void> {
    this.#stepping ??= this.#stepAll().finally(() => {
      this.#stepping = null;
    });
    await this.#stepping;
  }

  /** Stops every handoff for good, when mboard quits. */
  close(): void {
    this.#isClosed = true;
    this.#stopTimer();
    this.#jobs.clear();
    this.#unsentNotes.clear();
  }

  async #stepAll(): Promise<void> {
    for (const job of this.#jobs.values()) {
      if (job.isAsking) continue;
      try {
        if (job.stage === 'writing') await this.#stepWriting(job);
        else if (job.stage === 'clearing') await this.#stepClearing(job);
      } catch (error) {
        console.error('mboard could not move a handoff on:', error instanceof Error ? error.name : 'error');
      }
    }
    if (this.#jobs.size === 0) this.#stopTimer();
  }

  /** The agent in the job's pane, `null` when the pane is gone, or `undefined` when Herdr can't say right now. */
  async #agentOf(job: Job): Promise<HerdrAgent | null | undefined> {
    try {
      return await this.#options.herdr.get(job.paneId);
    } catch {
      return undefined;
    }
  }

  /** Whether `job` is still the handoff under way in its pane, and not one stopped or replaced while a step waited. */
  #isCurrent(job: Job): boolean {
    return this.#jobs.get(job.paneId) === job;
  }

  async #stepWriting(job: Job): Promise<void> {
    const read = await job.tail.read(job.transcript).catch(() => undefined);
    if (!this.#isCurrent(job)) return;
    if (read === null) return this.#fail(job, HandoffMessage.movedOn);
    if (read !== undefined) {
      job.reading = readHandoffNote(read.restarted ? NO_HANDOFF_NOTE : job.reading, read.entries, HANDOFF_PROMPT);
    }
    if (job.reading.state === 'abandoned') return this.#fail(job, HandoffMessage.stopped);
    if (job.reading.state === 'failed') return this.#fail(job, HandoffMessage.failedTurn);

    const agent = await this.#agentOf(job);
    if (!this.#isCurrent(job)) return;
    const now = this.#options.elapsed();
    if (agent === null || (agent?.sessionId != null && agent.sessionId !== job.sessionId)) {
      return this.#fail(job, HandoffMessage.movedOn);
    }
    const note = handoffNoteOf(job.reading);
    if (note === null && job.reading.state === 'final') return this.#fail(job, HandoffMessage.emptyTurn);
    if (note !== null) job.noteSeenAt ??= now;
    const runsTheSession = agent !== undefined && agent.sessionId === job.sessionId;
    if (note !== null && runsTheSession && isReady(agent)) {
      if (continuationPrompt(note).length > MAX_CHAT_MESSAGE_LENGTH) return this.#fail(job, HandoffMessage.tooLong);
      this.#advance(job, 'clearing', now);
      job.note = note;
      await this.#typeClear(job);
      return;
    }
    if (job.noteSeenAt === null && now - job.startedAt > this.#options.writeTimeoutMs) {
      this.#fail(job, HandoffMessage.noNote);
    } else if (job.noteSeenAt !== null && now - job.noteSeenAt > this.#options.writeTimeoutMs) {
      this.#fail(job, HandoffMessage.busyAfterNote);
    }
  }

  async #stepClearing(job: Job): Promise<void> {
    const agent = await this.#agentOf(job);
    if (!this.#isCurrent(job)) return;
    const now = this.#options.elapsed();
    if (agent === null) return this.#failKeepingNote(job, HandoffMessage.noFreshSession);
    const sessionNow = agent?.sessionId ?? null;
    if (job.freshSessionId === null && sessionNow !== null && sessionNow !== job.sessionId) {
      job.freshSessionId = sessionNow;
      this.#options.onChange(job.paneId);
    }
    const isFreshAndReady =
      agent !== undefined && job.freshSessionId !== null && sessionNow === job.freshSessionId && isReady(agent);
    if (isFreshAndReady) {
      this.#advance(job, 'continuing', now);
      await this.#typeNote(job);
      return;
    }
    if (now - job.stageStartedAt > this.#options.clearTimeoutMs) {
      const notice = job.freshSessionId === null ? HandoffMessage.noFreshSession : HandoffMessage.freshNotReady;
      this.#failKeepingNote(job, notice);
    }
  }

  #advance(job: Job, stage: HandoffStage, now: number): void {
    job.stage = stage;
    job.stageStartedAt = now;
    this.#options.onChange(job.paneId);
  }

  /** Types `/clear`, once. When Herdr doesn't answer in time it may have run, so the handoff waits to see. */
  async #typeClear(job: Job): Promise<void> {
    try {
      await this.#type(job, '/clear');
    } catch (error) {
      if (!this.#isCurrent(job) || (error instanceof HerdrCommandError && error.code === HERDR_TIMED_OUT)) return;
      this.#fail(job, HandoffMessage.clearFailed);
    }
  }

  /** Types the note into the fresh session, once, and finishes the handoff. */
  async #typeNote(job: Job): Promise<void> {
    try {
      await this.#type(job, continuationPrompt(job.note ?? ''));
      this.#finish(job);
    } catch (error) {
      if (!this.#isCurrent(job)) return;
      const timedOut = error instanceof HerdrCommandError && error.code === HERDR_TIMED_OUT;
      this.#failKeepingNote(job, timedOut ? HandoffMessage.noteMayHaveSent : HandoffMessage.noteFailed);
    }
  }

  async #type(job: Job, text: string): Promise<void> {
    if (this.#isClosed) throw new Error('mboard is quitting.');
    await this.#options.herdr.prompt(job.paneId, text);
  }

  #finish(job: Job): void {
    if (!this.#isCurrent(job)) return;
    this.#jobs.delete(job.paneId);
    this.#options.onChange(job.paneId);
  }

  #fail(job: Job, notice: string): void {
    if (!this.#isCurrent(job)) return;
    this.#jobs.delete(job.paneId);
    this.#options.onNotice(notice);
    this.#options.onChange(job.paneId);
  }

  /**
   * Fails a handoff after `/clear`, keeping the note for the session it belongs in: the fresh one when the pane ran
   * it, else the one it was written in, whose context `/clear` may not have emptied.
   */
  #failKeepingNote(job: Job, notice: string): void {
    if (!this.#isCurrent(job)) return;
    if (job.note !== null) {
      const sessionId = job.freshSessionId ?? job.sessionId;
      this.#unsentNotes.delete(sessionId);
      this.#unsentNotes.set(sessionId, continuationPrompt(job.note));
      while (this.#unsentNotes.size > MAX_UNSENT_NOTES) {
        const oldest = this.#unsentNotes.keys().next().value;
        if (oldest === undefined) break;
        this.#unsentNotes.delete(oldest);
      }
    }
    this.#fail(job, notice);
  }

  #startTimer(): void {
    this.#timer ??= setInterval(() => void this.step(), this.#options.stepMs);
  }

  #stopTimer(): void {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
  }
}
