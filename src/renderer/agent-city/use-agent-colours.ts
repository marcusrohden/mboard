import { useCallback, useMemo, useRef } from 'react';
import { assignCityColours, type AgentSession } from '../../domain';
import { agentHue } from './colour';
import type { CityTheme } from './city-theme';

/** Each running session's colour: its index in the theme's palette, and the colour itself. */
export interface AgentColours {
  /** Each session's colour index, as `assignCityColours` gave it. */
  colours: ReadonlyMap<string, number>;
  /** The colour the session with this key is drawn in, or `undefined` for a key with no colour, such as one that ended. */
  hueOf: (key: string) => string | undefined;
}

/**
 * Gives every running session a colour no other running one has, kept for as long as it runs, so the city, the
 * agents' names and the chat all show a session in the same colour.
 */
export function useAgentColours(sessions: readonly AgentSession[] | undefined, theme: CityTheme): AgentColours {
  const coloursRef = useRef<ReadonlyMap<string, number>>(new Map());
  const colours = useMemo(() => {
    const next = assignCityColours(
      (sessions ?? []).map((session) => session.key),
      coloursRef.current,
      theme.agent.hues.length,
    );
    coloursRef.current = next;
    return next;
  }, [sessions, theme]);
  const hueOf = useCallback(
    (key: string): string | undefined => {
      const index = colours.get(key);
      return index === undefined ? undefined : agentHue(theme.agent.hues, index);
    },
    [colours, theme],
  );
  return { colours, hueOf };
}
