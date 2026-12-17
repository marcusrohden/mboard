import { stat } from 'node:fs/promises';
import {
  agentSessionKey,
  agentSessionState,
  compareAgentSessions,
  emptyAgentSessionActivity,
  foldAgentSessionActivity,
  isUnusedSpare,
  labelAgentSessions,
  nextProjectFolder,
  oneRecordPerSession,
  runningBackgroundTasks,
  type AgentSession,
  type AgentSessionActivity,
  type AgentSessionRecord,
  type AgentSessionsSnapshot,
  type DockerContainer,
  type HerdrAgentStatus,
} from '../../domain';
import { SessionLiveness, type ProcessInspector } from './process-inspector';
import { readSessionRecords } from './session-records';
import { SubagentScanner } from './subagent-scanner';
import { ProjectRoots } from './project-roots';
import { TranscriptLocator, type TranscriptLocation } from './transcript-locator';
import { TranscriptTail } from './transcript-tail';

/** A session as the monitor keeps it, before it is named among the others. */
type UnlabelledSession = Omit<AgentSession, 'label'>;

/** How the monitor reads time, finds config folders and polls. Timings are in milliseconds. */
export interface AgentSessionMonitorOptions {
  /** The Claude config folders to read, asked again on every poll. */
  configDirs(): Promise<string[]>;
  inspector: ProcessInspector;
  /**
   * A hint of the system prompt the session's process was started with (ADR 0057), read once for each process; none
   * when this isn't given.
   */
  systemPromptHintOf?: (record: AgentSessionRecord) => Promise<string | null>;
  /**
   * What Herdr says each agent it runs is doing, by Claude Code session id, read with every poll (ADR 0070); none when
   * this isn't given. It rejects when Herdr can't be asked, and every session then goes by Claude Code's own status.
   */
  herdrStatuses?: () => Promise<ReadonlyMap<string, HerdrAgentStatus>>;
  /** The Docker containers running now, read with every poll; none when this isn't given. */
  containers?: () => Promise<DockerContainer[]>;
  /** The main process's clock, as epoch milliseconds, for session times. */
  now(): number;
  /** A clock that always runs, for watch periods and the heartbeat, even when `now` is fixed for a test. */
  elapsed?: () => number;
  pollMs?: number;
  /** How long a watch lasts without being renewed. */
  watchMs?: number;
  /** How often a snapshot is pushed even when nothing changed, so the view's times move on. */
  heartbeatMs?: number;
  /** After this long without writes, a running subagent is quiet. */
  subagentStaleMs?: number;
  /** How long a finished subagent stays in view. */
  subagentDoneMs?: number;
}

const DEFAULTS = {
  containers: async (): Promise<DockerContainer[]> => [],
  herdrStatuses: async (): Promise<ReadonlyMap<string, HerdrAgentStatus>> => new Map(),
  systemPromptHintOf: async (): Promise<string | null> => null,
  elapsed: () => performance.now(),
  pollMs: 1000,
  watchMs: 30_000,
  heartbeatMs: 15_000,
  subagentStaleMs: 10 * 60_000,
  subagentDoneMs: 5 * 60_000,
};
const ABANDONED_MULTIPLIER = 6;

/**
 * Keeps a live picture of every agent session on this Mac and its subagents, from the files Claude Code writes
 * (ADR 0022, ADR 0023). It polls only while watched: the Agents view renews a watch while it shows, so nothing is read while
 * the view is closed or the window is hidden. It tells listeners when something they'd see changed, and at least
 * every heartbeat while watched. A session leaves the view on the first poll after its process ends, and what was
 * kept for it is released then, so memory stays flat however long mboard runs.
 */
export class AgentSessionMonitor {
  readonly #options: Required<AgentSessionMonitorOptions>;
  readonly #liveness: SessionLiveness;
  readonly #tail = new TranscriptTail();
  readonly #roots = new ProjectRoots();
  readonly #scanner = new SubagentScanner(this.#tail);
  readonly #locator: TranscriptLocator;
  readonly #sessions = new Map<string, UnlabelledSession>();
  readonly #activities = new Map<string, AgentSessionActivity>();
  readonly #locations = new Map<string, TranscriptLocation>();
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
    this.#snapshot = { sessions: [], containers: [], now: options.now() };
  }

  snapshot(): AgentSessionsSnapshot {
    return this.#snapshot;
  }

  /** The session with this key as last seen. */
  session(key: string): AgentSession | undefined {
    return this.#snapshot.sessions.find((session) => session.key === key);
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
    const containers = this.#options.containers().catch((): DockerContainer[] => []);
    const askedHerdr = this.#options.herdrStatuses().catch((): ReadonlyMap<string, HerdrAgentStatus> => new Map());
    const configDirs = await this.#options.configDirs();
    const allRecords = (await Promise.all(configDirs.map((dir) => readSessionRecords(dir, this.#liveness)))).flat();
    const herdrStatuses = await askedHerdr;
    this.#liveness.retainOnly(allRecords);

    const records = oneRecordPerSession(allRecords.filter((record) => record.alive));
    const seen = new Set<string>();
    await Promise.all(
      records.map(async (record) => {
        const key = agentSessionKey(record);
        seen.add(key);
        const herdrStatus = herdrStatuses.get(record.sessionId) ?? null;
        this.#sessions.set(key, await this.#build(key, record, herdrStatus, now));
      }),
    );
    this.#releaseEnded(seen);
    this.#publish(now, this.#options.elapsed(), await containers);
  }

  async #build(
    key: string,
    record: AgentSessionRecord,
    herdrStatus: HerdrAgentStatus | null,
    now: number,
  ): Promise<UnlabelledSession> {
    const previous = this.#sessions.get(key);
    const location = await this.#locator.locate(record.configDir, record.sessionId, record.cwd);
    if (location !== null) this.#locations.set(key, location);

    const activity =
      location === null
        ? (previous?.activity ?? emptyAgentSessionActivity())
        : await this.#refreshActivity(location.transcript, now);
    const subagents =
      location === null
        ? []
        : await this.#scanner.scan(location.sessionFolder, {
            now,
            staleMs: this.#options.subagentStaleMs,
            recentDoneMs: this.#options.subagentDoneMs,
            abandonedMs: this.#options.subagentStaleMs * ABANDONED_MULTIPLIER,
          });
    const root = activity.cwd === null ? null : await this.#roots.rootOf(activity.cwd);
    const projectFolder = nextProjectFolder(record.cwd, root, previous?.projectFolder ?? null);
    const systemPromptHint =
      previous !== undefined && previous.record.pid === record.pid
        ? previous.systemPromptHint
        : await this.#options.systemPromptHintOf(record).catch(() => null);
    return {
      key,
      record,
      projectFolder,
      systemPromptHint,
      state: agentSessionState(record, activity, now, herdrStatus),
      herdrStatus,
      activity,
      subagents,
    };
  }

  /**
   * Folds what was appended to the transcript into its activity. A read that started afresh may have skipped the
   * notices that ended background tasks, so those are forgotten first; any started in what was read come back.
   * Tasks whose output has stood still too long stop counting.
   */
  async #refreshActivity(transcript: string, now: number): Promise<AgentSessionActivity> {
    const previous = this.#activities.get(transcript) ?? emptyAgentSessionActivity();
    const read = await this.#tail.read(transcript);
    const folded =
      read === null
        ? previous
        : foldAgentSessionActivity(read.restarted ? { ...previous, backgroundTasks: [] } : previous, read.entries);
    const next = await this.#withRunningBackgroundTasks(folded, now);
    this.#activities.set(transcript, next);
    return next;
  }

  async #withRunningBackgroundTasks(activity: AgentSessionActivity, now: number): Promise<AgentSessionActivity> {
    if (activity.backgroundTasks.length === 0) return activity;
    const paths = activity.backgroundTasks.flatMap((task) => (task.outputPath === null ? [] : [task.outputPath]));
    const modified = new Map(await Promise.all(paths.map(async (path) => [path, await modifiedAt(path)] as const)));
    const running = runningBackgroundTasks(activity.backgroundTasks, now, (path) => modified.get(path) ?? null);
    return running.length === activity.backgroundTasks.length ? activity : { ...activity, backgroundTasks: running };
  }

  /** Lets go of every session whose process no longer runs, so it leaves the view in this same poll. */
  #releaseEnded(running: ReadonlySet<string>): void {
    for (const [key, session] of this.#sessions) if (!running.has(key)) this.#release(key, session);
  }

  #release(key: string, session: UnlabelledSession): void {
    this.#sessions.delete(key);
    this.#locator.forget(session.record.configDir, session.record.sessionId);
    const location = this.#locations.get(key);
    if (location === undefined) return;
    this.#activities.delete(location.transcript);
    this.#tail.forget(location.transcript);
    this.#scanner.forgetSession(location.sessionFolder);
    this.#locations.delete(key);
  }

  #publish(now: number, elapsed: number, containers: DockerContainer[]): void {
    const sessions = labelAgentSessions([...this.#sessions.values()].filter((session) => !isUnusedSpare(session))).sort(
      compareAgentSessions,
    );
    const fingerprint = JSON.stringify({ sessions, containers });
    const changed = fingerprint !== this.#fingerprint;
    if (!changed && elapsed - this.#lastPublishedAt < this.#options.heartbeatMs) return;
    this.#fingerprint = fingerprint;
    this.#lastPublishedAt = elapsed;
    this.#snapshot = { sessions, containers, now };
    for (const listener of this.#listeners) listener(this.#snapshot);
  }
}

async function modifiedAt(path: string): Promise<number | null> {
  try {
    return (await stat(path)).mtimeMs;
  } catch {
    return null;
  }
}
