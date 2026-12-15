import type { AppState, EventName, MboardEventPayloads } from '../../shared/contract';
import type {
  AgeThresholdsSetting,
  AgentLauncher,
  AgentChat,
  AgentSessions,
  AgentStarting,
  AppUpdates,
  BoardService,
  Platform,
  Profiles,
} from '../ports';

/** Sends one push event to the renderer. */
export type RendererEventSender = <Event extends EventName>(event: Event, payload: MboardEventPayloads[Event]) => void;

/** Where push events come from. */
export interface RendererEventSources {
  board: Pick<BoardService, 'onChange' | 'snapshot'>;
  setup: { onStateChange(listener: (state: AppState) => void): () => void };
  profiles: Pick<Profiles, 'onChange'>;
  platform: Pick<Platform, 'onBannerChange' | 'onPreferencesChange'>;
  ageThresholds: Pick<AgeThresholdsSetting, 'onChange'>;
  agent: Pick<AgentLauncher, 'onSettingsChange'>;
  agentStarter: Pick<AgentStarting, 'onChoicesChange'>;
  appUpdates: Pick<AppUpdates, 'onChange'>;
  agentSessions: Pick<AgentSessions, 'onChange'>;
  agentChat: Pick<AgentChat, 'onChange' | 'onNotice'>;
}

/** How often a fresh snapshot is pushed even when nothing changed, so `now` and `today` roll over. */
export const SNAPSHOT_REFRESH_INTERVAL_MS = 60_000;

/**
 * Forwards every change the renderer must hear about: a snapshot after each board scan or write, the app
 * state after each setup change, the profiles after each change to them, the platform's reminder banner and
 * preferences, the age-colour thresholds, the agent settings and start choices, the app update status, the agent
 * sessions, and the chat's conversation and notices. It also pushes a fresh snapshot every minute, carrying the main process's clock, so the board rolls over
 * at midnight.
 *
 * Returns a function that stops forwarding and clears the timer.
 */
export function bridgeRendererEvents(
  sources: RendererEventSources,
  send: RendererEventSender,
  refreshIntervalMs: number = SNAPSHOT_REFRESH_INTERVAL_MS,
): () => void {
  const unsubscribers = [
    sources.board.onChange((snapshot) => send('snapshot', snapshot)),
    sources.setup.onStateChange((state) => send('appState', state)),
    sources.profiles.onChange((profiles) => send('profiles', profiles)),
    sources.platform.onBannerChange((items) => send('reminderBanner', items)),
    sources.platform.onPreferencesChange((preferences) => send('preferences', preferences)),
    sources.ageThresholds.onChange((thresholds) => send('ageThresholds', thresholds)),
    sources.agent.onSettingsChange((settings) => send('agentSettings', settings)),
    sources.agentStarter.onChoicesChange(() => send('agentStartChoices', undefined)),
    sources.appUpdates.onChange((status) => send('appUpdateStatus', status)),
    sources.agentSessions.onChange((snapshot) => send('agentSessions', snapshot)),
    sources.agentChat.onChange((snapshot) => send('agentChat', snapshot)),
    sources.agentChat.onNotice((notice) => send('agentChatNotice', notice)),
  ];
  const refreshTimer = setInterval(() => send('snapshot', sources.board.snapshot()), refreshIntervalMs);
  return () => {
    clearInterval(refreshTimer);
    for (const unsubscribe of unsubscribers) unsubscribe();
  };
}
