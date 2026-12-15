import { realpath } from 'node:fs/promises';
import path from 'node:path';
import {
  MAX_ORCHESTRATOR_REQUEST_LENGTH,
  configDirLabel,
  isRecord,
  orchestratorAnswerSchema,
  orchestratorInstructions,
  projectHomeOf,
  readOrchestratorAnswer,
  type AgentStartChoices,
  type AgentStartRequest,
  type AgentStartResult,
  withoutControlCharacters,
  type OrchestratedAgent,
  type OrchestratedStart,
  type OrchestratorPlan,
  type PlacedAgent,
  type PlannedAgent,
} from '../../domain';

/** Runs the `claude` command with `args`, under `configDir` when one is named, and resolves with what it printed. */
export type RunClaude = (args: readonly string[], configDir: string | null) => Promise<string>;

/** What the orchestrator needs from the rest of main. */
export interface AgentOrchestratorOptions {
  runClaude: RunClaude;
  /** The projects on the active profile's board. */
  boardProjects(): readonly string[];
  starter: {
    choices(): Promise<AgentStartChoices>;
    start(request: AgentStartRequest): Promise<AgentStartResult>;
  };
  home: string;
}

/** What the person is told when the orchestrator can't plan. */
export const OrchestratorMessage = {
  empty: 'Say what the agents should do, and in which projects.',
  tooLong: `A request can be up to ${MAX_ORCHESTRATOR_REQUEST_LENGTH.toLocaleString('en')} characters.`,
  noProjects: 'This board has no projects to start agents in yet.',
  noConfig: 'mboard found no Claude config folder, such as ~/.claude, to ask Claude under.',
  failed: (reason: string) => `Claude couldn't plan that: ${reason}`,
} as const;

/**
 * The orchestrator (ADR 0054): plans agents from a request in the person's words with one Claude Code call, run
 * headless with no tools, no settings, no MCP servers and nothing kept, under the Claude config folder the last agent
 * started under; then, once the person has checked the plan, starts each agent on its project through the agent
 * starter, which only ever starts one in its project's kept folder, under its workspace's config.
 */
export class AgentOrchestrator {
  readonly #options: AgentOrchestratorOptions;

  constructor(options: AgentOrchestratorOptions) {
    this.#options = options;
  }

  /**
   * The agents Claude plans for `request`, from the board's projects only, each with where it would start.
   *
   * @throws Error with a user-presentable message when the request can't be planned.
   */
  async plan(request: string): Promise<OrchestratorPlan> {
    const text = request.trim();
    if (text === '') throw new Error(OrchestratorMessage.empty);
    if (text.length > MAX_ORCHESTRATOR_REQUEST_LENGTH) throw new Error(OrchestratorMessage.tooLong);
    const projects = this.#options.boardProjects();
    if (projects.length === 0) throw new Error(OrchestratorMessage.noProjects);
    const choices = await this.#options.starter.choices();
    const configDir = choices.configDir ?? choices.configDirs[0]?.path ?? null;
    if (configDir === null) throw new Error(OrchestratorMessage.noConfig);
    const output = await this.#options.runClaude(
      [
        '--print',
        '--output-format',
        'json',
        '--json-schema',
        JSON.stringify(orchestratorAnswerSchema(projects)),
        '--tools',
        '',
        '--strict-mcp-config',
        '--setting-sources',
        '',
        '--no-session-persistence',
        '--system-prompt',
        orchestratorInstructions(projects),
        '--',
        withoutControlCharacters(text),
      ],
      (await this.#isDefaultConfig(configDir)) ? null : configDir,
    );
    const answer = readOrchestratorAnswer(structuredOutputOf(output), projects);
    return {
      note: answer.note,
      unknown: answer.unknown,
      leftOut: answer.leftOut,
      agents: answer.agents.map((agent) => this.#placed(agent, choices, configDir)),
    };
  }

  /**
   * Starts each of `agents` on its project, one after another, as the plan the person checked showed it: in that
   * folder, under that Claude config folder, and says how each went. One whose project is no longer on the board, or
   * whose folder or config has changed since, isn't started, nor one without a folder; one the starter refuses is
   * reported with the reason; the others still start.
   */
  async start(agents: readonly PlacedAgent[]): Promise<OrchestratedStart[]> {
    const results: OrchestratedStart[] = [];
    const settle = (result: OrchestratedStart): void => {
      results.push(result);
    };
    for (const agent of agents) {
      const choices = await this.#options.starter.choices();
      const home = projectHomeOf(choices.projects, agent.project);
      const isOnBoard = this.#options.boardProjects().includes(agent.project);
      if (home?.folder == null || agent.folder === null) {
        settle({ project: agent.project, outcome: 'noFolder', key: null, reason: null });
        continue;
      }
      const placed = this.#placed(agent, choices, agent.configDir);
      if (!isOnBoard || placed.folder !== agent.folder || placed.configDir !== agent.configDir) {
        settle({ project: agent.project, outcome: 'changed', key: null, reason: null });
        continue;
      }
      try {
        const result = await this.#options.starter.start({
          folder: agent.folder,
          configDir: agent.configDir,
          message: agent.message,
          taskTitle: null,
          project: agent.project,
        });
        settle({
          project: agent.project,
          outcome: result.kind,
          key: result.kind === 'started' ? result.key : null,
          reason: null,
        });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        settle({ project: agent.project, outcome: 'failed', key: null, reason });
      }
    }
    return results;
  }

  /**
   * Where `agent` would start: its project's kept folder, under its workspace's config folder, or `fallbackConfig`
   * when it has none.
   */
  #placed(agent: OrchestratedAgent, choices: AgentStartChoices, fallbackConfig: string): PlannedAgent {
    const home = projectHomeOf(choices.projects, agent.project);
    const workspace = choices.workspaces.find((each) => each.id === home?.workspaceId) ?? null;
    const configDir = workspace?.configDir ?? fallbackConfig;
    return {
      project: agent.project,
      message: agent.message,
      folder: home?.folder ?? null,
      workspace: workspace?.name ?? null,
      configDir,
      config: configDirLabel(configDir, this.#options.home),
    };
  }

  /** Whether `configDir` is `~/.claude`, by its real path, which Claude Code uses when none is named. */
  async #isDefaultConfig(configDir: string): Promise<boolean> {
    const defaultConfig = await realpath(path.join(this.#options.home, '.claude')).catch(() =>
      path.join(this.#options.home, '.claude'),
    );
    return configDir === defaultConfig;
  }
}

/**
 * The answer Claude Code printed for `--output-format json` with a schema: its `structured_output`.
 *
 * @throws Error with a user-presentable message when Claude Code reports an error or printed no answer.
 */
function structuredOutputOf(output: string): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output) as unknown;
  } catch {
    throw new Error(OrchestratorMessage.failed('Claude Code printed something mboard couldn’t read.'));
  }
  if (!isRecord(parsed)) throw new Error(OrchestratorMessage.failed('Claude Code printed no answer.'));
  if (parsed['is_error'] === true) {
    const reason = typeof parsed['result'] === 'string' && parsed['result'] !== '' ? parsed['result'] : 'it stopped.';
    throw new Error(OrchestratorMessage.failed(reason.slice(0, 300)));
  }
  if (!isRecord(parsed['structured_output'])) {
    throw new Error(OrchestratorMessage.failed('it gave no plan.'));
  }
  return parsed['structured_output'];
}
