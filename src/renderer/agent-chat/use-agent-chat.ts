import { useEffect, useState } from 'react';
import type { AgentChatSnapshot } from '../../shared/contract';
import { getMboardApi } from '../mboard-api';

/** How often the drawer renews its watch, well inside main's 30-second watch period. */
export const CHAT_WATCH_RENEW_MS = 10_000;

/**
 * The conversation of the session with `key`, for as long as the chat drawer shows it and the window can be seen
 * (ADR 0027). It watches when the key changes and renews the watch every 10 seconds, stops while the window is
 * hidden, and stops on unmount. `null` until the first snapshot for this key arrives.
 */
export function useAgentChat(key: string): AgentChatSnapshot | null {
  const [snapshot, setSnapshot] = useState<AgentChatSnapshot | null>(null);

  useEffect(() => {
    const api = getMboardApi();
    let renewTimer: ReturnType<typeof setInterval> | null = null;
    let isCurrent = true;
    setSnapshot(null);

    const accept = (next: AgentChatSnapshot): void => {
      if (isCurrent && next.key === key) setSnapshot(next);
    };
    const watch = (): void => {
      api
        .watchAgentChat(key)
        .then(accept)
        .catch((error: unknown) => console.error('mboard could not follow the agent chat:', error));
    };
    const start = (): void => {
      if (renewTimer !== null) return;
      watch();
      renewTimer = setInterval(watch, CHAT_WATCH_RENEW_MS);
    };
    const pause = (): void => {
      if (renewTimer === null) return;
      clearInterval(renewTimer);
      renewTimer = null;
      void api.unwatchAgentChat();
    };
    const followVisibility = (): void => (document.visibilityState === 'hidden' ? pause() : start());

    const unsubscribe = api.onAgentChat(accept);
    document.addEventListener('visibilitychange', followVisibility);
    followVisibility();
    return () => {
      isCurrent = false;
      unsubscribe();
      document.removeEventListener('visibilitychange', followVisibility);
      pause();
    };
  }, [key]);

  return snapshot;
}
