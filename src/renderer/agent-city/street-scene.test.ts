import { describe, expect, it } from 'vitest';
import { CITY_STAGES } from '../../domain';
import { STREET_POOL_WATER, StreetScene } from './street-scene';
import { PASTEL_NIGHT_THEME } from './themes';

const SLOTS_PER_DISTRICT = 12;
const SWIMMER = { width: 11, height: 8, shoulders: 2, paddle: 2 } as const;

describe('StreetScene', () => {
  const scene = new StreetScene(PASTEL_NIGHT_THEME);

  it('gives each district twelve distinct places for sessions', () => {
    const all = new Set<string>();
    for (const stage of CITY_STAGES) {
      for (let index = 0; index < SLOTS_PER_DISTRICT; index++) {
        const place = scene.slot(stage, index, 'session');
        all.add(`${place.x},${place.y}`);
      }
    }
    expect(all.size).toBe(CITY_STAGES.length * SLOTS_PER_DISTRICT);
  });

  it('keeps every swimmer in the pool club’s water as it paddles, shoulders under the surface', () => {
    for (let index = 0; index < SLOTS_PER_DISTRICT; index++) {
      const place = scene.slot('inactive', index, 'session');
      const leftmost = Math.round(place.x - SWIMMER.paddle - SWIMMER.width / 2);
      const rightmost = Math.round(place.x + SWIMMER.paddle - SWIMMER.width / 2) + SWIMMER.width;
      expect(leftmost, `#${index}`).toBeGreaterThanOrEqual(STREET_POOL_WATER.left);
      expect(rightmost, `#${index}`).toBeLessThanOrEqual(STREET_POOL_WATER.right);
      expect(place.y - SWIMMER.shoulders, `#${index}`).toBeGreaterThan(STREET_POOL_WATER.top);
      expect(place.y, `#${index}`).toBeLessThan(STREET_POOL_WATER.bottom);
    }
  });

  it('puts each row of swimmers in front of the one before, so the back rows still show', () => {
    for (let column = 0; column < 4; column++) {
      const back = scene.slot('inactive', column, 'session');
      const front = scene.slot('inactive', column + 4, 'session');
      expect(front.y).toBeGreaterThan(back.y);
    }
  });

  it('walks a session from the pavement up into the pool, and back down to leave', () => {
    const place = scene.slot('inactive', 5, 'session');
    const entry = scene.entry('session');
    expect(scene.route(entry, place, 'session').at(-1)).toEqual(place);
    const [down] = scene.exit(place, 'session');
    expect(down?.x).toBe(place.x);
    expect(down?.y).toBeGreaterThan(scene.slot('idle', 0, 'session').y);
  });
});
