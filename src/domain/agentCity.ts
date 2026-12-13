/**
 * The agents city: the Agents view drawn as a street, where each agent session and subagent walks to the district
 * for what it is doing (ADR 0024). These are the pure rules; the renderer draws them.
 */
import type { AgentSession, Subagent } from './agentSessions';

/** What an agent is doing, as the city shows it: one district each. */
export type CityStage = 'research' | 'execute' | 'delegate' | 'plan' | 'waiting' | 'idle';

/** The districts along the street, left to right. */
export const CITY_STAGES: readonly CityStage[] = ['research', 'execute', 'delegate', 'plan', 'waiting', 'idle'];

/** How long a new stage must hold before an agent walks to it, so a burst of tool calls doesn't send it to and fro. */
export const CITY_STAGE_DWELL_MS = 4000;

const TOOL_STAGES: Readonly<Record<string, CityStage>> = {
  Read: 'research',
  Grep: 'research',
  Glob: 'research',
  WebSearch: 'research',
  WebFetch: 'research',
  LSP: 'research',
  ToolSearch: 'research',
  Bash: 'execute',
  Edit: 'execute',
  Write: 'execute',
  NotebookEdit: 'execute',
  Agent: 'delegate',
  Task: 'delegate',
  SendMessage: 'delegate',
  TodoWrite: 'plan',
  EnterPlanMode: 'plan',
  ExitPlanMode: 'plan',
  Skill: 'plan',
  AskUserQuestion: 'waiting',
};

/** Stages an agent goes to at once, without waiting for them to hold: the ones the person most needs to see. */
const URGENT_STAGES: ReadonlySet<CityStage> = new Set(['waiting', 'idle']);

function toolStage(tool: string | null): CityStage | null {
  return tool === null ? null : (TOOL_STAGES[tool] ?? null);
}

/**
 * A session's stage. Waiting on the person, when Claude Code says so or the session asked a question; idle when
 * Claude is; otherwise what its latest tool call does, and planning when it has none yet or one the city doesn't
 * know.
 */
export function sessionCityStage({
  record,
  state,
  activity,
}: Pick<AgentSession, 'record' | 'state' | 'activity'>): CityStage {
  if (record.status === 'waiting' || activity.lastTool === 'AskUserQuestion') return 'waiting';
  if (state === 'idle') return 'idle';
  return toolStage(activity.lastTool) ?? 'plan';
}

/** A subagent's stage, or `null` once it is done and leaves the city. A quiet one is on a break. */
export function subagentCityStage({ state, activity }: Pick<Subagent, 'state' | 'activity'>): CityStage | null {
  if (state === 'done') return null;
  if (state === 'quiet') return 'idle';
  return toolStage(activity.lastTool) ?? 'research';
}

/** Where an agent is headed, and since when the stage it would go to next has held. */
export interface SettledStage {
  stage: CityStage;
  pending: CityStage | null;
  pendingSince: number | null;
}

/**
 * Moves an agent to a new stage only once it has held for `CITY_STAGE_DWELL_MS`, or at once for waiting and idle.
 * A stage that changes again before then starts the wait over; one that returns to the current stage cancels it.
 */
export function settleCityStage(current: SettledStage, observed: CityStage, now: number): SettledStage {
  if (observed === current.stage) return { stage: current.stage, pending: null, pendingSince: null };
  if (URGENT_STAGES.has(observed)) return { stage: observed, pending: null, pendingSince: null };
  if (observed !== current.pending || current.pendingSince === null) {
    return { stage: current.stage, pending: observed, pendingSince: now };
  }
  return now - current.pendingSince >= CITY_STAGE_DWELL_MS
    ? { stage: observed, pending: null, pendingSince: null }
    : current;
}

/** The key that names a subagent in the city: its session's key and its own id. */
export function subagentCityKey(sessionKey: string, subagentId: string): string {
  return `${sessionKey}/${subagentId}`;
}

/** A stable pick from `count` colours for a key, so an agent keeps its colour however the list is ordered. */
export function cityHueIndex(key: string, count: number): number {
  let hash = 2166136261;
  for (let index = 0; index < key.length; index++) hash = Math.imul(hash ^ key.charCodeAt(index), 16777619);
  return (hash >>> 0) % count;
}
