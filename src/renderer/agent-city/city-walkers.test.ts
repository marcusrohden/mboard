import { describe, expect, it } from 'vitest';
import { CITY_STAGE_DWELL_MS, type CityStage } from '../../domain';
import { CityWalkers, isWalking, type CityAgent } from './city-walkers';
import { StreetScene } from './street-scene';
import { CYBERPUNK_THEME } from './themes/cyberpunk';

const scene = new StreetScene(CYBERPUNK_THEME);

function agent(key: string, observed: CityStage | null, kind: CityAgent['kind'] = 'session'): CityAgent {
  return {
    key,
    kind,
    sessionKey: key.split('/')[0] ?? key,
    name: key,
    hue: '#00f0ff',
    observed,
    context: null,
    isAwaitingBackground: false,
  };
}

function walkUntilStill(walkers: CityWalkers, now = 0): number {
  let time = now;
  for (let tick = 0; tick < 2000; tick++) {
    time += 100;
    walkers.advance(time, 0.1);
    if (walkers.inDrawingOrder().every((walker) => !isWalking(walker))) return time;
  }
  throw new Error('walkers never settled');
}

describe('CityWalkers', () => {
  it('shows the agents already running when the city opens in their place', () => {
    const walkers = new CityWalkers(scene);
    walkers.sync([agent('a', 'waiting')]);
    walkers.advance(0, 0.1);
    expect({ x: walkers.get('a')?.x, y: walkers.get('a')?.y }).toEqual(scene.slot('waiting', 0, 'session'));
  });

  it('walks a new agent in from the left along the pavement to its place', () => {
    const walkers = new CityWalkers(scene);
    walkers.sync([]);
    walkers.sync([agent('a', 'execute')]);
    walkers.advance(0, 0.1);
    const walker = walkers.get('a');
    expect(walker?.x).toBeLessThan(0);
    expect(walker?.path.map((point) => point.y)).toContain(234);

    walkUntilStill(walkers);
    expect({ x: walker?.x, y: walker?.y }).toEqual(scene.slot('execute', 0, 'session'));
  });

  it('walks as many times as far in the same time as its speed says', () => {
    const distanceWalkedAt = (speed: number): number => {
      const walkers = new CityWalkers(scene);
      walkers.setSpeed(speed);
      walkers.sync([]);
      walkers.sync([agent('a', 'execute')]);
      walkers.advance(0, 0);
      const start = walkers.get('a')?.x ?? 0;
      walkers.advance(100, 0.1);
      return (walkers.get('a')?.x ?? 0) - start;
    };
    expect(distanceWalkedAt(1)).toBeGreaterThan(0);
    expect(distanceWalkedAt(2)).toBeCloseTo(distanceWalkedAt(1) * 2);
    expect(distanceWalkedAt(0.5)).toBeCloseTo(distanceWalkedAt(1) / 2);
  });

  it('gives agents in one district places of their own, and frees a place when its agent leaves', () => {
    const walkers = new CityWalkers(scene, { isInstant: true });
    walkers.sync([agent('a', 'idle'), agent('b', 'idle')]);
    walkers.advance(0, 0.1);
    expect(walkers.get('a')?.slot).toBe(0);
    expect(walkers.get('b')?.slot).toBe(1);

    walkers.sync([agent('b', 'idle')]);
    expect(walkers.advance(100, 0.1)).toEqual(['a']);
    walkers.sync([agent('b', 'idle'), agent('c', 'idle')]);
    walkers.advance(200, 0.1);
    expect(walkers.get('c')?.slot).toBe(0);
  });

  it('moves to a new stage only once it has held, but to waiting at once', () => {
    const walkers = new CityWalkers(scene, { isInstant: true });
    walkers.sync([agent('a', 'research')]);
    walkers.advance(0, 0.1);

    walkers.sync([agent('a', 'execute')]);
    walkers.advance(1000, 0.1);
    expect(walkers.get('a')?.district).toBe('research');
    walkers.advance(1000 + CITY_STAGE_DWELL_MS, 0.1);
    expect(walkers.get('a')?.district).toBe('execute');

    walkers.sync([agent('a', 'waiting')]);
    walkers.advance(1000 + CITY_STAGE_DWELL_MS + 100, 0.1);
    expect(walkers.get('a')?.district).toBe('waiting');
  });

  it('turns back a session that is listed again on its way out', () => {
    const walkers = new CityWalkers(scene);
    walkers.sync([agent('a', 'plan')]);
    walkers.advance(0, 0.1);
    walkers.sync([]);
    walkers.advance(100, 0.1);
    walkers.sync([agent('a', 'plan')]);
    walkUntilStill(walkers, 200);
    expect(walkers.get('a')).toMatchObject({ isLeaving: false, district: 'plan' });
  });

  it('brings walkers on their way straight to their place when motion is reduced', () => {
    const walkers = new CityWalkers(scene);
    walkers.sync([]);
    walkers.sync([agent('a', 'idle')]);
    walkers.advance(0, 0.1);
    walkers.setInstant(true);
    expect({ x: walkers.get('a')?.x, y: walkers.get('a')?.y }).toEqual(scene.slot('idle', 0, 'session'));
  });

  it('sends walkers on their way out to the new edge when the city grows', () => {
    const growing = new StreetScene(CYBERPUNK_THEME);
    const walkers = new CityWalkers(growing);
    walkers.sync([agent('a', 'plan'), agent('s/1', 'research', 'subagent')]);
    walkers.advance(0, 0.1);
    walkers.sync([]);
    walkers.advance(100, 0.1);

    growing.resize({ left: -500, right: 980, top: -300, bottom: 270 });
    walkers.rerouteLeavers();
    expect(walkers.get('a')?.path.at(-1)).toEqual({ x: 994, y: 234 });
    expect(walkers.get('s/1')?.path.at(-1)?.y).toBe(-312);
  });

  it('walks a session that is gone off to the right, then forgets it', () => {
    const walkers = new CityWalkers(scene);
    walkers.sync([agent('a', 'plan')]);
    const settledAt = walkUntilStill(walkers);
    walkers.sync([]);
    walkers.advance(settledAt + 100, 0.1);
    expect(walkers.get('a')?.isLeaving).toBe(true);
    expect(walkers.hitTest({ x: walkers.get('a')?.x ?? 0, y: walkers.get('a')?.y ?? 0 })).toBeUndefined();

    walkUntilStill(walkers, settledAt + 100);
    expect(walkers.size).toBe(0);
  });

  it('flies a finished drone up and away, and never brings in one already done', () => {
    const walkers = new CityWalkers(scene, { isInstant: true });
    walkers.sync([agent('s', 'delegate'), agent('s/1', 'research', 'subagent'), agent('s/2', null, 'subagent')]);
    walkers.advance(0, 0.1);
    expect(walkers.get('s/2')).toBeUndefined();

    walkers.sync([agent('s', 'delegate'), agent('s/1', null, 'subagent'), agent('s/2', null, 'subagent')]);
    expect(walkers.advance(100, 0.1)).toEqual(['s/1']);
  });

  it('finds the agent under a point, and anchors to where it stands', () => {
    const walkers = new CityWalkers(scene, { isInstant: true });
    walkers.sync([agent('a', 'idle')]);
    walkers.advance(0, 0.1);
    const place = scene.slot('idle', 0, 'session');
    expect(walkers.hitTest({ x: place.x, y: place.y - 8 })?.key).toBe('a');
    expect(walkers.hitTest({ x: place.x + 40, y: place.y })).toBeUndefined();
    expect(walkers.anchorOf('a')).toEqual(place);
  });
});
