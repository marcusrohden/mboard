import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CITY_STAGE_DWELL_MS,
  sessionCityStage,
  type AgentSession,
  type CityStage,
  type SettledStage,
} from '../../domain';
import { nextSettleAt, settleStages } from './stage-groups';

function observedStages(sessions: readonly AgentSession[]): Map<string, CityStage> {
  return new Map(sessions.map((session) => [session.key, sessionCityStage(session)]));
}

/**
 * Each session's stage as the Cards view groups it: settled as the city settles it (ADR 0024), so a card moves to
 * another group only once its agent has been doing something else for a moment, and to or from waiting and idle at
 * once. A pending move is settled when it falls due, even with no new snapshot. A session not settled yet shows
 * the stage it is in.
 */
export function useSettledStages(sessions: readonly AgentSession[] | undefined): (session: AgentSession) => CityStage {
  const latest = useRef<readonly AgentSession[]>([]);
  const [settled, setSettled] = useState<ReadonlyMap<string, SettledStage>>(new Map());
  const resettle = useCallback(
    () => setSettled((previous) => settleStages(previous, observedStages(latest.current), Date.now())),
    [],
  );
  useEffect(() => {
    latest.current = sessions ?? [];
    resettle();
  }, [sessions, resettle]);
  useEffect(() => {
    const due = nextSettleAt(settled.values(), CITY_STAGE_DWELL_MS);
    if (due === null) return;
    const timer = window.setTimeout(resettle, Math.max(0, due - Date.now()) + 50);
    return () => window.clearTimeout(timer);
  }, [settled, resettle]);
  return useCallback(
    (session: AgentSession) => settled.get(session.key)?.stage ?? sessionCityStage(session),
    [settled],
  );
}
