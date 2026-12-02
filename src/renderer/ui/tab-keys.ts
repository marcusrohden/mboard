const STEP_KEYS: Readonly<Record<string, number>> = { ArrowRight: 1, ArrowLeft: -1 };

/**
 * The tab a key moves to in a horizontal tab list of `count` tabs, as in any tab list: the arrow keys step and
 * wrap round, Home goes to the first tab and End to the last. `null` for any other key.
 */
export function tabIndexAfterKey(key: string, current: number, count: number): number | null {
  const step = STEP_KEYS[key];
  if (step !== undefined) return (current + step + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}
