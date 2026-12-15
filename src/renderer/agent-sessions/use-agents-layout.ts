import { useCallback, useEffect, useState } from 'react';
import type { ViewPreferenceKey } from '../../domain';
import { viewPreferences } from '../view-preferences/view-preferences';

/** How the Agents view shows sessions: as the city street, as the top-down HQ room (ADR 0028), or as cards. */
export type AgentsLayout = 'city' | 'hq' | 'cards';

/** The view preference that keeps the Agents view's layout, shared by every profile (ADR 0024, ADR 0050). */
export const AGENTS_LAYOUT_STORAGE_KEY = 'mboard.agentsLayout' satisfies ViewPreferenceKey;

/** The layout before anything is remembered. */
export const DEFAULT_AGENTS_LAYOUT: AgentsLayout = 'city';

/** Reads a remembered layout, falling back to the city for anything mboard doesn't know. */
export function parseAgentsLayout(stored: string | null): AgentsLayout {
  return stored === 'city' || stored === 'hq' || stored === 'cards' ? stored : DEFAULT_AGENTS_LAYOUT;
}

function readRememberedLayout(): AgentsLayout {
  return parseAgentsLayout(viewPreferences.getItem(AGENTS_LAYOUT_STORAGE_KEY));
}

/**
 * The Agents view's layout, remembered across launches and profile switches in mboard's view preferences, like the
 * board's (ADR 0020, ADR 0050).
 */
export function useAgentsLayout(): { layout: AgentsLayout; setLayout: (layout: AgentsLayout) => void } {
  const [layout, setLayoutState] = useState(readRememberedLayout);
  useEffect(() => viewPreferences.setItem(AGENTS_LAYOUT_STORAGE_KEY, layout), [layout]);
  const setLayout = useCallback((next: AgentsLayout) => setLayoutState(next), []);
  return { layout, setLayout };
}
