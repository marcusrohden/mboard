import {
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
  stepMs?: number;
  /** How long Claude has to write its note. */
  writeTimeoutMs?: number;
  /** How long the pane has to start a fresh session after `/clear`. */
  clearTimeoutMs?: number;
  /** How long Claude must stay idle with its note written, when its turn was too quick to be seen working. */
  settleMs?: number;
}

const DEFAULTS = { stepMs: 1000, writeTimeoutMs: 5 * 60_000, clearTimeoutMs: 60_000, settleMs: 3000 };

/** What the person is told when a handoff stops short. */
export const HandoffMessage = {
  running: 'A handoff is under way. Wait for it to finish.',
  noNote: "Claude didn't write its handoff note in time, so nothing was cleared.",
  movedOn: 'The session moved on before Claude wrote its handoff note, so nothing was cleared.',
  stopped: 'The handoff was stopped, and nothing was cleared.',
  clearFailed: "mboard couldn't clear the session after Claude wrote its handoff note. Check the terminal.",
  noFreshSession: "The session didn't start afresh after /clear, so the handoff note wasn't sent.",
  noteFailed: "mboard couldn't send the handoff note to the fresh session. Check the terminal.",
  mayHaveSent: "Herdr didn't answer in time, so the handoff may be half done. Check the terminal.",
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
  startedAt: number;
  stageStartedAt: number;
  tail: TranscriptTail;
  reading: HandoffNoteReading;
  /** Whether Herdr has said Claude is working since the note was asked for, so an idle reading is after its turn. */
  sawWorking: boolean;
  /** Since when Claude has been idle with a note written, or `null`. */
  idleWithNoteSince: number | null;
  note: string | null;
  /** The session the pane runs after `/clear`, once one other than the original is seen. */
  freshSessionId: string | null;
}

const isReady = (agent: HerdrAgent): boolean => agent.status === 'idle' || agent.status === 'done';

/**
 * The handoffs under way (ADR 0027), one per pane, each run by main on its own clock whether or not the chat drawer
 * shows it. A handoff asks Claude for a note, reads it from the transcript after that ask, clears the session once
 * Claude has finished its turn, and sends the note to the fresh session the pane then runs. Each step that types
 * into the pane moves the stage on first, so no step runs twice, and a failure ends the handoff with a notice for
 * the pane.
 */
export class Handoffs {
  readonly #options: Required<HandoffsOptions>;
  readonly #jobs = new Map<string, Job>();
  readonly #notices = new Map<string, string>();
  #timer: ReturnType<typeof setInterval> | null = null;
  #stepping: Promise<void> | null = null;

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
      startedAt: now,
      stageStartedAt: now,
      tail: new TranscriptTail(),
      reading: NO_HANDOFF_NOTE,
      sawWorking: false,
      idleWithNoteSince: null,
      note: null,
      freshSessionId: null,
    };
    this.#jobs.set(target.paneId, job);
    this.#notices.delete(target.paneId);
    try {
      await job.tail.read(job.transcript);
      await ask(HANDOFF_PROMPT);
    } catch (error) {
      this.#jobs.delete(target.paneId);
      throw error;
    }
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

  /** Stops the handoff on `paneId`, when the person stops Claude's turn. */
  cancel(paneId: string): void {
    if (this.#jobs.has(paneId)) this.#fail(paneId, HandoffMessage.stopped);
  }

  /** Takes what the person should hear about the last handoff on `paneId`, once. */
  takeNotice(paneId: string | null): string | null {
    if (paneId === null) return null;
    const notice = this.#notices.get(paneId) ?? null;
    this.#notices.delete(paneId);
    return notice;
  }

  /** Moves every handoff on once. Steps never overlap. */
  async step(): Promise<void> {
    this.#stepping ??= this.#stepAll().finally(() => {
      this.#stepping = null;
    });
    await this.#stepping;
  }

  close(): void {
    this.#stopTimer();
    this.#jobs.clear();
  }

  async #stepAll(): Promise<void> {
    for (const job of this.#jobs.values()) {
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

  async #stepWriting(job: Job): Promise<void> {
    const now = this.#options.elapsed();
    const read = await job.tail.read(job.transcript).catch(() => undefined);
    if (read === null) return this.#fail(job.paneId, HandoffMessage.movedOn);
    if (read !== undefined) {
      const reading = read.restarted ? NO_HANDOFF_NOTE : job.reading;
      job.reading = readHandoffNote(reading, read.entries, HANDOFF_PROMPT);
    }

    const agent = await this.#agentOf(job);
    if (agent === null || (agent?.sessionId != null && agent.sessionId !== job.sessionId)) {
      return this.#fail(job.paneId, HandoffMessage.movedOn);
    }
    if (agent?.status === 'working') job.sawWorking = true;
    const note = handoffNoteOf(job.reading);
    const isIdleWithNote = note !== null && agent !== undefined && isReady(agent);
    job.idleWithNoteSince = isIdleWithNote ? (job.idleWithNoteSince ?? now) : null;
    const hasSettled = job.idleWithNoteSince !== null && now - job.idleWithNoteSince >= this.#options.settleMs;

    if (note !== null && isIdleWithNote && (job.sawWorking || hasSettled)) {
      this.#advance(job, 'clearing', now);
      job.note = note;
      await this.#type(job, '/clear', HandoffMessage.clearFailed);
      return;
    }
    if (now - job.startedAt > this.#options.writeTimeoutMs) this.#fail(job.paneId, HandoffMessage.noNote);
  }

  async #stepClearing(job: Job): Promise<void> {
    const now = this.#options.elapsed();
    const agent = await this.#agentOf(job);
    if (agent === null) return this.#fail(job.paneId, HandoffMessage.noFreshSession);
    const sessionNow = agent?.sessionId ?? null;
    if (job.freshSessionId === null && sessionNow !== null && sessionNow !== job.sessionId) {
      job.freshSessionId = sessionNow;
      this.#options.onChange(job.paneId);
    }
    const isFreshAndReady =
      agent !== undefined && job.freshSessionId !== null && sessionNow === job.freshSessionId && isReady(agent);
    if (isFreshAndReady && job.note !== null) {
      this.#advance(job, 'continuing', now);
      if (await this.#type(job, continuationPrompt(job.note), HandoffMessage.noteFailed)) this.#finish(job.paneId);
      return;
    }
    if (now - job.stageStartedAt > this.#options.clearTimeoutMs) this.#fail(job.paneId, HandoffMessage.noFreshSession);
  }

  #advance(job: Job, stage: HandoffStage, now: number): void {
    job.stage = stage;
    job.stageStartedAt = now;
    this.#options.onChange(job.paneId);
  }

  /** Types `text` into the job's pane, once. Ends the handoff with `failure` when Herdr refuses it. */
  async #type(job: Job, text: string, failure: string): Promise<boolean> {
    try {
      await this.#options.herdr.prompt(job.paneId, text);
      return true;
    } catch (error) {
      const timedOut = error instanceof HerdrCommandError && error.code === HERDR_TIMED_OUT;
      this.#fail(job.paneId, timedOut ? HandoffMessage.mayHaveSent : failure);
      return false;
    }
  }

  #finish(paneId: string): void {
    this.#jobs.delete(paneId);
    this.#options.onChange(paneId);
  }

  #fail(paneId: string, notice: string): void {
    this.#jobs.delete(paneId);
    this.#notices.set(paneId, notice);
    this.#options.onChange(paneId);
  }

  #startTimer(): void {
    this.#timer ??= setInterval(() => void this.step(), this.#options.stepMs);
  }

  #stopTimer(): void {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
  }
}
