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
  it('lets each of twelve swimmers in the HQ pool be clicked on the top of its head', () => {
    const engine = new CityEngine(fakeCanvas(), { ...options(), createScene: createHqScene });
    const keys = Array.from({ length: 12 }, (_, index) => `swimmer-${index}`);
    engine.setAgents(keys.map((key) => ({ ...session(key), observed: 'inactive' })));
    engine.frame(0);
    for (let second = 0; second < 6; second++) {
      engine.frame(0.5);
      for (const key of keys) {
        const place = engine.anchorOf(key);
        expect(engine.agentAt({ x: place?.x ?? 0, y: (place?.y ?? 0) - 7 }), key).toBe(key);
      }
    }
  });

  it('paddles a swimmer either side of its place, and holds it on its place with reduced motion', () => {
    const swimmerSize = { width: 11, height: 8 };
    const lefts: number[] = [];
    const recording = {
      ...fakeCanvas(),
      getContext: () =>
        new Proxy(fakeContext(), {
          get: (object, property) =>
            property === 'drawImage'
              ? (image: HTMLCanvasElement, x: number) => {
                  if (image.width === swimmerSize.width && image.height === swimmerSize.height) lefts.push(x);
                }
              : object[property as keyof CanvasRenderingContext2D],
        }),
    } as unknown as HTMLCanvasElement;
    const sized = (width: number, height: number) => ({ ...fakeCanvas(), width, height }) as HTMLCanvasElement;
    const engine = new CityEngine(recording, { ...options(), createCanvas: sized, createScene: createHqScene });
    engine.setAgents([{ ...session('swimmer'), observed: 'inactive' }]);
    engine.frame(0);
    const restingLeft = Math.round((engine.anchorOf('swimmer')?.x ?? 0) - swimmerSize.width / 2);

    lefts.length = 0;
    for (let frame = 0; frame < 120; frame++) engine.frame(0.1);
    expect(Math.min(...lefts)).toBe(restingLeft - 2);
    expect(Math.max(...lefts)).toBe(restingLeft + 2);

    engine.setReducedMotion(true);
    lefts.length = 0;
    for (let frame = 0; frame < 20; frame++) engine.frame(0.5);
    expect(new Set(lefts)).toEqual(new Set([restingLeft]));
  });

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

  it('grows the canvas to fill the space, keeping the street centred on its bottom edge', () => {
    const canvas = fakeCanvas();
    const engine = new CityEngine(canvas, options());
    engine.setReducedMotion(true);
    engine.setAgents([session('a')]);
    engine.frame(0.5);
    const onStreet = engine.anchorOf('a');

    engine.resize(760, 370);
    expect({ width: canvas.width, height: canvas.height }).toEqual({ width: 760, height: 370 });
    expect(engine.size).toEqual({ width: 760, height: 370 });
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
    engine.resize(560, 270, 3);
    expect({ width: canvas.width, height: canvas.height }).toEqual({ width: 560, height: 270 });
  });

  it('never shrinks the canvas below the street', () => {
    const canvas = fakeCanvas();
    const engine = new CityEngine(canvas, options());
    engine.resize(100, 50);
    expect({ width: canvas.width, height: canvas.height }).toEqual({ width: 560, height: 270 });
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

    engine.resize(760, 370);
    const anchor = engine.anchorOf('a');
    expect(anchor).toEqual({ x: (inRoom?.x ?? 0) + 100, y: (inRoom?.y ?? 0) + 50 });
    expect(engine.agentAt({ x: anchor?.x ?? 0, y: (anchor?.y ?? 0) - 8 })).toBe('a');
  });
});
