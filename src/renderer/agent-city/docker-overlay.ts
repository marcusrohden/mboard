import { cityHueIndex, type DockerContainer } from '../../domain';
import type { CityTheme } from './city-theme';
import { GLYPH_HEIGHT, drawText, textWidth } from './pixel-font';

/** A box in the canvas's own pixels. */
export interface OverlayBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

const MARGIN = 4;
const PADDING = 3;
const ICON_WIDTH = 5;
const ICON_HEIGHT = 4;
const ICON_GAP = 2;
const ICONS_PER_ROW = 8;
const MAX_ROWS = 2;
const LABEL_GAP = 3;
const BACKDROP = 'rgba(5, 2, 10, 0.7)';
const LABEL_COLOUR = '#9fd4ff';
const STRIPE_COLOUR = 'rgba(0, 0, 0, 0.35)';

/** How many container icons the overlay holds at most; the rest are counted in its label. */
export const OVERLAY_CAPACITY = ICONS_PER_ROW * MAX_ROWS;

/** The words in the overlay: `DOCKER`, how many containers run, and how many of them have no icon. */
export function overlayLabel(count: number): string {
  return count > OVERLAY_CAPACITY ? `DOCKER ${count} (+${count - OVERLAY_CAPACITY})` : `DOCKER ${count}`;
}

/** Where the overlay sits for `count` containers on a canvas `canvasWidth` wide: its top right corner. */
export function overlayBox(count: number, canvasWidth: number): OverlayBox {
  const shown = Math.min(count, OVERLAY_CAPACITY);
  const columns = Math.min(shown, ICONS_PER_ROW);
  const rows = Math.ceil(shown / ICONS_PER_ROW);
  const iconsWidth = columns * ICON_WIDTH + Math.max(0, columns - 1) * ICON_GAP;
  const iconsHeight = rows * ICON_HEIGHT + Math.max(0, rows - 1) * ICON_GAP;
  const width = Math.max(textWidth(overlayLabel(count)), iconsWidth) + 2 * PADDING;
  const height = GLYPH_HEIGHT + LABEL_GAP + iconsHeight + 2 * PADDING;
  return { left: canvasWidth - width - MARGIN, top: MARGIN, width, height };
}

/** Where each of the first `OVERLAY_CAPACITY` containers' icons goes in `box`: the top-left of each. */
export function iconSpots(box: OverlayBox, count: number): { x: number; y: number }[] {
  const shown = Math.min(count, OVERLAY_CAPACITY);
  const top = box.top + PADDING + GLYPH_HEIGHT + LABEL_GAP;
  return Array.from({ length: shown }, (_, index) => ({
    x: box.left + PADDING + (index % ICONS_PER_ROW) * (ICON_WIDTH + ICON_GAP),
    y: top + Math.floor(index / ICONS_PER_ROW) * (ICON_HEIGHT + ICON_GAP),
  }));
}

/**
 * Paints the Docker containers running now (ADR 0030) as a small overlay in the canvas's top right corner, over a
 * backdrop of 70% alpha: its label, then a little box icon per container, each in a colour of its own. With no
 * containers running it paints nothing.
 */
export function paintDockerOverlay(
  context: CanvasRenderingContext2D,
  canvasWidth: number,
  containers: readonly DockerContainer[],
  theme: CityTheme,
): void {
  if (containers.length === 0) return;
  const box = overlayBox(containers.length, canvasWidth);
  context.fillStyle = BACKDROP;
  context.fillRect(box.left, box.top, box.width, box.height);
  drawText(context, overlayLabel(containers.length), box.left + PADDING, box.top + PADDING, LABEL_COLOUR);
  const hues = theme.agent.hues;
  iconSpots(box, containers.length).forEach((spot, index) => {
    const container = containers[index];
    if (container === undefined) return;
    context.fillStyle = hues[cityHueIndex(container.id, hues.length)] ?? LABEL_COLOUR;
    context.fillRect(spot.x, spot.y, ICON_WIDTH, ICON_HEIGHT);
    context.fillStyle = STRIPE_COLOUR;
    context.fillRect(spot.x + 1, spot.y + 1, 1, ICON_HEIGHT - 2);
    context.fillRect(spot.x + 3, spot.y + 1, 1, ICON_HEIGHT - 2);
  });
}
