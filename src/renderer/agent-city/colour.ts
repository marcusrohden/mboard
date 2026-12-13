/** `#rrggbb` as red, green and blue from 0 to 255. */
export function toRgb(colour: string): [number, number, number] {
  return [1, 3, 5].map((start) => parseInt(colour.slice(start, start + 2), 16)) as [number, number, number];
}

function toHex(channels: readonly number[]): string {
  return `#${channels
    .map((value) =>
      Math.round(Math.max(0, Math.min(255, value)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/** The colour `amount` of the way from `from` to `to`, both `#rrggbb`. */
export function mix(from: string, to: string, amount: number): string {
  const start = toRgb(from);
  const end = toRgb(to);
  return toHex(start.map((value, index) => value + ((end[index] ?? value) - value) * amount));
}

/** A repeatable pseudo-random sequence in [0, 1), so the same scenery is drawn every time. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
