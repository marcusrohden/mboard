import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_SETTINGS } from '../../domain';
import type {
  AgeThresholds,
  AgentSessionsSnapshot,
  AgentSettings,
  AppState,
  AppUpdateStatus,
  BoardSnapshot,
  Preferences,
  ProfileList,
  ReminderBannerItem,
} from '../../shared/contract';
import { bridgeRendererEvents, SNAPSHOT_REFRESH_INTERVAL_MS, type RendererEventSources } from './renderer-events';

function listenerSlot<T>() {
  const listeners = new Set<(value: T) => void>();
  return {
    subscribe: (listener: (value: T) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit: (value: T) => listeners.forEach((listener) => listener(value)),
    get count() {
      return listeners.size;
    },
  };
}

describe('bridgeRendererEvents', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('forwards every source to its event and pushes a fresh snapshot every minute until stopped', () => {
    const board = listenerSlot<BoardSnapshot>();
    const appState = listenerSlot<AppState>();
    const profiles = listenerSlot<ProfileList>();
    const banner = listenerSlot<ReminderBannerItem[]>();
    const preferences = listenerSlot<Preferences>();
    const ageThresholds = listenerSlot<AgeThresholds>();
    const agent = listenerSlot<AgentSettings>();
    const agentStartChoices = listenerSlot<void>();
    const appUpdates = listenerSlot<AppUpdateStatus>();
    const agentSessions = listenerSlot<AgentSessionsSnapshot>();
    let minute = 0;
    const snapshotAt = (): BoardSnapshot => ({
      tasks: [],
      unreadable: [],
      projectColours: {},
      now: `minute ${minute}`,
      today: '2026-11-16',
    });
    const sources: RendererEventSources = {
      board: { onChange: board.subscribe, snapshot: snapshotAt },
      setup: { onStateChange: appState.subscribe },
      profiles: { onChange: profiles.subscribe },
      platform: { onBannerChange: banner.subscribe, onPreferencesChange: preferences.subscribe },
      ageThresholds: { onChange: ageThresholds.subscribe },
      agent: { onSettingsChange: agent.subscribe },
      agentStarter: { onChoicesChange: agentStartChoices.subscribe },
      appUpdates: { onChange: appUpdates.subscribe },
      agentSessions: { onChange: agentSessions.subscribe },
      agentChat: { onChange: () => () => undefined, onNotice: () => () => undefined },
    };
    const send = vi.fn();
    const stop = bridgeRendererEvents(sources, send);

    board.emit(snapshotAt());
    appState.emit({ kind: 'needsSetup' });
    profiles.emit({ profiles: [{ id: 'work', name: 'Work', boardPath: null }], activeId: 'work' });
    banner.emit([]);
    preferences.emit({ openAtLogin: true, notificationsAvailable: false });
    ageThresholds.emit({ nudgeFrom: 3, stallingFrom: 5, staleFrom: 8 });
    agent.emit({ ...DEFAULT_AGENT_SETTINGS, columns: ['In progress', 'Done'] });
    agentStartChoices.emit(undefined);
    appUpdates.emit({ currentVersion: '0.1.0', stage: { kind: 'checking' } });
    agentSessions.emit({ sessions: [], containers: [], now: 5 });
    minute = 1;
    vi.advanceTimersByTime(SNAPSHOT_REFRESH_INTERVAL_MS);

    expect(send.mock.calls).toEqual([
      ['snapshot', expect.objectContaining({ now: 'minute 0' })],
      ['appState', { kind: 'needsSetup' }],
      ['profiles', { profiles: [{ id: 'work', name: 'Work', boardPath: null }], activeId: 'work' }],
      ['reminderBanner', []],
      ['preferences', { openAtLogin: true, notificationsAvailable: false }],
      ['ageThresholds', { nudgeFrom: 3, stallingFrom: 5, staleFrom: 8 }],
      ['agentSettings', { ...DEFAULT_AGENT_SETTINGS, columns: ['In progress', 'Done'] }],
      ['agentStartChoices', undefined],
      ['appUpdateStatus', { currentVersion: '0.1.0', stage: { kind: 'checking' } }],
      ['agentSessions', { sessions: [], containers: [], now: 5 }],
      ['snapshot', expect.objectContaining({ now: 'minute 1' })],
    ]);

    stop();
    vi.advanceTimersByTime(SNAPSHOT_REFRESH_INTERVAL_MS * 3);
    expect(send).toHaveBeenCalledTimes(11);
    const slots = [
      board,
      appState,
      profiles,
      banner,
      preferences,
      ageThresholds,
      agent,
      agentStartChoices,
      appUpdates,
      agentSessions,
    ];
    expect(slots.map((slot) => slot.count)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
});
