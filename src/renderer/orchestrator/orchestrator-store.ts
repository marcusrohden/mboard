import { useSyncExternalStore } from 'react';
import type { OrchestratedStart, OrchestratorPlan } from '../../domain';

/**
 * Where the orchestrator has got to: nothing asked; asking Claude; a plan to check; starting its agents one after
 * another, with how each has gone so far; or done, with how each went.
 */
export type OrchestratorPhase =
  | { kind: 'idle' }
  | { kind: 'planning' }
  | { kind: 'planned'; plan: OrchestratorPlan }
  | { kind: 'starting'; plan: OrchestratorPlan; results: OrchestratedStart[] }
  | { kind: 'done'; results: OrchestratedStart[] };

/** The orchestrator's request and phase. */
export interface OrchestratorState {
  request: string;
  phase: OrchestratorPhase;
}

let state: OrchestratorState = { request: '', phase: { kind: 'idle' } };
const listeners = new Set<() => void>();

/**
 * Changes the orchestrator's state, which lives outside the box, so switching layout or leaving the Agents view while
 * Claude plans or agents start loses nothing: the work goes on and its outcome is there when the box shows again.
 */
export function updateOrchestrator(change: (current: OrchestratorState) => OrchestratorState): void {
  state = change(state);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The orchestrator's state, following every change. */
export function useOrchestrator(): OrchestratorState {
  return useSyncExternalStore(subscribe, () => state);
}

/** Starts the orchestrator afresh, for a test. */
export function resetOrchestrator(): void {
  state = { request: '', phase: { kind: 'idle' } };
}
