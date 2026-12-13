import type { LaunchConfig } from '../launch-config';
import type { AgentSessions, Clock } from '../ports';
import { AgentSessionMonitor } from './agent-session-monitor';
import { AgentSessionOpener } from './agent-session-opener';
import { AgentSessionService } from './agent-session-service';
import { AgentSessionStopper } from './agent-session-stopper';
import { findClaudeConfigDirs } from './claude-config-dirs';
import { createHerdrRunner } from './herdr';
import { SessionLiveness, systemProcessInspector, type ProcessInspector } from './process-inspector';
import { readSessionRecords } from './session-records';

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

/** Builds the Agents view's service: the monitor, the stopper and the opener, over the real system (ADR 0022). */
export function createAgentSessions(options: AgentSessionsOptions): AgentSessions {
  const inspector = options.inspector ?? systemProcessInspector;
  const elapsed = (): number => performance.now();
  const monitor = new AgentSessionMonitor({
    configDirs: () =>
      findClaudeConfigDirs({
        home: options.home,
        configDirEnv: options.claudeConfigDirEnv,
        override: options.launchConfig.claudeConfigDirs,
      }),
    inspector,
    now: () => options.clock.now().getTime(),
    elapsed,
  });
  const opener = new AgentSessionOpener({
    runHerdr: createHerdrRunner({ override: options.launchConfig.herdrBin, home: options.home, shell: options.shell }),
    parentPid: (pid) => inspector.parentPid(pid),
    isSessionRunning: (configDir, sessionId) => isSessionRunning(configDir, sessionId, inspector),
    openExternal: options.openExternal,
    elapsed,
    home: options.home,
  });
  return new AgentSessionService({ monitor, stopper: new AgentSessionStopper(inspector), opener });
}

/** Whether a live process, other than the Claude app's standby, has this session open now, read straight from disk. */
export async function isSessionRunning(
  configDir: string,
  sessionId: string,
  inspector: ProcessInspector,
): Promise<boolean> {
  const records = await readSessionRecords(configDir, new SessionLiveness(inspector));
  return records.some((record) => record.sessionId === sessionId && record.alive && !record.spare);
}
