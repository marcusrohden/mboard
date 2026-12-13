import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  emptyAgentSessionActivity,
  foldAgentSessionActivity,
  subagentState,
  type AgentSessionActivity,
  type Subagent,
} from '../../domain';
import type { TranscriptTail } from './transcript-tail';

const META_SUFFIX = '.meta.json';
const SET_ASIDE_RECHECK_MS = 30_000;

/** When a subagent counts as quiet, and how long finished and abandoned ones stay in view. */
export interface SubagentTimings {
  now: number;
  parentAlive: boolean;
  /** After this long without writes, a running subagent is quiet. */
  staleMs: number;
  /** How long a finished subagent stays in view. */
  recentDoneMs: number;
  /** After this long without writes, an unfinished subagent leaves the view. */
  abandonedMs: number;
}

interface SubagentMeta {
  agentType?: unknown;
  description?: unknown;
  model?: unknown;
  requestShape?: unknown;
  finished?: unknown;
}

interface SessionSubagents {
  setAside: Map<string, { updatedAt: number; checkedAt: number }>;
  finishedMeta: Map<string, SubagentMeta>;
  activities: Map<string, AgentSessionActivity>;
}

/**
 * Follows the subagents in `<sessionFolder>/subagents/`: each has `agent-<id>.meta.json` (type, description, model
 * and `finished: true` once done) beside its `agent-<id>.jsonl` transcript. Subagents that finished or were
 * abandoned a while ago are set aside: skipped without touching their files, and looked at again only every
 * 30 seconds in case one is resumed, so a session with hundreds of old subagents stays cheap.
 */
export class SubagentScanner {
  readonly #tail: TranscriptTail;
  readonly #sessions = new Map<string, SessionSubagents>();

  constructor(tail: TranscriptTail) {
    this.#tail = tail;
  }

  /** The subagents in view for one session, most recently written first. */
  async scan(sessionFolder: string, timings: SubagentTimings): Promise<Subagent[]> {
    const folder = path.join(sessionFolder, 'subagents');
    let files: string[];
    try {
      files = await readdir(folder);
    } catch {
      return [];
    }
    const state = this.#stateFor(sessionFolder);
    const fileIds = files
      .filter((file) => file.endsWith(META_SUFFIX))
      .map((file) => file.slice(0, -META_SUFFIX.length));
    const inView = await Promise.all(
      fileIds.map(async (fileId) => ((await this.#isSetAside(folder, fileId, state, timings.now)) ? null : fileId)),
    );
    const subagents = await Promise.all(
      inView
        .filter((fileId): fileId is string => fileId !== null)
        .map((fileId) => this.#subagent(folder, fileId, state, timings)),
    );
    return subagents
      .filter((subagent): subagent is Subagent => subagent !== null)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** Lets go of everything kept for one session. */
  forgetSession(sessionFolder: string): void {
    const state = this.#sessions.get(sessionFolder);
    if (state === undefined) return;
    for (const transcript of state.activities.keys()) this.#tail.forget(transcript);
    this.#sessions.delete(sessionFolder);
  }

  #stateFor(sessionFolder: string): SessionSubagents {
    let state = this.#sessions.get(sessionFolder);
    if (state === undefined) {
      state = { setAside: new Map(), finishedMeta: new Map(), activities: new Map() };
      this.#sessions.set(sessionFolder, state);
    }
    return state;
  }

  async #subagent(
    folder: string,
    fileId: string,
    state: SessionSubagents,
    timings: SubagentTimings,
  ): Promise<Subagent | null> {
    const transcript = path.join(folder, `${fileId}.jsonl`);
    const meta = state.finishedMeta.get(fileId) ?? (await readMeta(path.join(folder, `${fileId}${META_SUFFIX}`)));
    if (meta === null) return null;
    const finished = meta.finished === true;
    if (finished) state.finishedMeta.set(fileId, meta);

    const updatedAt = await modifiedAt(transcript);
    if (updatedAt === null) return null;
    const idleMs = timings.now - updatedAt;
    if (idleMs > (finished ? timings.recentDoneMs : timings.abandonedMs)) {
      this.#setAside(state, fileId, transcript, updatedAt, timings.now);
      return null;
    }

    const activity = await this.#refreshActivity(state, transcript);
    return {
      id: fileId.replace(/^agent-/, ''),
      agentType: text(meta.agentType),
      description: text(meta.description),
      model: text(meta.model) ?? activity.model,
      background: meta.requestShape === 'background',
      state: subagentState({ finished, parentAlive: timings.parentAlive, idleMs, staleMs: timings.staleMs }),
      updatedAt,
      activity,
    };
  }

  async #refreshActivity(state: SessionSubagents, transcript: string): Promise<AgentSessionActivity> {
    const previous = state.activities.get(transcript) ?? emptyAgentSessionActivity();
    const entries = await this.#tail.readNew(transcript);
    const next = entries === null ? previous : foldAgentSessionActivity(previous, entries);
    state.activities.set(transcript, next);
    return next;
  }

  async #isSetAside(folder: string, fileId: string, state: SessionSubagents, now: number): Promise<boolean> {
    const entry = state.setAside.get(fileId);
    if (entry === undefined) return false;
    if (now - entry.checkedAt < SET_ASIDE_RECHECK_MS) return true;
    const updatedAt = await modifiedAt(path.join(folder, `${fileId}.jsonl`));
    if (updatedAt !== null && updatedAt > entry.updatedAt) {
      state.setAside.delete(fileId);
      return false;
    }
    entry.checkedAt = now;
    return true;
  }

  #setAside(state: SessionSubagents, fileId: string, transcript: string, updatedAt: number, now: number): void {
    state.setAside.set(fileId, { updatedAt, checkedAt: now });
    state.finishedMeta.delete(fileId);
    state.activities.delete(transcript);
    this.#tail.forget(transcript);
  }
}

async function readMeta(file: string): Promise<SubagentMeta | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as SubagentMeta) : null;
  } catch {
    return null;
  }
}

async function modifiedAt(file: string): Promise<number | null> {
  try {
    return (await stat(file)).mtimeMs;
  } catch {
    return null;
  }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}
