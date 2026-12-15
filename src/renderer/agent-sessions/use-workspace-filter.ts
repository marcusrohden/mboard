import { useCallback, useSyncExternalStore } from 'react';
import type { ViewPreferenceKey } from '../../domain';
import { viewPreferences } from '../view-preferences/view-preferences';

/** The view preference that keeps which workspace's agents the Agents view shows, or all (ADR 0057). */
export const WORKSPACE_FILTER_KEY = 'mboard.agentsWorkspaceFilter' satisfies ViewPreferenceKey;

/** The filter that shows every agent. */
export const SHOW_ALL_AGENTS = '';

function subscribe(listener: () => void): () => void {
  return viewPreferences.subscribe(listener);
}

function filterSnapshot(): string {
  return viewPreferences.getItem(WORKSPACE_FILTER_KEY) ?? SHOW_ALL_AGENTS;
}

/**
 * Which workspace's agents the Agents view shows: a workspace's id, or `SHOW_ALL_AGENTS`, remembered across launches
 * in mboard's view preferences (ADR 0050, ADR 0057). Every component using it follows a change at once.
 */
export function useWorkspaceFilter(): { filter: string; setFilter: (filter: string) => void } {
  const filter = useSyncExternalStore(subscribe, filterSnapshot);
  const setFilter = useCallback((next: string) => viewPreferences.setItem(WORKSPACE_FILTER_KEY, next), []);
  return { filter, setFilter };
}
