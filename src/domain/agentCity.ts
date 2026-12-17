/**
 * The agents city: the Agents view drawn as a street, where each agent session and subagent walks to the district
 * for what it is doing (ADR 0024). These are the pure rules; the renderer draws them.
 */
import { isClaudeStatusIdle, knownHerdrStatus, type AgentSession, type Subagent } from './agentSessions';

/**
 * What an agent is doing, as the city shows it: one district each. `inactive` is an idle session left idle past the
 * person's limit, which swims in the pool (ADR 0067, ADR 0072).
 */
export type CityStage = 'research' | 'execute' | 'delegate' | 'plan' | 'waiting' | 'idle' | 'inactive';

/** The districts along the street, left to right: the pool last, at the street's right end. */
export const CITY_STAGES: readonly CityStage[] = [
  'research',
  'execute',
  'delegate',
  'plan',
  'waiting',
  'idle',
  'inactive',
];

/** How long an agent must be doing something else before it walks away, so a burst of tool calls doesn't send it to and fro. */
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
  AskUserQuestion: 'plan',
};

/** Stages an agent goes to at once, without waiting for them to hold: the ones the person most needs to see. */
const URGENT_STAGES: ReadonlySet<CityStage> = new Set(['waiting', 'idle', 'inactive']);

function toolStage(tool: string | null): CityStage | null {
  return tool === null ? null : (TOOL_STAGES[tool] ?? null);
}

/**
 * Whether a session has ended its turn but still waits on work it started in the background, such as a build or a
 * server. Claude Code and Herdr both call it idle, and so does its stage (ADR 0070); the views show the work apart.
 */
export function isAwaitingBackground({
  record,
  state,
  activity,
  herdrStatus,
}: Pick<AgentSession, 'record' | 'state' | 'activity' | 'herdrStatus'>): boolean {
  const isWaiting = knownHerdrStatus(herdrStatus) === null && record.status === 'waiting';
  return state === 'idle' && !isWaiting && activity.backgroundTasks.length > 0;
}

/**
 * Whether a subagent the session started still runs for it, so the session orchestrates rather than rests. A
 * subagent run in the foreground counts only when Claude Code doesn't say the session is idle: its turn waits on such
 * a subagent, so a session it calls idle has stopped waiting, as when the person interrupted it.
 */
export function hasRunningSubagent({ record, subagents }: Pick<AgentSession, 'record' | 'subagents'>): boolean {
  return subagents.some(
    (subagent) => subagent.state === 'running' && (subagent.background || !isClaudeStatusIdle(record.status)),
  );
}

/**
 * A session's stage, from one source (ADR 0070). For a session Herdr runs, what Herdr says, as its sidebar shows it:
 * waiting on the person while it says blocked, idle while it says idle or done. For any other, Claude Code's own
 * status: waiting while it says so, and orchestrating when it is idle but a subagent it started still runs (ADR 0046).
 * A question Claude asked that is still unanswered waits on the person, unless Herdr says idle or done, as it may not
 * flag a second question while Claude works (ADR 0063); an idle session is idle, whatever
 * it left running in the background; and a working one goes by what its latest tool call does, planning when it has
 * no tool yet or one the city doesn't know.
 */
export function sessionCityStage(
  session: Pick<AgentSession, 'record' | 'state' | 'activity' | 'subagents' | 'herdrStatus'>,
): CityStage {
  const { record, state, activity } = session;
  const herdr = knownHerdrStatus(session.herdrStatus);
  const isWaiting = herdr === null ? record.status === 'waiting' : herdr === 'blocked';
  const isQuestionOpen = activity.openQuestionId !== null && (herdr === null || herdr === 'working');
  if (isWaiting || isQuestionOpen) return 'waiting';
  if (state === 'idle' && herdr === null && hasRunningSubagent(session)) return 'delegate';
  if (state === 'idle') return 'idle';
  return toolStage(activity.lastTool) ?? 'plan';
}

/** A subagent's stage, or `null` once it is done and leaves the city. A quiet one is on a break. */
export function subagentCityStage({ state, activity }: Pick<Subagent, 'state' | 'activity'>): CityStage | null {
  if (state === 'done') return null;
  if (state === 'quiet') return 'idle';
  return toolStage(activity.lastTool) ?? 'research';
}

/** Where an agent is headed, the stage it would go to next, and since when it has been doing something else. */
export interface SettledStage {
  stage: CityStage;
  pending: CityStage | null;
  pendingSince: number | null;
}

/**
 * A session's stage as every layout of the Agents view shows it: its city stage, except that an idle session whose
 * last transcript event and start, whichever is later, are `inactiveAfterMs` or more before `now` is not active
 * (ADR 0067), so a session just resumed on an old transcript isn't. With no limit, `null`, no session is.
 */
export function sessionStage(
  session: Pick<AgentSession, 'record' | 'state' | 'activity' | 'subagents' | 'herdrStatus'>,
  now: number,
  inactiveAfterMs: number | null,
): CityStage {
  const stage = sessionCityStage(session);
  if (stage !== 'idle' || inactiveAfterMs === null) return stage;
  const { lastEventAt } = session.activity;
  const { startedAt } = session.record;
  if (lastEventAt === null && startedAt === null) return stage;
  const idleSince = Math.max(lastEventAt ?? Number.NEGATIVE_INFINITY, startedAt ?? Number.NEGATIVE_INFINITY);
  return now - idleSince >= inactiveAfterMs ? 'inactive' : stage;
}

/**
 * Moves an agent once it has been doing something other than its current stage for `CITY_STAGE_DWELL_MS`, to the
 * stage it is in by then, however often that changed meanwhile. Going to or leaving waiting, idle or not active is at once:
 * those are the changes the person most needs to see. Coming back to the current stage cancels the move.
 */
export function settleCityStage(current: SettledStage, observed: CityStage, now: number): SettledStage {
  if (observed === current.stage) return { stage: current.stage, pending: null, pendingSince: null };
  if (URGENT_STAGES.has(observed) || URGENT_STAGES.has(current.stage)) {
    return { stage: observed, pending: null, pendingSince: null };
  }
  const awaySince = current.pendingSince ?? now;
  return now - awaySince >= CITY_STAGE_DWELL_MS
    ? { stage: observed, pending: null, pendingSince: null }
    : { stage: current.stage, pending: observed, pendingSince: awaySince };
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

/** How many sessions are waiting on the person: the ones the Agents button flags. */
export function agentsWaitingOnYou(
  sessions: readonly Pick<AgentSession, 'record' | 'state' | 'activity' | 'subagents' | 'herdrStatus'>[],
): number {
  return sessions.filter((session) => sessionCityStage(session) === 'waiting').length;
}

/**
 * Gives every session its own colour, as an index into a palette of `paletteSize` colours or past it, so no two
 * sessions running at once share one. A session keeps the colour it had in `previous`; a new one takes the colour its
 * key hashes to when that is free, else the first free one, past the palette once it is full. Sessions that ended
 * give their colour back.
 */
export function assignCityColours(
  keys: readonly string[],
  previous: ReadonlyMap<string, number>,
  paletteSize: number,
): Map<string, number> {
  const assigned = new Map<string, number>();
  for (const key of keys) {
    const kept = previous.get(key);
    if (kept !== undefined) assigned.set(key, kept);
  }
  const taken = new Set(assigned.values());
  for (const key of keys) {
    if (assigned.has(key)) continue;
    const preferred = cityHueIndex(key, paletteSize);
    let colour = preferred;
    if (taken.has(colour)) {
      colour = 0;
      while (taken.has(colour)) colour++;
    }
    assigned.set(key, colour);
    taken.add(colour);
  }
  return assigned;
}
