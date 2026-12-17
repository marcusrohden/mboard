import type { LaunchConfig } from '../launch-config';
import { SlashCommandFinder } from '../agent-chat/slash-command-finder';
import { AgentChatService } from '../agent-chat/agent-chat-service';
import { AgentStarter, type AgentStarterOptions, type AgentStartSettingsStore } from '../agent-chat/agent-starter';
import { AskedQuestionInbox } from '../agent-chat/asked-question-inbox';
import { QuestionHookSettings } from '../agent-chat/question-hook-settings';
import { DockerContainers, dockerCandidates } from './docker-containers';
import { HerdrAgents } from '../agent-chat/herdr-agents';
import type { AgentChat, AgentSessions, AgentStarting, Clock } from '../ports';
import { AgentSessionMonitor } from './agent-session-monitor';
import { AgentSessionService } from './agent-session-service';
import { AgentSessionStopper } from './agent-session-stopper';
import { findClaudeConfigDirs } from './claude-config-dirs';
import { herdrStatusesBySession } from '../../domain';
import { createHerdrRunner } from './herdr';
import { HerdrPaneCloser } from './herdr-pane-closer';
import { HerdrStatusReader } from './herdr-statuses';
import { commandLineOf, systemProcessInspector, type ProcessInspector } from './process-inspector';
import type { HandOverFiles } from '../agent-chat/hand-over-files';
import type { SystemPromptFiles } from '../agent-chat/system-prompt-files';

/** What the Agents view's service needs from the composition root. */
export interface AgentSessionsOptions {
  launchConfig: Pick<LaunchConfig, 'claudeConfigDirs' | 'herdrBin' | 'dockerBin'>;
  clock: Clock;
  home: string;
  /** The person's login shell, used to find Herdr when it isn't in a usual folder. */
  shell: string;
  /** `CLAUDE_CONFIG_DIR` from mboard's environment, read as one more config folder. */
  claudeConfigDirEnv: string | undefined;
  /** Asks the person for the folder to start a new agent in. */
  pickAgentFolder(): Promise<string | null>;
  /** The active profile's default folder for new agents, Claude config folder and project homes (ADR 0030, ADR 0061). */
  agentStartSettings: AgentStartSettingsStore;
  /** Every profile, as the Agents view tags agents with, and the active one's id (ADR 0061). */
  agentProfiles: AgentStarterOptions['profiles'];
  /** The folder the question hook saves the questions Claude asks to (ADR 0040). */
  askedQuestionsFolder: string;
  /** The files the agents' system prompt is kept in, and read back from for each agent's hint (ADR 0057). */
  systemPrompts: Pick<SystemPromptFiles, 'fileForCurrent' | 'hintFor'>;
  /** Where Open agent's prompt and tasks go when they are too long for a first message (ADR 0058). */
  handOvers: Pick<HandOverFiles, 'write'>;
  inspector?: ProcessInspector;
}

const SESSION_WAIT_MS = 10_000;
const SESSION_WAIT_STEP_MS = 500;
/** How long the Agents view waits on Herdr's list of agents each poll before going by Claude Code's status (ADR 0070). */
const HERDR_STATUS_TIMEOUT_MS = 1000;

/**
 * Builds the Agents view's services over the real system: the sessions (the monitor and the stopper, ADR 0022), the
 * chat drawer's conversation and its slash commands (ADR 0027, ADR 0038) and the starting of new agents (ADR 0029),
 * which share one Herdr.
 */
export function createAgentSessions(options: AgentSessionsOptions): {
  sessions: AgentSessions;
  chat: AgentChat;
  starter: AgentStarting;
} {
  const inspector = options.inspector ?? systemProcessInspector;
  const configDirs = (): Promise<string[]> =>
    findClaudeConfigDirs({
      home: options.home,
      configDirEnv: options.claudeConfigDirEnv,
      override: options.launchConfig.claudeConfigDirs,
    });
  const dockerBin = options.launchConfig.dockerBin;
  const docker = new DockerContainers({
    candidates: dockerBin === undefined ? dockerCandidates(options.home) : [dockerBin],
  });
  const runHerdr = createHerdrRunner({
    override: options.launchConfig.herdrBin,
    home: options.home,
    shell: options.shell,
  });
  const herdrAgents = new HerdrAgents(runHerdr);
  const herdrStatuses = new HerdrStatusReader({
    read: async () => herdrStatusesBySession(await herdrAgents.list({ timeoutMs: HERDR_STATUS_TIMEOUT_MS })),
    elapsed: () => performance.now(),
  });
  const monitor = new AgentSessionMonitor({
    configDirs,
    inspector,
    containers: () => docker.list(),
    herdrStatuses: () => herdrStatuses.statuses(),
    systemPromptHintOf: async (record) => {
      const commandLine = await commandLineOf(record.pid);
      return commandLine === null ? null : options.systemPrompts.hintFor(commandLine);
    },
    now: () => options.clock.now().getTime(),
    elapsed: () => performance.now(),
  });
  const slashCommands = new SlashCommandFinder();
  const askedQuestions = new AskedQuestionInbox({ folder: options.askedQuestionsFolder, now: () => Date.now() });
  const chat = new AgentChatService({
    herdr: herdrAgents,
    recordOf: (key) => monitor.session(key)?.record,
    elapsed: () => performance.now(),
    askedQuestions,
    questionHook: new QuestionHookSettings({ configDirs, inbox: options.askedQuestionsFolder }),
    slashCommandsOf: async (key, record) => {
      const folders = [monitor.session(key)?.projectFolder ?? null, record.cwd].filter(
        (folder, index, all): folder is string => folder !== null && all.indexOf(folder) === index,
      );
      return slashCommands.list({ configDir: record.configDir, folders });
    },
  });
  const starter = new AgentStarter({
    runHerdr,
    configDirs,
    home: options.home,
    pickFolder: options.pickAgentFolder,
    settings: options.agentStartSettings,
    profiles: options.agentProfiles,
    findSession: async (sessionId) => {
      for (let waited = 0; waited < SESSION_WAIT_MS; waited += SESSION_WAIT_STEP_MS) {
        await monitor.poll();
        const found = monitor.snapshot().sessions.find((session) => session.record.sessionId === sessionId);
        if (found !== undefined) return found.key;
        await new Promise((resolve) => setTimeout(resolve, SESSION_WAIT_STEP_MS));
      }
      return null;
    },
    onNotice: (notice) => chat.notify(notice),
    systemPromptFile: () => options.systemPrompts.fileForCurrent(),
    handOver: (text) => options.handOvers.write(text),
  });
  const sessions = new AgentSessionService({
    monitor,
    stopper: new AgentSessionStopper(inspector),
    panes: new HerdrPaneCloser({ herdr: herdrAgents, exists: (pid) => inspector.exists(pid) }),
  });
  return { sessions, chat, starter };
}
