import { useEffect, useState } from 'react';
import type { AgentSessionsSnapshot } from '../../shared/contract';
import { getMboardApi } from '../mboard-api';

/** How often the view renews its watch, well inside main's 30-second watch period. */
export const WATCH_RENEW_MS = 10_000;

/**
 * The agent sessions, for as long as the Agents view is mounted and the window can be seen. It watches on mount
 * and renews the watch every 10 seconds, stops watching when the window is hidden and starts again when it shows,
 * and stops on unmount. A renderer that goes away without unmounting just lets the watch run out (ADR 0022).
 * `null` until the first snapshot arrives.
 */
export function useAgentSessions(): AgentSessionsSnapshot | null {
  const [snapshot, setSnapshot] = useState<AgentSessionsSnapshot | null>(null);

  useEffect(() => {
    const api = getMboardApi();
    let renewTimer: ReturnType<typeof setInterval> | null = null;
    let isMounted = true;

    const watch = (): void => {
      api
        .watchAgentSessions()
        .then((next) => {
          if (isMounted) setSnapshot(next);
        })
        .catch((error: unknown) => console.error('mboard could not watch the agent sessions:', error));
    };
    const start = (): void => {
      if (renewTimer !== null) return;
      watch();
      renewTimer = setInterval(watch, WATCH_RENEW_MS);
    };
    const pause = (): void => {
      if (renewTimer === null) return;
      clearInterval(renewTimer);
      renewTimer = null;
      void api.unwatchAgentSessions();
    };
    const followVisibility = (): void => (document.visibilityState === 'hidden' ? pause() : start());

    const unsubscribe = api.onAgentSessions(setSnapshot);
    document.addEventListener('visibilitychange', followVisibility);
    followVisibility();
    return () => {
      isMounted = false;
      unsubscribe();
      document.removeEventListener('visibilitychange', followVisibility);
      pause();
    };
  }, []);

  return snapshot;
}
