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

/** The hue, in degrees, of a colour that isn't grey, from its channels from 0 to 1. */
function hueOf(red: number, green: number, blue: number, max: number, delta: number): number {
  if (max === red) return (((green - blue) / delta) % 6) * 60;
  if (max === green) return ((blue - red) / delta + 2) * 60;
  return ((red - green) / delta + 4) * 60;
}

/** `colour` with its hue turned by `degrees` around the colour wheel, keeping its saturation and lightness. */
export function rotateHue(colour: string, degrees: number): string {
  const [red, green, blue] = toRgb(colour).map((value) => value / 255) as [number, number, number];
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2;
  const delta = max - min;
  if (delta === 0) return colour;
  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  const hue = (((hueOf(red, green, blue, max, delta) + degrees) % 360) + 360) % 360;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const second = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const offset = lightness - chroma / 2;
  const sectors: readonly (readonly [number, number, number])[] = [
    [chroma, second, 0],
    [second, chroma, 0],
    [0, chroma, second],
    [0, second, chroma],
    [second, 0, chroma],
    [chroma, 0, second],
  ];
  const channels = sectors[Math.floor(hue / 60) % 6] ?? [0, 0, 0];
  return toHex(channels.map((channel) => (channel + offset) * 255));
}

/** The golden angle, in degrees: turning by it again and again never lands two hues close together. */
const GOLDEN_ANGLE = 137.508;

/**
 * The colour for agent colour `index` from a theme's `hues`: the theme's own while there are enough, then its hues
 * turned round the colour wheel, so every agent keeps a colour of its own however many there are.
 */
export function agentHue(hues: readonly string[], index: number): string | undefined {
  const base = hues[index % hues.length];
  if (base === undefined) return undefined;
  const round = Math.floor(index / hues.length);
  return round === 0 ? base : rotateHue(base, GOLDEN_ANGLE * round);
}
