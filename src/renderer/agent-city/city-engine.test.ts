import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CITY_FPS, CITY_REDUCED_FPS, CityEngine } from './city-engine';
import type { CityAgent } from './city-walkers';
import { createHqScene } from './hq-scene';
import { CYBERPUNK_THEME } from './themes/cyberpunk';

/** A 2D context that accepts every call and draws nothing, so the engine's drawing runs without a real canvas. */
function fakeContext(): CanvasRenderingContext2D {
  const target = {
    createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
    getTransform: () => ({ e: 0, f: 0 }),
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
  context: 0.1,
  isAwaitingBackground: false,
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

  it('stops for good, and says so, when a frame throws', () => {
    const engine = new CityEngine(fakeCanvas(), options());
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(engine, 'frame').mockImplementation(() => {
      throw new Error('boom');
    });
    engine.start();
    vi.advanceTimersByTime(1000);
    expect(engine.frame).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledOnce();
    expect(engine.stats().isRunning).toBe(false);
  });

  it('reports where the selected agent stands, and again when it moves', () => {
    const moved = vi.fn();
    const engine = new CityEngine(fakeCanvas(), { ...options(), onSelectedMoved: moved });
    engine.setReducedMotion(true);
    engine.setAgents([session('a')]);
    engine.frame(0.5);
    engine.select('a');
    expect(moved).toHaveBeenLastCalledWith(engine.anchorOf('a'));

    engine.setAgents([{ ...session('a'), observed: 'waiting' }]);
    engine.frame(0.5);
    expect(moved).toHaveBeenCalledTimes(2);
    expect(moved).toHaveBeenLastCalledWith(engine.anchorOf('a'));
  });

  it('grows the canvas to fill the space, keeping the street centred on its bottom edge', () => {
    const canvas = fakeCanvas();
    const engine = new CityEngine(canvas, options());
    engine.setReducedMotion(true);
    engine.setAgents([session('a')]);
    engine.frame(0.5);
    const onStreet = engine.anchorOf('a');

    engine.resize(680, 370);
    expect({ width: canvas.width, height: canvas.height }).toEqual({ width: 680, height: 370 });
    expect(engine.size).toEqual({ width: 680, height: 370 });
    const anchor = engine.anchorOf('a');
    expect(anchor).toEqual({ x: (onStreet?.x ?? 0) + 100, y: (onStreet?.y ?? 0) + 100 });
    expect(engine.agentAt({ x: anchor?.x ?? 0, y: (anchor?.y ?? 0) - 8 })).toBe('a');
  });

  it('draws at 1× on the visible canvas when no offscreen canvas can be made', () => {
    const canvas = fakeCanvas();
    let made = 0;
    const engine = new CityEngine(canvas, {
      ...options(),
      createCanvas: () => (made++ === 0 ? fakeCanvas() : null),
    });
    engine.resize(480, 270, 3);
    expect({ width: canvas.width, height: canvas.height }).toEqual({ width: 480, height: 270 });
  });

  it('never shrinks the canvas below the street', () => {
    const canvas = fakeCanvas();
    const engine = new CityEngine(canvas, options());
    engine.resize(100, 50);
    expect({ width: canvas.width, height: canvas.height }).toEqual({ width: 480, height: 270 });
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

describe('CityEngine in the HQ', () => {
  const hqOptions = () => ({ ...options(), createScene: createHqScene });

  it('draws the HQ, keeps its agents, and keeps nothing for one that has left', () => {
    const engine = new CityEngine(fakeCanvas(), hqOptions());
    engine.setReducedMotion(true);
    engine.setAgents([session('a'), { ...session('b'), observed: 'delegate' }]);
    engine.frame(0.5);
    expect(engine.stats()).toMatchObject({ walkers: 2, tags: 2 });
    engine.setAgents([session('b')]);
    engine.frame(0.5);
    expect(engine.stats()).toMatchObject({ walkers: 1 });
  });

  it('keeps the room in the middle of a bigger canvas, both ways', () => {
    const canvas = fakeCanvas();
    const engine = new CityEngine(canvas, hqOptions());
    engine.setReducedMotion(true);
    engine.setAgents([session('a')]);
    engine.frame(0.5);
    const inRoom = engine.anchorOf('a');

    engine.resize(680, 370);
    const anchor = engine.anchorOf('a');
    expect(anchor).toEqual({ x: (inRoom?.x ?? 0) + 100, y: (inRoom?.y ?? 0) + 50 });
    expect(engine.agentAt({ x: anchor?.x ?? 0, y: (anchor?.y ?? 0) - 8 })).toBe('a');
  });
});
