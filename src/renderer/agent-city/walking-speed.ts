import { useCallback, useSyncExternalStore } from 'react';

/** Where the renderer's local storage keeps how fast agents walk, shared by every profile, as the layout is. */
export const WALKING_SPEED_STORAGE_KEY = 'mboard.agentsWalkingSpeed';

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

const listeners = new Set<() => void>();
/** The speed last chosen while local storage couldn't take it, so it still holds until the app closes. */
let unsaved: number | null = null;

function snapshot(): number {
  if (unsaved !== null) return unsaved;
  try {
    return parseWalkingSpeed(window.localStorage.getItem(WALKING_SPEED_STORAGE_KEY));
  } catch {
    return DEFAULT_WALKING_SPEED;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function rememberWalkingSpeed(speed: number): void {
  const next = parseWalkingSpeed(String(speed));
  try {
    window.localStorage.setItem(WALKING_SPEED_STORAGE_KEY, String(next));
    unsaved = null;
  } catch (error) {
    unsaved = next;
    console.error('mboard could not remember the walking speed:', error);
  }
  for (const listener of listeners) listener();
}

/**
 * How fast the agents in the city and the HQ walk and fly, as a multiple of the usual speed, remembered across launches
 * and profile switches in local storage. Every component using it follows a change at once. Storage that can't be read
 * or written costs only the memory: the speed still changes now.
 */
export function useWalkingSpeed(): { speed: number; setSpeed: (speed: number) => void } {
  const speed = useSyncExternalStore(subscribe, snapshot);
  const setSpeed = useCallback((next: number) => rememberWalkingSpeed(next), []);
  return { speed, setSpeed };
}
