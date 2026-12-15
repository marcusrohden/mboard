/**
 * The orchestrator (ADR 0054): a request in the person's words, such as "start agents in mboard and 3D_models to
 * update their READMEs", turned by Claude into the agents to start, one per project, each with its first message.
 * These are the pure rules: what Claude is told, and how its answer is checked before anything starts.
 */
import { MAX_CHAT_MESSAGE_LENGTH, withoutControlCharacters } from './agentChat';
import { isRecord } from './records';

/** The longest request the person can give the orchestrator, in characters. */
export const MAX_ORCHESTRATOR_REQUEST_LENGTH = 4_000;

/** The most agents one request can start. */
export const MAX_ORCHESTRATED_AGENTS = 6;

/** The longest note Claude can leave with its plan, in characters. */
const MAX_NOTE_LENGTH = 1_000;

/** One agent the orchestrator would start: the board's project it works on, and its first message. */
export interface OrchestratedAgent {
  project: string;
  message: string;
}

/** What Claude made of a request: the agents to start, what it says about them, and the names it couldn't match. */
export interface OrchestratorAnswer {
  agents: OrchestratedAgent[];
  note: string;
  /** Projects Claude named that aren't on the board. */
  unknown: string[];
  /** How many agents Claude planned past the most one request may start, or without a first message, left out. */
  leftOut: number;
}

/** The most names not on the board a plan lists. */
const MAX_UNKNOWN = 10;

/** The JSON Schema Claude's answer must follow: each agent's project one of the board's `projects`, as written. */
export function orchestratorAnswerSchema(projects: readonly string[]) {
  return {
    type: 'object',
    properties: {
      agents: {
        type: 'array',
        items: {
          type: 'object',
          properties: { project: { type: 'string', enum: [...projects] }, message: { type: 'string' } },
          required: ['project', 'message'],
          additionalProperties: false,
        },
      },
      note: { type: 'string' },
    },
    required: ['agents', 'note'],
    additionalProperties: false,
  };
}

/**
 * What Claude is told: that it plans agents for the person's board, one per project it names, from the board's
 * `projects` only, each with a first message written for an agent already in that project's root folder; and that it
 * says, in its note, what it planned and any project it couldn't match.
 */
export function orchestratorInstructions(projects: readonly string[]): string {
  const list = projects.length === 0 ? '(none)' : projects.map((project) => `- ${project}`).join('\n');
  return [
    "You plan coding agents for the person's project board. Each agent is a Claude Code session started in one project's root folder.",
    `Plan at most ${MAX_ORCHESTRATED_AGENTS} agents, one per project the request names or clearly means, matching names loosely (case, spacing, small typos), and only from this list, writing each project exactly as the list does:`,
    list,
    'For each, write the first message the agent gets: what to do, in the request’s words and detail, written to an agent already in that project’s root folder. Do not invent work the request does not ask for.',
    'In the note, say in one or two short sentences what you planned, and name any project the request asks for that is not on the list. Use Australian English.',
    'You only plan: start nothing and use no tools.',
  ].join('\n');
}

function canonical(name: string, projects: readonly string[]): string | null {
  const wanted = name.trim().toLowerCase();
  return projects.find((project) => project.toLowerCase() === wanted) ?? null;
}

function cleanMessage(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const message = withoutControlCharacters(raw).trim();
  if (message === '') return null;
  return message.length > MAX_CHAT_MESSAGE_LENGTH ? `${message.slice(0, MAX_CHAT_MESSAGE_LENGTH - 1)}…` : message;
}

/**
 * Checks Claude's answer against the board's `projects`: each agent for a project on the board, named as the board
 * names it, once, with a first message on its own lines and cut to fit; at most `MAX_ORCHESTRATED_AGENTS`. Projects
 * it names that aren't on the board are listed as unknown, not started.
 *
 * @throws Error when the answer isn't the shape asked for.
 */
export function readOrchestratorAnswer(raw: unknown, projects: readonly string[]): OrchestratorAnswer {
  if (!isRecord(raw) || !Array.isArray(raw['agents'])) throw new Error('Claude’s plan wasn’t in the shape asked for.');
  const agents: OrchestratedAgent[] = [];
  const unknown: string[] = [];
  let leftOut = 0;
  for (const entry of raw['agents']) {
    if (!isRecord(entry) || typeof entry['project'] !== 'string') continue;
    const message = cleanMessage(entry['message']);
    const project = canonical(entry['project'], projects);
    if (project === null) {
      const named = withoutControlCharacters(entry['project']).trim().slice(0, 200);
      if (named !== '' && !unknown.includes(named) && unknown.length < MAX_UNKNOWN) unknown.push(named);
      continue;
    }
    if (agents.some((agent) => agent.project === project)) continue;
    if (message === null) {
      leftOut += 1;
      continue;
    }
    agents.push({ project, message });
  }
  const note =
    typeof raw['note'] === 'string' ? withoutControlCharacters(raw['note']).trim().slice(0, MAX_NOTE_LENGTH) : '';
  leftOut += Math.max(0, agents.length - MAX_ORCHESTRATED_AGENTS);
  return { agents: agents.slice(0, MAX_ORCHESTRATED_AGENTS), note, unknown, leftOut };
}

/**
 * An agent the plan would start, with where: its project's kept folder and the Claude config folder it would run
 * under, as the person checked them, which starting it must still find.
 */
export interface PlacedAgent extends OrchestratedAgent {
  /** The project's kept folder, or `null` when it has none yet. */
  folder: string | null;
  /** The Claude config folder it would run under. */
  configDir: string;
}

/** An agent the orchestrator would start, as the plan shows it to the person. */
export interface PlannedAgent extends PlacedAgent {
  /** The project's workspace's name, or `null` without one. */
  workspace: string | null;
  /** The Claude config folder it would run under, as the person knows it. */
  config: string;
}

/** The orchestrator's plan for a request, for the person to check before anything starts. */
export interface OrchestratorPlan {
  agents: PlannedAgent[];
  note: string;
  unknown: string[];
  /** How many agents Claude planned that were left out: past the most one request may start, or without a message. */
  leftOut: number;
}

/**
 * How starting one planned agent went: as starting a new agent goes; not started for want of a folder; not started
 * because its folder, its Claude config or the board changed since it was planned; or failed, with the reason.
 */
export type OrchestratedOutcome = 'started' | 'sent' | 'waiting' | 'unsent' | 'noFolder' | 'changed' | 'failed';

export interface OrchestratedStart {
  project: string;
  outcome: OrchestratedOutcome;
  /** The new session's key, when the agent started and mboard knows it. */
  key: string | null;
  /** Why it didn't start, for `failed`. */
  reason: string | null;
}
