import { useCallback, useEffect, useState } from 'react';

/** How the Agents view shows sessions: as the city street, as the top-down HQ room (ADR 0028), or as cards. */
export type AgentsLayout = 'city' | 'hq' | 'cards';

/** Where the renderer's local storage keeps the Agents view's layout, shared by every profile (ADR 0024). */
export const AGENTS_LAYOUT_STORAGE_KEY = 'mboard.agentsLayout';

/** The layout before anything is remembered. */
export const DEFAULT_AGENTS_LAYOUT: AgentsLayout = 'city';

/** Reads a remembered layout, falling back to the city for anything mboard doesn't know. */
export function parseAgentsLayout(stored: string | null): AgentsLayout {
  return stored === 'city' || stored === 'hq' || stored === 'cards' ? stored : DEFAULT_AGENTS_LAYOUT;
}

function readRememberedLayout(): AgentsLayout {
  try {
    return parseAgentsLayout(window.localStorage.getItem(AGENTS_LAYOUT_STORAGE_KEY));
  } catch (error) {
    console.error('mboard could not read the Agents layout it remembered:', error);
    return DEFAULT_AGENTS_LAYOUT;
  }
}

/**
 * The Agents view's layout, remembered across launches and profile switches in local storage, like the board's
 * (ADR 0020). Storage that can't be read or written costs only the memory: the layout still changes now.
 */
export function useAgentsLayout(): { layout: AgentsLayout; setLayout: (layout: AgentsLayout) => void } {
  const [layout, setLayoutState] = useState(readRememberedLayout);

  useEffect(() => {
    try {
      window.localStorage.setItem(AGENTS_LAYOUT_STORAGE_KEY, layout);
    } catch (error) {
      console.error('mboard could not remember the Agents layout:', error);
    }
  }, [layout]);

  const setLayout = useCallback((next: AgentsLayout) => setLayoutState(next), []);
  return { layout, setLayout };
}
