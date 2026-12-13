import { describe, expect, it } from 'vitest';
import { poolCapacity, poolLabel, swimmerSpots, type PoolArea } from './docker-pool';

const AREA: PoolArea = { left: 100, top: 50, width: 60, height: 18 };

describe('the Docker pool', () => {
  it('keeps every swimmer, with the pixel it bobs and drifts by, inside the water', () => {
    const spots = swimmerSpots(AREA, poolCapacity(AREA));
    expect(spots.length).toBeGreaterThan(10);
    for (const spot of spots) {
      expect(spot.x - 1).toBeGreaterThanOrEqual(AREA.left + 2);
      expect(spot.x + 3 + 1).toBeLessThanOrEqual(AREA.left + AREA.width - 2);
      expect(spot.y).toBeGreaterThanOrEqual(AREA.top + 2);
      expect(spot.y + 3 + 1).toBeLessThanOrEqual(AREA.top + AREA.height - 2);
    }
  });

  it('never puts two swimmers in one spot, and places no more than fit', () => {
    const spots = swimmerSpots(AREA, 100);
    expect(spots).toHaveLength(poolCapacity(AREA));
    expect(new Set(spots.map((spot) => `${spot.x},${spot.y}`)).size).toBe(spots.length);
  });

  it('counts the containers, and the ones that don’t fit', () => {
    expect(poolLabel(0, 18)).toBe('DOCKER 0');
    expect(poolLabel(3, 18)).toBe('DOCKER 3');
    expect(poolLabel(20, 18)).toBe('DOCKER 20 (+2)');
  });
});
