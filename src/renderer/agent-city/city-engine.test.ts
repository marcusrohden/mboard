import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CITY_FPS, CITY_REDUCED_FPS, CityEngine } from './city-engine';
import type { CityAgent } from './city-walkers';
import { CYBERPUNK_THEME } from './themes/cyberpunk';

/** A 2D context that accepts every call and draws nothing, so the engine's drawing runs without a real canvas. */
function fakeContext(): CanvasRenderingContext2D {
  const target = {
    createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
  };
  return new Proxy(target, {
    get: (object, property) => (property in object ? object[property as keyof typeof object] : () => undefined),
    set: () => true,
  }) as unknown as CanvasRenderingContext2D;
}

function fakeCanvas(drawable = true): HTMLCanvasElement {
  return {
    width: 0,
    height: 0,
    dataset: {},
    getContext: () => (drawable ? fakeContext() : null),
  } as unknown as HTMLCanvasElement;
}

const session = (key: string): CityAgent => ({
  key,
  kind: 'session',
  sessionKey: key,
  name: key,
  hue: '#00f0ff',
  observed: 'plan',
});

let clock = 0;
let hidden = false;
const options = () => ({
  theme: CYBERPUNK_THEME,
  createCanvas: () => fakeCanvas(),
  now: () => clock,
  isDocumentHidden: () => hidden,
});

beforeEach(() => {
  vi.useFakeTimers();
  clock = 0;
  hidden = false;
});
afterEach(() => vi.useRealTimers());

describe('CityEngine', () => {
  it('draws 12 frames a second once started, and none after stop', () => {
    const engine = new CityEngine(fakeCanvas(), options());
    const frame = vi.spyOn(engine, 'frame');
    engine.start();
    vi.advanceTimersByTime(1000);
    expect(frame).toHaveBeenCalledTimes(CITY_FPS);

    engine.stop();
    vi.advanceTimersByTime(1000);
    expect(frame).toHaveBeenCalledTimes(CITY_FPS);
    expect(engine.stats().isRunning).toBe(false);
  });

  it('draws 2 frames a second with reduced motion', () => {
    const engine = new CityEngine(fakeCanvas(), options());
    engine.setReducedMotion(true);
    const frame = vi.spyOn(engine, 'frame');
    engine.start();
    vi.advanceTimersByTime(1000);
    expect(frame).toHaveBeenCalledTimes(CITY_REDUCED_FPS);
  });

  it('pauses while the document is hidden and resumes when it shows', () => {
    const engine = new CityEngine(fakeCanvas(), options());
    engine.start();
    hidden = true;
    engine.followVisibility();
    expect(engine.stats().isRunning).toBe(false);
    hidden = false;
    engine.followVisibility();
    expect(engine.stats().isRunning).toBe(true);
    engine.dispose();
    expect(engine.stats().isRunning).toBe(false);
  });

  it('keeps nothing for an agent once it has left the street', () => {
    const engine = new CityEngine(fakeCanvas(), options());
    engine.setReducedMotion(true);
    engine.setAgents([session('a'), session('b')]);
    engine.frame(0.5);
    engine.frame(0.5);
    expect(engine.stats()).toMatchObject({ walkers: 2, tags: 2 });

    engine.setAgents([session('b')]);
    engine.frame(0.5);
    expect(engine.stats()).toMatchObject({ walkers: 1, tags: 1 });
  });

  it('tracks agents without running where the canvas cannot be drawn on', () => {
    const engine = new CityEngine(fakeCanvas(false), options());
    engine.setAgents([session('a')]);
    engine.start();
    expect(engine.stats().isRunning).toBe(false);
    engine.frame(0.1);
    expect(engine.stats().walkers).toBe(1);
  });
});
