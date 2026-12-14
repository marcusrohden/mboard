import { describe, expect, it } from 'vitest';
import { OVERLAY_CAPACITY, iconSpots, overlayBox, overlayLabel } from './docker-overlay';

describe('the Docker overlay', () => {
  it('sits in the top right corner, inside the canvas, and grows with the containers', () => {
    const one = overlayBox(1, 480);
    const many = overlayBox(12, 480);
    expect(one.left + one.width).toBeLessThan(480);
    expect(one.top).toBeGreaterThan(0);
    expect(many.height).toBeGreaterThan(one.height);
    expect(many.left + many.width).toBe(one.left + one.width);
  });

  it('keeps every icon inside its box, never two in one spot, and no more than it holds', () => {
    const box = overlayBox(100, 480);
    const spots = iconSpots(box, 100);
    expect(spots).toHaveLength(OVERLAY_CAPACITY);
    expect(new Set(spots.map((spot) => `${spot.x},${spot.y}`)).size).toBe(spots.length);
    for (const spot of spots) {
      expect(spot.x).toBeGreaterThanOrEqual(box.left);
      expect(spot.x + 5).toBeLessThanOrEqual(box.left + box.width);
      expect(spot.y).toBeGreaterThanOrEqual(box.top);
      expect(spot.y + 4).toBeLessThanOrEqual(box.top + box.height);
    }
  });

  it('counts the containers, and the ones without an icon', () => {
    expect(overlayLabel(3)).toBe('DOCKER 3');
    expect(overlayLabel(OVERLAY_CAPACITY + 2)).toBe(`DOCKER ${OVERLAY_CAPACITY + 2} (+2)`);
  });
});
