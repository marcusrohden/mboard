import { useEffect, useState } from 'react';
import type { AgentChatSnapshot } from '../../shared/contract';
import { getMboardApi } from '../mboard-api';
import { useToasts } from '../notices/ToastProvider';

/** How often the drawer renews its watch, well inside main's 30-second watch period. */
export const CHAT_WATCH_RENEW_MS = 10_000;

/** The conversation the drawer shows, or why it can't be followed. */
export interface AgentChatView {
  /** `null` until the first snapshot for this key arrives. */
  snapshot: AgentChatSnapshot | null;
  /** Why main couldn't follow the session, such as it having ended, or `null`. */
  error: string | null;
}

const logFailure = (error: unknown): void =>
  console.error('mboard could not follow the agent chat:', error instanceof Error ? error.message : error);

/**
 * The conversation of the session with `key`, for as long as the chat drawer shows it and the window can be seen
 * (ADR 0027). It watches when the key changes and renews the watch every 10 seconds, stops while the window is
 * hidden, and stops on unmount. A watch's answer that arrives after a push sent while it was asked is dropped, since
 * the push is as new or newer: an older picture never replaces a newer one.
 */
export function useAgentChat(key: string): AgentChatView {
  const [view, setView] = useState<AgentChatView>({ snapshot: null, error: null });

  useEffect(() => {
    const api = getMboardApi();
    let renewTimer: ReturnType<typeof setInterval> | null = null;
    let isCurrent = true;
    setView({ snapshot: null, error: null });

    let pushes = 0;
    const accept = (next: AgentChatSnapshot): void => {
      if (isCurrent && next.key === key) setView({ snapshot: next, error: null });
    };
    const acceptPush = (next: AgentChatSnapshot): void => {
      if (next.key !== key) return;
      pushes += 1;
      accept(next);
    };
    const watch = (): void => {
      const pushesBefore = pushes;
      api
        .watchAgentChat(key)
        .then((next) => {
          if (pushes === pushesBefore) accept(next);
        })
        .catch((error: unknown) => {
          logFailure(error);
          if (isCurrent) {
            const message = error instanceof Error ? error.message : String(error);
            setView((current) => (current.snapshot === null ? { snapshot: null, error: message } : current));
          }
        });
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
      api.unwatchAgentChat().catch(logFailure);
    };
    const followVisibility = (): void => (document.visibilityState === 'hidden' ? pause() : start());

    const unsubscribe = api.onAgentChat(acceptPush);
    document.addEventListener('visibilitychange', followVisibility);
    followVisibility();
    return () => {
      isCurrent = false;
      unsubscribe();
      document.removeEventListener('visibilitychange', followVisibility);
      pause();
    };
  }, [key]);

  return view;
}

/**
 * Shows, as a toast, what main tells the person about the chat whatever is on screen, such as a handoff that failed
 * after the drawer closed. Mount it once, inside the toasts.
 */
export function AgentChatNotices(): null {
  const notify = useToasts();
  useEffect(() => getMboardApi().onAgentChatNotice((notice) => notify(notice)), [notify]);
  return null;
}
