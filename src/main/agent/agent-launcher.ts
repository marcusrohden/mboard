import path from 'node:path';
import {
  agentColumnsFor,
  agentSettingsProblem,
  agentSystemPrompt,
  composeAgentPrompt,
  describeColumns,
  formatLocalDate,
  normaliseAgentSettings,
  tasksForAgent,
  type AgentPromptId,
  type AgentSettings,
  type AgentStartResult,
  type Status,
} from '../../domain';
import type { AgentLauncher, AgentPromptStore, AgentStarting, BoardService, Clock, SettingsStore } from '../ports';

/** What the launcher needs from the rest of main. */
export interface AgentLauncherOptions {
  settings: SettingsStore;
  prompts: Pick<AgentPromptStore, 'promptText'>;
  board: Pick<BoardService, 'snapshot'>;
  /** The open board's folder, or `null` when no board is open. */
  boardPath(): Promise<string | null>;
  starter: Pick<AgentStarting, 'startInFolder'>;
  clock: Clock;
}

export const AgentMessage = {
  noBoard: 'Open a board first, so the agent has tasks to work with.',
  nothingInColumns: (columns: readonly Status[]) =>
    `There are no tasks in ${describeColumns(columns)} to give the agent.`,
} as const;

/**
 * Starts **Open agent**'s agent (ADR 0058) through Herdr, as New agent does, so it shows in the Agents view as an agent
 * on no project: in the board folder, under the profile's default workspace, with a saved prompt (ADR 0014) and the
 * live tasks in the agent's columns and in the columns the prompt's column tags name (ADR 0021) as its first message.
 * Settings and the prompt are read from disk at every start, so a change applies straight away. It also keeps the
 * system prompt every agent mboard starts is given (ADR 0057), which every profile shares.
 */
export class OpenAgentLauncher implements AgentLauncher {
  private readonly listeners = new Set<(settings: AgentSettings) => void>();

  constructor(private readonly options: AgentLauncherOptions) {}

  async settings(): Promise<AgentSettings> {
    return (await this.options.settings.read()).agent;
  }

  async saveSettings(next: AgentSettings): Promise<AgentSettings> {
    const problem = agentSettingsProblem(next);
    if (problem !== null) throw new Error(problem);
    const saved = (await this.options.settings.update({ agent: normaliseAgentSettings(next) })).agent;
    this.announce(saved);
    return saved;
  }

  async reloadSettings(): Promise<AgentSettings> {
    const current = await this.settings();
    this.announce(current);
    return current;
  }

  onSettingsChange(listener: (settings: AgentSettings) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async systemPrompt(): Promise<string | null> {
    return (await this.options.settings.read()).agentSystemPrompt ?? null;
  }

  async saveSystemPrompt(prompt: string | null): Promise<string | null> {
    const kept = agentSystemPrompt(prompt);
    return (await this.options.settings.update({ agentSystemPrompt: kept })).agentSystemPrompt ?? null;
  }

  private announce(settings: AgentSettings): void {
    this.listeners.forEach((listener) => listener(settings));
  }

  async open(promptId: AgentPromptId): Promise<AgentStartResult> {
    const boardPath = await this.options.boardPath();
    if (boardPath === null) throw new Error(AgentMessage.noBoard);
    const { agent, ageThresholds } = await this.options.settings.read();
    const ownPrompt = await this.options.prompts.promptText(promptId);
    const columns = agentColumnsFor(ownPrompt, agent.columns);
    const tasks = tasksForAgent(this.options.board.snapshot().tasks, columns);
    if (tasks.length === 0) throw new Error(AgentMessage.nothingInColumns(columns));
    const today = formatLocalDate(this.options.clock.now());
    const prompt = composeAgentPrompt(ownPrompt, tasks, columns, { today, thresholds: ageThresholds });
    return this.options.starter.startInFolder(boardPath, prompt, path.basename(boardPath));
  }
}
