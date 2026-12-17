import { useCallback, useSyncExternalStore } from 'react';
import type { ViewPreferenceKey } from '../../domain';
import { viewPreferences } from '../view-preferences/view-preferences';

/** The view preference that keeps how long an agent stays idle before it is not active, shared by every profile. */
export const INACTIVE_AFTER_STORAGE_KEY = 'mboard.agentsInactiveAfter' satisfies ViewPreferenceKey;

/** The view preference that keeps whether the Cards view's Not active group is open. */
export const INACTIVE_OPEN_STORAGE_KEY = 'mboard.agentsInactiveOpen' satisfies ViewPreferenceKey;

const HOUR_MS = 3_600_000;

/** The limits the person can choose, in hours, or `never` for no limit. */
export const INACTIVE_AFTER_CHOICES = ['never', '2', '4', '8', '12', '24'] as const;

export type InactiveAfterChoice = (typeof INACTIVE_AFTER_CHOICES)[number];

/** The limit before anything is remembered: 8 hours. */
export const DEFAULT_INACTIVE_AFTER: InactiveAfterChoice = '8';

/** The choice `value` names, or the default for anything that isn't one. */
export function parseInactiveAfter(value: string | null): InactiveAfterChoice {
  return INACTIVE_AFTER_CHOICES.find((choice) => choice === value) ?? DEFAULT_INACTIVE_AFTER;
}

/** A choice as milliseconds, or `null` for no limit. */
export function inactiveAfterMs(choice: InactiveAfterChoice): number | null {
  return choice === 'never' ? null : Number(choice) * HOUR_MS;
}

/** How a choice reads in Settings, such as "8 hours" or "Never". */
export function inactiveAfterText(choice: InactiveAfterChoice): string {
  return choice === 'never' ? 'Never' : `${choice} hours`;
}

function subscribe(listener: () => void): () => void {
  return viewPreferences.subscribe(listener);
}

/**
 * How long an agent stays idle before the Agents view shows it as not active, at the pool (ADR 0067), remembered
 * across launches and profile switches in mboard's view preferences (ADR 0050). Every component using it follows a
 * change at once.
 */
export function useInactiveAfter(): {
  choice: InactiveAfterChoice;
  limitMs: number | null;
  setChoice: (choice: InactiveAfterChoice) => void;
} {
  const choice = useSyncExternalStore(subscribe, () =>
    parseInactiveAfter(viewPreferences.getItem(INACTIVE_AFTER_STORAGE_KEY)),
  );
  const setChoice = useCallback(
    (next: InactiveAfterChoice) => viewPreferences.setItem(INACTIVE_AFTER_STORAGE_KEY, next),
    [],
  );
  return { choice, limitMs: inactiveAfterMs(choice), setChoice };
}

/** Whether the Cards view's Not active group is open, closed until the person opens it, and remembered. */
export function useInactiveGroupOpen(): { isOpen: boolean; setOpen: (isOpen: boolean) => void } {
  const isOpen = useSyncExternalStore(subscribe, () => viewPreferences.getItem(INACTIVE_OPEN_STORAGE_KEY) === 'true');
  const setOpen = useCallback((next: boolean) => viewPreferences.setItem(INACTIVE_OPEN_STORAGE_KEY, String(next)), []);
  return { isOpen, setOpen };
}
