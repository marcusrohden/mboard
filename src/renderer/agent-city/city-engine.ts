import type { CityTheme } from './city-theme';
import { CityWalkers, isWalking, type CityAgent, type Walker } from './city-walkers';
import { drawText, drawableText, textWidth } from './pixel-font';
import { SpriteBook, type CanvasFactory, type Pose } from './pixel-sprites';
import { CITY_HEIGHT, CITY_WIDTH, StreetScene, type Point } from './street-scene';

/** Frames a second while the city shows. Pixel art reads well at a low rate. */
export const CITY_FPS = 12;
/** Frames a second with reduced motion, when nothing moves but agents changing place. */
export const CITY_REDUCED_FPS = 2;

/** What the engine needs from the page, so tests can drive it without a real clock or document. */
export interface CityEngineOptions {
  theme: CityTheme;
  createCanvas?: CanvasFactory;
  now?: () => number;
  isDocumentHidden?: () => boolean;
  /** Told where the selected agent stands whenever that changes, in the city's own pixels. */
  onSelectedMoved?: (point: Point | undefined) => void;
}

interface NameTag {
  canvas: HTMLCanvasElement;
  signature: string;
}

const defaultCanvasFactory: CanvasFactory = (width, height) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
};

/**
 * Draws the agents city on one canvas of 480×270 pixels (ADR 0024). The street that never moves is painted once
 * into a layer of its own; each frame copies it and draws the few moving things on top. Frames come from a
 * `setTimeout` at 12 a second, 2 with reduced motion, never from every display refresh. Nothing runs until
 * `start`, and it stops on `stop`, while the document is hidden, on `dispose`, and for good if a frame throws.
 * With reduced motion the scenery holds still and agents jump to their place. Where the canvas can't be drawn on,
 * as in tests, it keeps track of agents and draws nothing.
 */
export class CityEngine {
  readonly #context: CanvasRenderingContext2D | null;
  readonly #scene: StreetScene;
  readonly #walkers: CityWalkers;
  readonly #sprites: SpriteBook;
  readonly #tags = new Map<string, NameTag>();
  readonly #layer: HTMLCanvasElement | null;
  readonly #now: () => number;
  readonly #isDocumentHidden: () => boolean;
  readonly #factory: CanvasFactory;
  readonly #onSelectedMoved: (point: Point | undefined) => void;
  #isReducedMotion = false;
  #isWanted = false;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #lastFrameAt = 0;
  #seconds = 0;
  #selectedKey: string | null = null;
  #selectedAnchor: Point | undefined;

  constructor(canvas: HTMLCanvasElement, options: CityEngineOptions) {
    this.#factory = options.createCanvas ?? defaultCanvasFactory;
    this.#now = options.now ?? (() => performance.now());
    this.#isDocumentHidden = options.isDocumentHidden ?? (() => document.hidden);
    this.#onSelectedMoved = options.onSelectedMoved ?? (() => undefined);
    this.#scene = new StreetScene(options.theme);
    this.#walkers = new CityWalkers(this.#scene);
    this.#sprites = new SpriteBook(this.#factory, options.theme);
    canvas.width = CITY_WIDTH;
    canvas.height = CITY_HEIGHT;
    this.#context = canvas.getContext('2d', { alpha: false });
    this.#layer = this.#context === null ? null : this.#factory(CITY_WIDTH, CITY_HEIGHT);
    this.#scene.setRain(true);
    this.#paintLayer();
  }

  /** Takes in the agents there are now. Cheap: call it with every snapshot. */
  setAgents(agents: readonly CityAgent[]): void {
    this.#walkers.sync(agents);
  }

  /** Walks or jumps agents to their place, and sets the frame rate to match. */
  setReducedMotion(isReduced: boolean): void {
    this.#isReducedMotion = isReduced;
    this.#walkers.setInstant(isReduced);
    this.#scene.setRain(!isReduced);
  }

  /** Outlines the agent with this key, or none, at once, and reports where it stands. */
  select(key: string | null): void {
    this.#selectedKey = key;
    this.#selectedAnchor = undefined;
    this.#reportSelectedAnchor();
    if (this.#timer !== null) this.frame(0);
  }

  /** Runs frames until `stop`, pausing while the document is hidden. */
  start(): void {
    this.#isWanted = true;
    this.#resume();
  }

  stop(): void {
    this.#isWanted = false;
    this.#pause();
  }

  /** Pauses or resumes with the document's visibility. */
  followVisibility(): void {
    if (this.#isDocumentHidden()) this.#pause();
    else this.#resume();
  }

  dispose(): void {
    this.stop();
    this.#tags.clear();
  }

  /** The agent drawn at `point`, in the city's own pixels. */
  agentAt(point: Point): string | undefined {
    return this.#walkers.hitTest(point)?.key;
  }

  /** Where the agent with this key stands, in the city's own pixels. */
  anchorOf(key: string): Point | undefined {
    return this.#walkers.anchorOf(key);
  }

  /** How much is kept, for checking that memory stays flat. */
  stats(): { walkers: number; tags: number; spriteHues: number; isRunning: boolean } {
    return {
      walkers: this.#walkers.size,
      tags: this.#tags.size,
      spriteHues: this.#sprites.size,
      isRunning: this.#timer !== null,
    };
  }

  /** Moves time on by `step` seconds and draws one frame. `start` calls it on a timer; tests call it directly. */
  frame(step: number): void {
    const sceneryStep = this.#isReducedMotion ? 0 : step;
    this.#seconds += sceneryStep;
    for (const key of this.#walkers.advance(this.#now(), step)) this.#tags.delete(key);
    this.#reportSelectedAnchor();
    const context = this.#context;
    if (context === null || this.#layer === null) return;
    context.drawImage(this.#layer, 0, 0);
    this.#scene.paintBehind(context, this.#seconds, sceneryStep);
    for (const walker of this.#walkers.inDrawingOrder()) this.#drawWalker(context, walker);
    this.#scene.paintInFront(context, sceneryStep);
  }

  #reportSelectedAnchor(): void {
    const anchor = this.#selectedKey === null ? undefined : this.#walkers.anchorOf(this.#selectedKey);
    const previous = this.#selectedAnchor;
    const isUnchanged =
      anchor === previous ||
      (anchor !== undefined && previous !== undefined && anchor.x === previous.x && anchor.y === previous.y);
    if (isUnchanged) return;
    this.#selectedAnchor = anchor;
    this.#onSelectedMoved(anchor);
  }

  #resume(): void {
    if (!this.#isWanted || this.#timer !== null || this.#context === null || this.#isDocumentHidden()) return;
    this.#lastFrameAt = this.#now();
    this.#schedule();
  }

  #pause(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }

  #schedule(): void {
    const interval = 1000 / (this.#isReducedMotion ? CITY_REDUCED_FPS : CITY_FPS);
    this.#timer = setTimeout(() => {
      const now = this.#now();
      const step = Math.min(0.5, (now - this.#lastFrameAt) / 1000);
      this.#lastFrameAt = now;
      try {
        this.frame(step);
      } catch (error) {
        console.error('mboard stopped drawing the agents city after an error:', error);
        this.stop();
        return;
      }
      this.#schedule();
    }, interval);
  }

  #paintLayer(): void {
    const context = this.#layer?.getContext('2d');
    if (context === null || context === undefined) return;
    this.#scene.paintStatic(context);
  }

  #poseOf(walker: Walker): Pose {
    const beat = Math.floor(this.#seconds * 4 + walker.phase) % 2 === 0;
    if (walker.kind === 'subagent') return Math.floor(this.#seconds * 8 + walker.phase) % 2 ? 'drone1' : 'drone2';
    if (isWalking(walker)) return Math.floor(this.#seconds * 8 + walker.phase) % 2 ? 'walk' : 'stand';
    switch (walker.district) {
      case 'execute':
      case 'delegate':
        return beat ? 'type1' : 'type2';
      case 'research':
        return 'read';
      case 'idle':
        return Math.floor(this.#seconds * 0.7 + walker.phase) % 3 === 0 ? 'sip1' : 'sip2';
      case 'waiting':
        return beat ? 'wait1' : 'wait2';
      default:
        return 'stand';
    }
  }

  #drawWalker(context: CanvasRenderingContext2D, walker: Walker): void {
    const frames = this.#sprites.frame(walker.hue, this.#poseOf(walker));
    if (frames === undefined) return;
    const sprite = walker.facing < 0 ? frames.left : frames.right;
    const isWalkingNow = isWalking(walker);
    const bob =
      walker.kind === 'subagent'
        ? Math.round(Math.sin(this.#seconds * 5 + walker.phase))
        : isWalkingNow && Math.floor(this.#seconds * 8 + walker.phase) % 2 === 0
          ? -1
          : 0;
    const x = Math.round(walker.x - sprite.width / 2);
    const y = Math.round(walker.y - sprite.height + bob);
    context.drawImage(sprite, x, y);
    if (walker.key === this.#selectedKey) {
      context.strokeStyle = '#ffffff';
      context.strokeRect(x - 1.5, y - 1.5, sprite.width + 3, sprite.height + 3);
    }
    if (walker.kind === 'session' && !isWalkingNow && walker.district !== null && !walker.isLeaving) {
      this.#drawLabel(context, walker, y);
    }
  }

  #drawLabel(context: CanvasRenderingContext2D, walker: Walker, spriteTop: number): void {
    const tag = this.#tagOf(walker)?.canvas;
    const icon = walker.district === null ? undefined : this.#sprites.icon(walker.district);
    if (tag === undefined || icon === undefined) return;
    const left = Math.round(walker.x - (tag.width + icon.width + 1) / 2);
    const top = spriteTop - 10 - (walker.slot % 2) * 10;
    context.drawImage(tag, left, top);
    const isBlinkedOff = walker.district === 'waiting' && Math.floor(this.#seconds * 3) % 2 === 1;
    if (!isBlinkedOff) context.drawImage(icon, left + tag.width + 1, top);
  }

  #tagOf(walker: Walker): NameTag | undefined {
    const cached = this.#tags.get(walker.key);
    if (cached !== undefined && cached.signature === walker.name + walker.hue) return cached;
    const label = drawableText(walker.name).slice(0, 12);
    const canvas = this.#factory(Math.max(textWidth(label), 1) + 4, 9);
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return undefined;
    context.fillStyle = 'rgba(5, 2, 10, 0.75)';
    context.fillRect(0, 0, canvas.width, canvas.height);
    drawText(context, label, 2, 2, walker.hue);
    const tag = { canvas, signature: walker.name + walker.hue };
    this.#tags.set(walker.key, tag);
    return tag;
  }
}
