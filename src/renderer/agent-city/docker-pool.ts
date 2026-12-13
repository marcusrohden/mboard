import { cityHueIndex, type DockerContainer } from '../../domain';
import type { CityTheme } from './city-theme';
import { GLYPH_HEIGHT, drawText, textWidth } from './pixel-font';

/** Where a scene keeps its Docker pool, in the scene's own pixels: the deck around the water included. */
export interface PoolArea {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where one container swims: the top-left of its cap. */
export interface SwimmerSpot {
  x: number;
  y: number;
}

const DECK = 2;
const SPACING = 6;
const SWIMMER_SIZE = 3;
const LABEL_GAP = 2;

const POOL_COLOURS = {
  deck: '#d4e1ea',
  deckEdge: '#8ea3b3',
  water: '#1f72d6',
  deepWater: '#1659b0',
  ripple: '#7cc6ff',
  ladder: '#f1f7fb',
  splash: '#c4e8ff',
  label: '#9fd4ff',
} as const;

function waterOf(area: PoolArea): PoolArea {
  return { left: area.left + DECK, top: area.top + DECK, width: area.width - 2 * DECK, height: area.height - 2 * DECK };
}

/** How many containers swim in a pool of `area` at once: a grid of swimmers, a few pixels apart, inside the water. */
export function poolCapacity(area: PoolArea): number {
  const water = waterOf(area);
  const columns = Math.max(0, Math.floor((water.width - SWIMMER_SIZE) / SPACING) + 1);
  const rows = Math.max(0, Math.floor((water.height - SWIMMER_SIZE - 1) / SPACING) + 1);
  return columns * rows;
}

/**
 * Where each of `count` containers swims in `area`, at most `poolCapacity` of them, spread across the pool rather than
 * bunched in a corner. Every spot keeps the swimmer, with the pixel it bobs by, inside the water.
 */
export function swimmerSpots(area: PoolArea, count: number): SwimmerSpot[] {
  const water = waterOf(area);
  const columns = Math.max(1, Math.floor((water.width - SWIMMER_SIZE) / SPACING) + 1);
  const capacity = poolCapacity(area);
  const shown = Math.min(count, capacity);
  return Array.from({ length: shown }, (_, index) => {
    const cell = Math.floor((index * capacity) / shown);
    return {
      x: water.left + 1 + (cell % columns) * SPACING,
      y: water.top + 1 + Math.floor(cell / columns) * SPACING,
    };
  });
}

/** The words over the pool: `DOCKER` and how many containers run, with those that don't fit counted on. */
export function poolLabel(count: number, capacity: number): string {
  return count > capacity ? `DOCKER ${count} (+${count - capacity})` : `DOCKER ${count}`;
}

/**
 * Paints the Docker pool (ADR 0030): a small blue pool with a deck and a ladder, its water rippling with `seconds`,
 * and one swimmer per running container, each in a cap of its own colour, bobbing on the spot. Its label sits above
 * it. Under reduced motion `seconds` stands still, and so does the water.
 */
export function paintDockerPool(
  context: CanvasRenderingContext2D,
  area: PoolArea,
  containers: readonly DockerContainer[],
  seconds: number,
  theme: CityTheme,
): void {
  const water = waterOf(area);
  context.fillStyle = POOL_COLOURS.deckEdge;
  context.fillRect(area.left - 1, area.top - 1, area.width + 2, area.height + 2);
  context.fillStyle = POOL_COLOURS.deck;
  context.fillRect(area.left, area.top, area.width, area.height);
  context.fillStyle = POOL_COLOURS.water;
  context.fillRect(water.left, water.top, water.width, water.height);
  context.fillStyle = POOL_COLOURS.deepWater;
  context.fillRect(water.left, water.top + (water.height >> 1), water.width, water.height - (water.height >> 1));
  paintRipples(context, water, seconds);
  context.fillStyle = POOL_COLOURS.ladder;
  context.fillRect(water.left + water.width - 3, water.top, 1, 3);
  context.fillRect(water.left + water.width - 1, water.top, 1, 3);
  context.fillRect(water.left + water.width - 3, water.top + 1, 3, 1);

  const spots = swimmerSpots(area, containers.length);
  spots.forEach((spot, index) => {
    const container = containers[index];
    if (container === undefined) return;
    const bob = Math.sin(seconds * 3 + index * 1.7) > 0 ? 0 : 1;
    const drift = Math.round(Math.sin(seconds * 0.8 + index));
    const x = spot.x + drift;
    const y = spot.y + bob;
    const hues = theme.agent.hues;
    context.fillStyle = hues[cityHueIndex(container.id, hues.length)] ?? POOL_COLOURS.ripple;
    context.fillRect(x, y, SWIMMER_SIZE, 2);
    context.fillStyle = theme.agent.skin;
    context.fillRect(x, y + 2, SWIMMER_SIZE, 1);
    if (bob === 1) {
      context.fillStyle = POOL_COLOURS.splash;
      context.fillRect(x - 1, y + 2, 1, 1);
      context.fillRect(x + SWIMMER_SIZE, y + 2, 1, 1);
    }
  });

  const label = poolLabel(containers.length, spots.length);
  const labelX = area.left + ((area.width - textWidth(label)) >> 1);
  drawText(context, label, labelX, area.top - LABEL_GAP - GLYPH_HEIGHT - 1, POOL_COLOURS.label);
}

function paintRipples(context: CanvasRenderingContext2D, water: PoolArea, seconds: number): void {
  context.fillStyle = POOL_COLOURS.ripple;
  for (let row = 1; row < water.height - 1; row += 3) {
    const shift = Math.floor(seconds * 4 + row * 2) % 8;
    for (let column = shift; column < water.width - 2; column += 8) {
      context.fillRect(water.left + column, water.top + row, 2, 1);
    }
  }
}
