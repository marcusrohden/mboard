import { describe, expect, it } from 'vitest';
import { CITY_STAGES } from '../../domain';
import { HQ_HEIGHT, HQ_WIDTH, HqScene, hqObstacles, type HqRect } from './hq-scene';
import type { Point, Waypoint } from './street-scene';
import { CYBERPUNK_THEME, PASTEL_NIGHT_THEME } from './themes';

const SLOTS_PER_STATION = 12;

function sceneIn(bounds = { left: 0, right: HQ_WIDTH, top: 0, bottom: HQ_HEIGHT }): HqScene {
  const scene = new HqScene(PASTEL_NIGHT_THEME);
  scene.resize(bounds);
  return scene;
}

const isInside = (point: Point, rect: HqRect): boolean =>
  point.x >= rect.left && point.x < rect.right && point.y >= rect.top && point.y < rect.bottom;

const isOnFurniture = (point: Point): boolean => hqObstacles().some((rect) => isInside(point, rect));

/** Every pixel a walker's feet cross going from `from` along `path`, which only ever runs straight across or down. */
function pixelsAlong(from: Point, path: readonly Waypoint[]): Point[] {
  const pixels: Point[] = [];
  let at = from;
  for (const next of path) {
    expect(next.x === at.x || next.y === at.y, `leg ${JSON.stringify(at)} → ${JSON.stringify(next)}`).toBe(true);
    const steps = Math.max(Math.abs(next.x - at.x), Math.abs(next.y - at.y));
    for (let step = 0; step <= steps; step++) {
      pixels.push({
        x: Math.round(at.x + ((next.x - at.x) * step) / Math.max(steps, 1)),
        y: Math.round(at.y + ((next.y - at.y) * step) / Math.max(steps, 1)),
      });
    }
    at = next;
  }
  return pixels;
}

describe('HqScene', () => {
  const scene = sceneIn();

  it('gives each station twelve distinct places for sessions, inside the room and off the furniture', () => {
    const all = new Set<string>();
    for (const stage of CITY_STAGES) {
      for (let index = 0; index < SLOTS_PER_STATION; index++) {
        const point = scene.slot(stage, index, 'session');
        expect(point.x).toBeGreaterThan(8);
        expect(point.x).toBeLessThan(HQ_WIDTH - 8);
        expect(point.y).toBeGreaterThan(40);
        expect(point.y).toBeLessThan(HQ_HEIGHT - 8);
        expect(isOnFurniture(point), `${stage} #${index} at ${JSON.stringify(point)}`).toBe(false);
        all.add(`${point.x},${point.y}`);
      }
    }
    expect(all.size).toBe(CITY_STAGES.length * SLOTS_PER_STATION);
  });

  it('walks sessions between any two places, and in and out by the doors, without crossing furniture', () => {
    const places = CITY_STAGES.flatMap((stage) => [0, 5, 11].map((index) => scene.slot(stage, index, 'session')));
    const entry = scene.entry('session');
    for (const to of places) {
      for (const pixel of pixelsAlong(entry, scene.route(entry, to, 'session'))) {
        expect(isOnFurniture(pixel), `in to ${JSON.stringify(to)} at ${JSON.stringify(pixel)}`).toBe(false);
      }
      for (const from of places) {
        for (const pixel of pixelsAlong(from, scene.route(from, to, 'session'))) {
          expect(isOnFurniture(pixel), `${JSON.stringify(from)} → ${JSON.stringify(to)}`).toBe(false);
        }
      }
      for (const pixel of pixelsAlong(to, scene.exit(to, 'session'))) {
        expect(isOnFurniture(pixel), `out from ${JSON.stringify(to)} at ${JSON.stringify(pixel)}`).toBe(false);
      }
    }
  });

  it('brings sessions in at the left door and out at the right one, on the aisle, wherever the walls are', () => {
    const wide = sceneIn({ left: -200, right: 680, top: -40, bottom: 310 });
    const entry = wide.entry('session');
    const exit = wide.exit(wide.slot('plan', 0, 'session'), 'session');
    expect(entry.x).toBeLessThan(-200);
    expect(exit.at(-1)?.x).toBeGreaterThan(680);
    expect(exit.at(-1)?.y).toBe(entry.y);
  });

  it('flies drones straight to their station and up and away', () => {
    const to = scene.slot('delegate', 3, 'subagent');
    expect(scene.route(scene.entry('subagent'), to, 'subagent')).toEqual([to]);
    expect(scene.exit(to, 'subagent').at(-1)?.y).toBeLessThan(0);
  });

  it('paints in either theme without a canvas to show it', () => {
    for (const theme of [PASTEL_NIGHT_THEME, CYBERPUNK_THEME]) {
      const painted = new HqScene(theme);
      painted.resize({ left: -100, right: 580, top: -20, bottom: 290 });
      const calls: string[] = [];
      const context = new Proxy(
        {},
        {
          get: (_target, property) =>
            property === 'getTransform' ? () => ({ e: 0, f: 0 }) : () => calls.push(String(property)),
          set: () => true,
        },
      ) as unknown as CanvasRenderingContext2D;
      painted.paintStatic(context);
      painted.paintBehind(context, 12.5);
      painted.paintInFront();
      expect(calls.length).toBeGreaterThan(100);
    }
  });
});
