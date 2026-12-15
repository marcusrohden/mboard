import { realpath } from 'node:fs/promises';
import path from 'node:path';
import {
  MAX_ORCHESTRATOR_REQUEST_LENGTH,
  ORCHESTRATOR_ANSWER_SCHEMA,
  configDirLabel,
  hasControlCharacters,
  isRecord,
  orchestratorInstructions,
  projectHomeOf,
  readOrchestratorAnswer,
  type AgentStartChoices,
  type AgentStartRequest,
  type AgentStartResult,
  type OrchestratedAgent,
  type OrchestratedStart,
  type OrchestratorPlan,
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
        JSON.stringify(ORCHESTRATOR_ANSWER_SCHEMA),
        '--tools',
        '',
        '--strict-mcp-config',
        '--setting-sources',
        '',
        '--no-session-persistence',
        '--system-prompt',
        orchestratorInstructions(projects),
        '--',
        hasControlCharacters(text) ? text.replace(/[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ' ') : text,
      ],
      (await this.#isDefaultConfig(configDir)) ? null : configDir,
    );
    const answer = readOrchestratorAnswer(structuredOutputOf(output), projects);
    return {
      note: answer.note,
      unknown: answer.unknown,
      agents: answer.agents.map((agent) => this.#placed(agent, choices)),
    };
  }

  /**
   * Starts each of `agents` on its project, one after another, and says how each went. One without a kept folder,
   * or one the starter refuses, is reported, not started; the others still start.
   */
  async start(agents: readonly OrchestratedAgent[]): Promise<OrchestratedStart[]> {
    const results: OrchestratedStart[] = [];
    for (const agent of agents) {
      const choices = await this.#options.starter.choices();
      const home = projectHomeOf(choices.projects, agent.project);
      if (home?.folder == null) {
        results.push({ project: agent.project, outcome: 'noFolder', key: null, reason: null });
        continue;
      }
      try {
        const result = await this.#options.starter.start({
          folder: home.folder,
          configDir: choices.configDir ?? choices.configDirs[0]?.path ?? '',
          message: agent.message,
          taskTitle: null,
          project: agent.project,
        });
        results.push({
          project: agent.project,
          outcome: result.kind,
          key: result.kind === 'started' ? result.key : null,
          reason: null,
        });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        results.push({ project: agent.project, outcome: 'failed', key: null, reason });
      }
    }
    return results;
  }

  #placed(agent: OrchestratedAgent, choices: AgentStartChoices) {
    const home = projectHomeOf(choices.projects, agent.project);
    const workspace = choices.workspaces.find((each) => each.id === home?.workspaceId) ?? null;
    const configDir = workspace?.configDir ?? choices.configDir ?? choices.configDirs[0]?.path ?? null;
    return {
      ...agent,
      folder: home?.folder ?? null,
      workspace: workspace?.name ?? null,
      config: configDir === null ? null : configDirLabel(configDir, this.#options.home),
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
