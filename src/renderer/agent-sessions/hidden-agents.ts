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

/** The agents the person hid, whether they show anyway, and how to change both. */
export interface HiddenAgents {
  hidden: ReadonlySet<string>;
  showHidden: boolean;
  /** Hides the agent with `key`, or shows it again when it is hidden. */
  toggle: (key: string) => void;
  setShowHidden: (show: boolean) => void;
  /** Forgets every hidden agent not among `running`, as their sessions have ended. */
  forgetEnded: (running: readonly string[]) => void;
}

/**
 * The agent sessions the person hid with the eye on their card, kept in mboard's view preferences across launches
 * until each session ends, and whether hidden ones show anyway, faded (ADR 0053). Every component using it follows a
 * change at once.
 */
export function useHiddenAgents(): HiddenAgents {
  const hidden = useSyncExternalStore((listener) => viewPreferences.subscribe(listener), hiddenSnapshot);
  const showHidden = useSyncExternalStore((listener) => viewPreferences.subscribe(listener), showHiddenSnapshot);
  const toggle = useCallback((key: string) => {
    const next = new Set(hiddenSnapshot());
    if (!next.delete(key)) next.add(key);
    keepHidden(next);
  }, []);
  const setShowHidden = useCallback(
    (show: boolean) => viewPreferences.setItem(SHOW_HIDDEN_AGENTS_KEY, String(show)),
    [],
  );
  const forgetEnded = useCallback((running: readonly string[]) => {
    const current = hiddenSnapshot();
    const kept = new Set([...current].filter((key) => running.includes(key)));
    if (kept.size !== current.size) keepHidden(kept);
  }, []);
  return { hidden, showHidden, toggle, setShowHidden, forgetEnded };
}
