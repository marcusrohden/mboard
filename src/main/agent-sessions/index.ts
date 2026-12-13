import type { LaunchConfig } from '../launch-config';
import { AgentChatService } from '../agent-chat/agent-chat-service';
import { HerdrAgents } from '../agent-chat/herdr-agents';
import type { AgentChat, AgentSessions, Clock } from '../ports';
import { AgentSessionMonitor } from './agent-session-monitor';
import { AgentSessionOpener } from './agent-session-opener';
import { AgentSessionService } from './agent-session-service';
import { AgentSessionStopper } from './agent-session-stopper';
import { findClaudeConfigDirs } from './claude-config-dirs';
import { createHerdrRunner } from './herdr';
import { systemProcessInspector, type ProcessInspector } from './process-inspector';

/** What the Agents view's service needs from the composition root. */
export interface AgentSessionsOptions {
  launchConfig: Pick<LaunchConfig, 'claudeConfigDirs' | 'herdrBin'>;
  clock: Clock;
  home: string;
  /** The person's login shell, used to find Herdr when it isn't in a usual folder. */
  shell: string;
  /** `CLAUDE_CONFIG_DIR` from mboard's environment, read as one more config folder. */
  claudeConfigDirEnv: string | undefined;
  openExternal(url: string): Promise<void>;
  inspector?: ProcessInspector;
}

/**
 * Builds the Agents view's services over the real system: the sessions (the monitor, the stopper and the opener,
 * ADR 0022) and the chat drawer's conversation (ADR 0027), which share one Herdr.
 */
export function createAgentSessions(options: AgentSessionsOptions): { sessions: AgentSessions; chat: AgentChat } {
  const inspector = options.inspector ?? systemProcessInspector;
  const monitor = new AgentSessionMonitor({
    configDirs: () =>
      findClaudeConfigDirs({
        home: options.home,
        configDirEnv: options.claudeConfigDirEnv,
        override: options.launchConfig.claudeConfigDirs,
      }),
    inspector,
    now: () => options.clock.now().getTime(),
    elapsed: () => performance.now(),
  });
  const runHerdr = createHerdrRunner({
    override: options.launchConfig.herdrBin,
    home: options.home,
    shell: options.shell,
  });
  const opener = new AgentSessionOpener({
    runHerdr,
    parentPid: (pid) => inspector.parentPid(pid),
    openExternal: options.openExternal,
  });
  const chat = new AgentChatService({
    herdr: new HerdrAgents(runHerdr),
    recordOf: (key) => monitor.session(key)?.record,
    elapsed: () => performance.now(),
  });
  return { sessions: new AgentSessionService({ monitor, stopper: new AgentSessionStopper(inspector), opener }), chat };
}
