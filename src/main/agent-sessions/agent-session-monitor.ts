import {
  agentSessionKey,
  agentSessionState,
  compareAgentSessions,
  emptyAgentSessionActivity,
  foldAgentSessionActivity,
  isUnusedSpare,
  oneRecordPerSession,
  type AgentSession,
  type AgentSessionActivity,
  type AgentSessionRecord,
  type AgentSessionsSnapshot,
} from '../../domain';
import { SessionLiveness, type ProcessInspector } from './process-inspector';
import { readSessionRecords } from './session-records';
import { SubagentScanner } from './subagent-scanner';
import { TranscriptLocator, type TranscriptLocation } from './transcript-locator';
import { TranscriptTail } from './transcript-tail';

/** How the monitor reads time, finds config folders and polls. Timings are in milliseconds. */
export interface AgentSessionMonitorOptions {
  /** The Claude config folders to read, asked again on every poll. */
  configDirs(): Promise<string[]>;
  inspector: ProcessInspector;
  /** The main process's clock, as epoch milliseconds, for session times. */
  now(): number;
  /** A clock that always runs, for watch periods and the heartbeat, even when `now` is fixed for a test. */
  elapsed?: () => number;
  pollMs?: number;
  /** How long a watch lasts without being renewed. */
  watchMs?: number;
  /** How often a snapshot is pushed even when nothing changed, so the view's times move on. */
  heartbeatMs?: number;
  /** How long an ended session stays in view. */
  endedRetentionMs?: number;
  /** After this long without writes, a running subagent is quiet. */
  subagentStaleMs?: number;
}

const DEFAULTS = {
  elapsed: () => performance.now(),
  pollMs: 1000,
  watchMs: 30_000,
  heartbeatMs: 15_000,
  endedRetentionMs: 60_000,
  subagentStaleMs: 10 * 60_000,
};
const RECENT_DONE_MULTIPLIER = 5;
const ABANDONED_MULTIPLIER = 6;

/**
 * Keeps a live picture of every agent session on this Mac and its subagents, from the files Claude Code writes
 * (ADR 0022). It polls only while watched: the Agents view renews a watch while it shows, so nothing is read while
 * the view is closed or the window is hidden. It tells listeners when something they'd see changed, and at least
 * every heartbeat while watched. What it keeps for a session is released once the session has ended and left the
 * view, so memory stays flat however long mboard runs.
 */
export class AgentSessionMonitor {
  readonly #options: Required<AgentSessionMonitorOptions>;
  readonly #liveness: SessionLiveness;
  readonly #tail = new TranscriptTail();
  readonly #scanner = new SubagentScanner(this.#tail);
  readonly #locator: TranscriptLocator;
  readonly #sessions = new Map<string, AgentSession>();
  readonly #activities = new Map<string, AgentSessionActivity>();
  readonly #locations = new Map<string, TranscriptLocation>();
  readonly #releasedRecords = new Set<string>();
  /** When each ended session was first seen ended, on the `elapsed` clock, which decides when it is let go. */
  readonly #endedSince = new Map<string, number>();
  readonly #listeners = new Set<(snapshot: AgentSessionsSnapshot) => void>();
  #snapshot: AgentSessionsSnapshot;
  #fingerprint = '';
  #lastPublishedAt = Number.NEGATIVE_INFINITY;
  #timer: ReturnType<typeof setInterval> | null = null;
  #watchedUntil = 0;
  #polling: Promise<void> | null = null;

  constructor(options: AgentSessionMonitorOptions) {
    this.#options = { ...DEFAULTS, ...options };
    this.#liveness = new SessionLiveness(options.inspector);
    this.#locator = new TranscriptLocator(this.#options.elapsed);
    this.#snapshot = { sessions: [], now: options.now() };
  }

  snapshot(): AgentSessionsSnapshot {
    return this.#snapshot;
  }

  /** The session with this key as last seen, including an ended one still in view. */
  session(key: string): AgentSession | undefined {
    return this.#sessions.get(key);
  }

  onChange(listener: (snapshot: AgentSessionsSnapshot) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Starts polling, or keeps it going for another watch period, and resolves with a fresh snapshot. */
  async watch(): Promise<AgentSessionsSnapshot> {
    this.#watchedUntil = this.#options.elapsed() + this.#options.watchMs;
    if (this.#timer === null) this.#timer = setInterval(() => void this.#tick(), this.#options.pollMs);
    await this.poll();
    return this.#snapshot;
  }

  /** Stops polling until the next watch. */
  unwatch(): void {
    this.#watchedUntil = 0;
    this.#stopTimer();
  }

  /** Reads everything once. Polls never overlap: a poll asked for while one runs waits for it. */
  async poll(): Promise<void> {
    if (this.#polling === null) {
      this.#polling = this.#refresh().finally(() => {
        this.#polling = null;
      });
    }
    await this.#polling;
  }

  /** How many sessions and transcripts are kept, for checking that memory stays flat. */
  stats(): { sessions: number; followedFiles: number } {
    return { sessions: this.#sessions.size, followedFiles: this.#tail.size };
  }

  async #tick(): Promise<void> {
    if (this.#options.elapsed() > this.#watchedUntil) {
      this.#stopTimer();
      return;
    }
    try {
      await this.poll();
    } catch (error) {
      console.error('mboard could not read the agent sessions:', error);
    }
  }

  #stopTimer(): void {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
  }

  async #refresh(): Promise<void> {
    const now = this.#options.now();
    const configDirs = await this.#options.configDirs();
    const allRecords = (await Promise.all(configDirs.map((dir) => readSessionRecords(dir, this.#liveness)))).flat();
    this.#liveness.retainOnly(allRecords);
    this.#forgetReleasedRecordsThatVanished(allRecords);

    const records = oneRecordPerSession(allRecords).filter((record) => !this.#releasedRecords.has(recordId(record)));
    const seen = new Set<string>();
    await Promise.all(
      records.map(async (record) => {
        const key = agentSessionKey(record);
        seen.add(key);
        this.#sessions.set(key, await this.#build(key, record, now));
      }),
    );
    const elapsed = this.#options.elapsed();
    this.#endOrRelease(seen, now, elapsed);
    this.#publish(now, elapsed);
  }

  async #build(key: string, record: AgentSessionRecord, now: number): Promise<AgentSession> {
    const previous = this.#sessions.get(key);
    const location = await this.#locator.locate(record.configDir, record.sessionId, record.cwd);
    if (location !== null) this.#locations.set(key, location);

    const activity =
      location === null
        ? (previous?.activity ?? emptyAgentSessionActivity())
        : await this.#refreshActivity(location.transcript);
    const subagents =
      location === null
        ? []
        : await this.#scanner.scan(location.sessionFolder, {
            now,
            parentAlive: record.alive,
            staleMs: this.#options.subagentStaleMs,
            recentDoneMs: this.#options.endedRetentionMs * RECENT_DONE_MULTIPLIER,
            abandonedMs: this.#options.subagentStaleMs * ABANDONED_MULTIPLIER,
          });
    const state = agentSessionState(record, activity, now);
    return { key, record, state, endedAt: state === 'ended' ? (previous?.endedAt ?? now) : null, activity, subagents };
  }

  async #refreshActivity(transcript: string): Promise<AgentSessionActivity> {
    const previous = this.#activities.get(transcript) ?? emptyAgentSessionActivity();
    const entries = await this.#tail.readNew(transcript);
    const next = entries === null ? previous : foldAgentSessionActivity(previous, entries);
    this.#activities.set(transcript, next);
    return next;
  }

  #endOrRelease(seen: ReadonlySet<string>, now: number, elapsed: number): void {
    for (const [key, session] of this.#sessions) {
      const current = !seen.has(key) && session.state !== 'ended' ? endedSession(session, now) : session;
      this.#sessions.set(key, current);
      if (current.state !== 'ended') {
        this.#endedSince.delete(key);
        continue;
      }
      const endedSince = this.#endedSince.get(key) ?? elapsed;
      this.#endedSince.set(key, endedSince);
      if (elapsed - endedSince > this.#options.endedRetentionMs) this.#release(key, current);
    }
  }

  #release(key: string, session: AgentSession): void {
    this.#sessions.delete(key);
    this.#endedSince.delete(key);
    this.#releasedRecords.add(recordId(session.record));
    this.#locator.forget(session.record.configDir, session.record.sessionId);
    const location = this.#locations.get(key);
    if (location === undefined) return;
    this.#activities.delete(location.transcript);
    this.#tail.forget(location.transcript);
    this.#scanner.forgetSession(location.sessionFolder);
    this.#locations.delete(key);
  }

  #forgetReleasedRecordsThatVanished(records: readonly AgentSessionRecord[]): void {
    const present = new Set(records.map(recordId));
    for (const id of this.#releasedRecords) if (!present.has(id)) this.#releasedRecords.delete(id);
  }

  #publish(now: number, elapsed: number): void {
    const sessions = [...this.#sessions.values()]
      .filter((session) => !isUnusedSpare(session))
      .sort(compareAgentSessions);
    const fingerprint = JSON.stringify(sessions);
    const changed = fingerprint !== this.#fingerprint;
    if (!changed && elapsed - this.#lastPublishedAt < this.#options.heartbeatMs) return;
    this.#fingerprint = fingerprint;
    this.#lastPublishedAt = elapsed;
    this.#snapshot = { sessions, now };
    for (const listener of this.#listeners) listener(this.#snapshot);
  }
}

function endedSession(session: AgentSession, now: number): AgentSession {
  return {
    ...session,
    state: 'ended',
    endedAt: now,
    subagents: session.subagents.map((subagent) =>
      subagent.state === 'done' ? subagent : { ...subagent, state: 'stopped' },
    ),
  };
}

function recordId(record: AgentSessionRecord): string {
  return `${agentSessionKey(record)}:${record.pid}`;
}
