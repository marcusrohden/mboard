import { useCallback, useSyncExternalStore } from 'react';
import type { ViewPreferenceKey } from '../../domain';
import { viewPreferences } from '../view-preferences/view-preferences';

/** The view preference that keeps the keys of the agent sessions the person hid (ADR 0053). */
export const HIDDEN_AGENTS_KEY = 'mboard.hiddenAgents' satisfies ViewPreferenceKey;
/** The view preference that keeps whether hidden agents show anyway, faded. */
export const SHOW_HIDDEN_AGENTS_KEY = 'mboard.showHiddenAgents' satisfies ViewPreferenceKey;

/** Reads the keys of hidden agents, as a JSON list of text, ignoring anything else. */
export function parseHiddenAgents(stored: string | null): ReadonlySet<string> {
  try {
    const parsed = stored === null ? [] : (JSON.parse(stored) as unknown);
    return new Set(Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === 'string') : []);
  } catch {
    return new Set();
  }
}

let cachedText: string | null = null;
let cachedSet: ReadonlySet<string> = new Set();

function hiddenSnapshot(): ReadonlySet<string> {
  const text = viewPreferences.getItem(HIDDEN_AGENTS_KEY);
  if (text !== cachedText) {
    cachedText = text;
    cachedSet = parseHiddenAgents(text);
  }
  return cachedSet;
}

function showHiddenSnapshot(): boolean {
  return viewPreferences.getItem(SHOW_HIDDEN_AGENTS_KEY) === 'true';
}

function keepHidden(keys: ReadonlySet<string>): void {
  viewPreferences.setItem(HIDDEN_AGENTS_KEY, JSON.stringify([...keys].sort()));
}

/** How long a hidden agent's session must be missing from the sessions read before it counts as ended. */
export const HIDDEN_AGENT_GRACE_MS = 30_000;

/** When each hidden agent's session was first missing from the sessions read, by its key. */
const missingSince = new Map<string, number>();

function subscribe(listener: () => void): () => void {
  return viewPreferences.subscribe(listener);
}

/** The agents the person hid, whether they show anyway, and how to change both. */
export interface HiddenAgents {
  hidden: ReadonlySet<string>;
  showHidden: boolean;
  /** Hides the agent with `key`, or shows it again when it is hidden. */
  toggle: (key: string) => void;
  setShowHidden: (show: boolean) => void;
  /**
   * Forgets each hidden agent whose session has been missing from the sessions read, `running`, for
   * `HIDDEN_AGENT_GRACE_MS` by `now`, as it has ended; a session missing from one read only, as when its record was
   * being written, stays hidden.
   */
  forgetEnded: (running: readonly string[], now: number) => void;
}

/**
 * The agent sessions the person hid with the eye on their card, kept in mboard's view preferences across launches
 * until each session ends, and whether hidden ones show anyway, faded (ADR 0053). Show hidden turns itself off once
 * nothing is hidden, so the next agent hidden leaves the view. Every component using it follows a change at once.
 */
export function useHiddenAgents(): HiddenAgents {
  const hidden = useSyncExternalStore(subscribe, hiddenSnapshot);
  const showHidden = useSyncExternalStore(subscribe, showHiddenSnapshot);
  const setShowHidden = useCallback(
    (show: boolean) => viewPreferences.setItem(SHOW_HIDDEN_AGENTS_KEY, String(show)),
    [],
  );
  const toggle = useCallback((key: string) => {
    const next = new Set(hiddenSnapshot());
    if (!next.delete(key)) next.add(key);
    if (next.size === 0) viewPreferences.setItem(SHOW_HIDDEN_AGENTS_KEY, 'false');
    keepHidden(next);
  }, []);
  const forgetEnded = useCallback((running: readonly string[], now: number) => {
    const current = hiddenSnapshot();
    const isRunning = new Set(running);
    for (const key of missingSince.keys()) if (!current.has(key) || isRunning.has(key)) missingSince.delete(key);
    const ended = [...current].filter((key) => {
      if (isRunning.has(key)) return false;
      const since = missingSince.get(key) ?? now;
      missingSince.set(key, since);
      return now - since >= HIDDEN_AGENT_GRACE_MS;
    });
    if (ended.length === 0) return;
    for (const key of ended) missingSince.delete(key);
    const kept = new Set([...current].filter((key) => !ended.includes(key)));
    if (kept.size === 0) viewPreferences.setItem(SHOW_HIDDEN_AGENTS_KEY, 'false');
    keepHidden(kept);
  }, []);
  return { hidden, showHidden, toggle, setShowHidden, forgetEnded };
}

/** Forgets when hidden agents went missing, for a test to start afresh. */
export function resetHiddenAgents(): void {
  missingSince.clear();
}
