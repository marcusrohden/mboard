import { useCallback, useSyncExternalStore } from 'react';
import type { ViewPreferenceKey } from '../../domain';
import { viewPreferences } from '../view-preferences/view-preferences';

/** The view preference that keeps how fast agents walk, shared by every profile, as the layout is (ADR 0050). */
export const WALKING_SPEED_STORAGE_KEY = 'mboard.agentsWalkingSpeed' satisfies ViewPreferenceKey;

/** The walking speeds the person can choose, as multiples of the usual speed. */
export const WALKING_SPEED_RANGE = { min: 0.25, max: 3, step: 0.25 } as const;

/** The walking speed before anything is remembered: the usual speed. */
export const DEFAULT_WALKING_SPEED = 1;

/**
 * The walking speed `value` names, to the nearest step inside the range, or the usual speed for anything that isn't a
 * number.
 */
export function parseWalkingSpeed(value: string | null): number {
  const parsed = value === null || value.trim() === '' ? Number.NaN : Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_WALKING_SPEED;
  const { min, max, step } = WALKING_SPEED_RANGE;
  const snapped = Math.round(parsed / step) * step;
  return Math.min(max, Math.max(min, snapped));
}

/** How a walking speed reads, such as "1.5×". */
export function walkingSpeedText(speed: number): string {
  return `${speed}×`;
}

function snapshot(): number {
  return parseWalkingSpeed(viewPreferences.getItem(WALKING_SPEED_STORAGE_KEY));
}

function subscribe(listener: () => void): () => void {
  return viewPreferences.subscribe(listener);
}

function rememberWalkingSpeed(speed: number): void {
  viewPreferences.setItem(WALKING_SPEED_STORAGE_KEY, String(parseWalkingSpeed(String(speed))));
}

/**
 * How fast the agents in the city and the HQ walk and fly, as a multiple of the usual speed, remembered across launches
 * and profile switches in mboard's view preferences (ADR 0050). Every component using it follows a change at once.
 */
export function useWalkingSpeed(): { speed: number; setSpeed: (speed: number) => void } {
  const speed = useSyncExternalStore(subscribe, snapshot);
  const setSpeed = useCallback((next: number) => rememberWalkingSpeed(next), []);
  return { speed, setSpeed };
}
