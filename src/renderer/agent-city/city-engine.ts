import type { DockerContainer } from '../../domain';
import type { CityTheme } from './city-theme';
import { paintDockerOverlay } from './docker-overlay';
import { CityWalkers, isSwimming, isWalking, type CityAgent, type Walker } from './city-walkers';
import { CONTEXT_GAUGE_HEIGHT, ContextGauges } from './context-gauge';
import { drawText, drawableText, textWidth } from './pixel-font';
import { SpriteBook, type CanvasFactory, type Pose } from './pixel-sprites';
import type { CityScene, CitySceneFactory, Point } from './city-scene';
import { createStreetScene } from './street-scene';

/** The canvas size and where the scene sits in it: centred across, and on its bottom edge or in its middle. */
interface Placement {
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
  pixelScale: number;
}

/** Frames a second while the city shows. Pixel art reads well at a low rate. */
export const CITY_FPS = 12;
/** Frames a second with reduced motion, when nothing moves but agents changing place. */
export const CITY_REDUCED_FPS = 2;

/** What the engine needs from the page, so tests can drive it without a real clock or document. */
export interface CityEngineOptions {
  theme: CityTheme;
  /** Makes the scene to draw; the street when not given. */
  createScene?: CitySceneFactory;
  createCanvas?: CanvasFactory;
  now?: () => number;
  isDocumentHidden?: () => boolean;
}

interface NameTag {
  canvas: HTMLCanvasElement;
  signature: string;
}

/**
 * The city's size, at least the scene's, with the scene centred across it and, as its anchor says, on its bottom
 * edge or in its middle.
 */
function placementFor(scene: CityScene, width: number, height: number, pixelScale: number): Placement {
  const fittedWidth = Math.max(scene.width, Math.floor(width));
  const fittedHeight = Math.max(scene.height, Math.floor(height));
  const spareHeight = fittedHeight - scene.height;
  return {
    width: fittedWidth,
    height: fittedHeight,
    offsetX: Math.floor((fittedWidth - scene.width) / 2),
    offsetY: scene.anchor === 'bottom' ? spareHeight : Math.floor(spareHeight / 2),
    pixelScale: Math.max(1, Math.round(pixelScale)),
  };
}

/** `canvas` at `width`×`height`, or `null` when there is none. */
function resized(canvas: HTMLCanvasElement | null, width: number, height: number): HTMLCanvasElement | null {
  if (canvas === null) return null;
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

const TAG_HEIGHT = 9;
/** How far a swimmer paddles either side of its place in the pool, in pixels. */
const SWIM_REACH = 2;
/** How fast a swimmer paddles there and back, in turns a second. */
const SWIM_PACE = 0.1;
const PLACES_PER_LINE = 4;
const TAG_MAX_CHARACTERS = 14;
const ID_SUFFIX = / #\w+$/;

/** An agent's name as its tag shows it: shortened to fit, keeping the `#id` that tells two in one folder apart. */
function tagLabel(name: string): string {
  const drawable = drawableText(name);
  if (drawable.length <= TAG_MAX_CHARACTERS) return drawable;
  const suffix = ID_SUFFIX.exec(drawable)?.[0] ?? '';
  return drawable.slice(0, TAG_MAX_CHARACTERS - suffix.length) + suffix;
}

const defaultCanvasFactory: CanvasFactory = (width, height) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
};

/**
 * Draws the agents city on one canvas, its scene's size or bigger to fill the view (ADR 0024, ADR 0028). The scene
 * sits centred across it, on its bottom edge or in its middle as it asks, and reaches out to the edges. What never moves is painted once, and on
 * each `resize`, into a layer of its own; each frame copies it and draws the few moving things on top. Frames come from a
 * `setTimeout` at 12 a second, 2 with reduced motion, never from every display refresh. Nothing runs until
 * `start`, and it stops on `stop`, while the document is hidden, on `dispose`, and for good if a frame throws.
 * With reduced motion the scenery holds still and agents jump to their place. Where the canvas can't be drawn on,
 * as in tests, it keeps track of agents and draws nothing.
 */
export class CityEngine {
  readonly #output: CanvasRenderingContext2D | null;
  #context: CanvasRenderingContext2D | null;
  #pixels: HTMLCanvasElement | null = null;
  readonly #scene: CityScene;
  readonly #walkers: CityWalkers;
  readonly #sprites: SpriteBook;
  readonly #gauges: ContextGauges;
  readonly #tags = new Map<string, NameTag>();
  readonly #theme: CityTheme;
  #containers: readonly DockerContainer[] = [];
  readonly #canvas: HTMLCanvasElement;
  #layer: HTMLCanvasElement | null = null;
  #placement: Placement;
  readonly #now: () => number;
  readonly #isDocumentHidden: () => boolean;
  readonly #factory: CanvasFactory;
  #isReducedMotion = false;
  #isWanted = false;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #lastFrameAt = 0;
  #seconds = 0;
  /** The clock a walking agent's steps keep time with, which runs at the walking speed. */
  #strideSeconds = 0;
  #walkingSpeed = 1;
  #selectedKey: string | null = null;

  constructor(canvas: HTMLCanvasElement, options: CityEngineOptions) {
    this.#factory = options.createCanvas ?? defaultCanvasFactory;
    this.#now = options.now ?? (() => performance.now());
    this.#isDocumentHidden = options.isDocumentHidden ?? (() => document.hidden);
    this.#theme = options.theme;
    this.#scene = (options.createScene ?? createStreetScene)(options.theme);
    this.#placement = { width: this.#scene.width, height: this.#scene.height, offsetX: 0, offsetY: 0, pixelScale: 1 };
    this.#walkers = new CityWalkers(this.#scene);
    this.#sprites = new SpriteBook(this.#factory, options.theme);
    this.#gauges = new ContextGauges(this.#factory, options.theme);
    this.#canvas = canvas;
    this.#output = canvas.getContext('2d', { alpha: false });
    this.#context = this.#output;
    this.resize(this.#scene.width, this.#scene.height);
  }

  /**
   * Sizes the city to `width`×`height` of its own pixels, at least the scene's size, and repaints the scenery.
   * With a `pixelScale` above 1, each frame is drawn at that size and then copied up, pixel for pixel, onto a
   * canvas that many times bigger, so CSS only ever shrinks a sharp image.
   */
  resize(width: number, height: number, pixelScale = 1): void {
    const placement = placementFor(this.#scene, width, height, pixelScale);
    const isSame =
      placement.width === this.#placement.width &&
      placement.height === this.#placement.height &&
      placement.pixelScale === this.#placement.pixelScale;
    if (this.#layer !== null && isSame) return;
    this.#placement = placement;
    this.#allocateCanvases();
    this.#scene.resize({
      left: -placement.offsetX,
      right: placement.width - placement.offsetX,
      top: -placement.offsetY,
      bottom: placement.height - placement.offsetY,
    });
    this.#walkers.rerouteLeavers();
    this.#paintLayer();
    if (this.#timer !== null) this.frame(0);
  }

  /**
   * Sizes the visible canvas, the offscreen one frames are drawn on before copying up, and the static layer,
   * reusing each once made. Without an offscreen canvas, frames are drawn straight on the visible one at 1×.
   */
  #allocateCanvases(): void {
    const { width, height } = this.#placement;
    const needsPixels = this.#output !== null && this.#placement.pixelScale > 1;
    this.#pixels = needsPixels ? resized(this.#pixels ?? this.#factory(width, height), width, height) : null;
    if (this.#pixels === null) this.#placement = { ...this.#placement, pixelScale: 1 };
    this.#canvas.width = width * this.#placement.pixelScale;
    this.#canvas.height = height * this.#placement.pixelScale;
    this.#context = this.#pixels === null ? this.#output : (this.#pixels.getContext('2d') ?? this.#output);
    this.#layer = this.#context === null ? null : resized(this.#layer ?? this.#factory(width, height), width, height);
  }

  /** The canvas's size in its own pixels. */
  get size(): { width: number; height: number } {
    return { width: this.#placement.width, height: this.#placement.height };
  }

  /** Takes in the agents there are now. Cheap: call it with every snapshot. */
  setAgents(agents: readonly CityAgent[]): void {
    this.#walkers.sync(agents);
  }

  /** Takes in the Docker containers running now, which the overlay in the top right corner shows. */
  setContainers(containers: readonly DockerContainer[]): void {
    this.#containers = containers;
  }

  /** Walks or jumps agents to their place, and sets the frame rate to match. */
  setReducedMotion(isReduced: boolean): void {
    this.#isReducedMotion = isReduced;
    this.#walkers.setInstant(isReduced);
    this.#scene.setMotion(!isReduced);
  }

  /** Makes agents walk and fly `coefficient` times as fast as they do at 1, stepping in time with it. */
  setWalkingSpeed(coefficient: number): void {
    this.#walkingSpeed = coefficient;
    this.#walkers.setSpeed(coefficient);
  }

  /** Outlines the agent with this key, or none, at once. */
  select(key: string | null): void {
    this.#selectedKey = key;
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

  /** The agent drawn at `point`, in the canvas's own pixels. */
  agentAt(point: Point): string | undefined {
    const { offsetX, offsetY } = this.#placement;
    return this.#walkers.hitTest({ x: point.x - offsetX, y: point.y - offsetY })?.key;
  }

  /** Where the agent with this key stands, in the canvas's own pixels. */
  anchorOf(key: string): Point | undefined {
    const anchor = this.#walkers.anchorOf(key);
    if (anchor === undefined) return undefined;
    return { x: anchor.x + this.#placement.offsetX, y: anchor.y + this.#placement.offsetY };
  }

  /** How much is kept, for checking that memory stays flat. */
  stats(): { walkers: number; tags: number; gauges: number; spriteHues: number; isRunning: boolean } {
    return {
      walkers: this.#walkers.size,
      tags: this.#tags.size,
      gauges: this.#gauges.size,
      spriteHues: this.#sprites.size,
      isRunning: this.#timer !== null,
    };
  }

  /** Moves time on by `step` seconds and draws one frame. `start` calls it on a timer; tests call it directly. */
  frame(step: number): void {
    const sceneryStep = this.#isReducedMotion ? 0 : step;
    this.#seconds += sceneryStep;
    this.#strideSeconds += sceneryStep * this.#walkingSpeed;
    for (const key of this.#walkers.advance(this.#now(), step)) this.#tags.delete(key);
    const context = this.#context;
    if (context === null || this.#layer === null) return;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.drawImage(this.#layer, 0, 0);
    context.translate(this.#placement.offsetX, this.#placement.offsetY);
    this.#scene.paintBehind(context, this.#seconds, sceneryStep);
    for (const walker of this.#walkers.inDrawingOrder()) this.#drawWalker(context, walker);
    this.#scene.paintInFront(context, this.#seconds, sceneryStep);
    context.setTransform(1, 0, 0, 1, 0, 0);
    paintDockerOverlay(context, this.#placement.width, this.#containers, this.#theme);
    this.#copyUp();
  }

  #copyUp(): void {
    const output = this.#output;
    if (this.#pixels === null || output === null) return;
    const { width, height, pixelScale } = this.#placement;
    output.imageSmoothingEnabled = false;
    output.drawImage(this.#pixels, 0, 0, width * pixelScale, height * pixelScale);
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
    context.translate(this.#placement.offsetX, this.#placement.offsetY);
    this.#scene.paintStatic(context);
    context.setTransform(1, 0, 0, 1, 0, 0);
  }

  #poseOf(walker: Walker): Pose {
    const beat = Math.floor(this.#seconds * 4 + walker.phase) % 2 === 0;
    if (walker.kind === 'subagent') return Math.floor(this.#seconds * 8 + walker.phase) % 2 ? 'drone1' : 'drone2';
    if (isWalking(walker)) return Math.floor(this.#strideSeconds * 8 + walker.phase) % 2 ? 'walk' : 'stand';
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
      case 'inactive':
        return Math.floor(this.#seconds * 2 + walker.phase) % 2 === 0 ? 'swim1' : 'swim2';
      default:
        return 'stand';
    }
  }

  /**
   * How a session in the pool paddles: back and forth either side of its place, facing the way it swims, or still on
   * its place with reduced motion. `null` for any agent not swimming there now.
   */
  #strokeOf(walker: Walker): { drift: number; facing: 1 | -1 } | null {
    if (!isSwimming(walker)) return null;
    if (this.#isReducedMotion) return { drift: 0, facing: walker.facing };
    const turn = 2 * Math.PI * (this.#seconds * SWIM_PACE + walker.phase / 10);
    return { drift: Math.round(Math.sin(turn) * SWIM_REACH), facing: Math.cos(turn) < 0 ? -1 : 1 };
  }

  /**
   * Splashes at a swimmer's sides on the waterline, which flick out and back with its strokes, never past its own
   * sprite, so they stay in the water wherever it does.
   */
  #drawSplashes(context: CanvasRenderingContext2D, walker: Walker, left: number, width: number): void {
    const spread = Math.floor(this.#seconds * 2 + walker.phase) % 2;
    const waterline = Math.round(walker.y) - 1;
    context.fillStyle = 'rgba(255, 255, 255, 0.7)';
    context.fillRect(left + 1 - spread, waterline, 2, 1);
    context.fillRect(left + width - 3 + spread, waterline, 2, 1);
  }

  #drawWalker(context: CanvasRenderingContext2D, walker: Walker): void {
    const frames = this.#sprites.frame(walker.hue, this.#poseOf(walker));
    if (frames === undefined) return;
    const stroke = this.#strokeOf(walker);
    const facing = stroke?.facing ?? walker.facing;
    const sprite = facing < 0 ? frames.left : frames.right;
    const isWalkingNow = isWalking(walker);
    const bob =
      walker.kind === 'subagent'
        ? Math.round(Math.sin(this.#seconds * 5 + walker.phase))
        : isWalkingNow && Math.floor(this.#strideSeconds * 8 + walker.phase) % 2 === 0
          ? -1
          : 0;
    const x = Math.round(walker.x + (stroke?.drift ?? 0) - sprite.width / 2);
    const y = Math.round(walker.y - sprite.height + bob);
    context.drawImage(sprite, x, y);
    if (stroke !== null) this.#drawSplashes(context, walker, x, sprite.width);
    if (walker.key === this.#selectedKey) {
      context.strokeStyle = '#ffffff';
      context.strokeRect(x - 1.5, y - 1.5, sprite.width + 3, sprite.height + 3);
    }
    const gaugeTop = this.#drawContextGauge(context, walker, y);
    if (this.#showsTag(walker)) this.#drawLabel(context, walker, gaugeTop);
  }

  /**
   * Draws the agent's context gauge over its head, and returns the top of what it drew, or of the row its name tag
   * goes over when it has no gauge. Each session's place in a district has a row of its own, a gauge and a name tag
   * high, so their tags never overlap while the scene has room for the rows.
   */
  #drawContextGauge(context: CanvasRenderingContext2D, walker: Walker, spriteTop: number): number {
    if (walker.isLeaving) return spriteTop;
    const { row, rowHeight } = this.#gaugeRow(walker);
    const rowBottom = spriteTop - row * rowHeight;
    const gauge = walker.context === null ? undefined : this.#gauges.gauge(walker.context);
    if (gauge === undefined) return rowBottom;
    const top = rowBottom - CONTEXT_GAUGE_HEIGHT - 1;
    const left = Math.round(walker.x - gauge.width / 2);
    context.drawImage(gauge, left, top);
    const hourglass = walker.isAwaitingBackground ? this.#gauges.hourglass() : undefined;
    if (hourglass !== undefined && Math.floor(this.#seconds) % 2 === 0) {
      context.drawImage(hourglass, left + gauge.width + 1, top);
    }
    return top;
  }

  /**
   * Which row over the agent its gauge and tag take, and how tall a row is. A session's place has a row of its own,
   * as many as the scene has room for over an agent's head before they wrap, and then shares one; a row holds its
   * gauge and its name tag. Drones, which have no tag, take rows a gauge high: next to each other they alternate
   * between two, and those in the line behind take rows of their own.
   */
  #gaugeRow(walker: Walker): { row: number; rowHeight: number } {
    const slot = Math.max(0, walker.slot);
    if (walker.kind === 'subagent') {
      const rowHeight = CONTEXT_GAUGE_HEIGHT + 1;
      const fitting = Math.floor(this.#scene.labelSpace / rowHeight);
      const rows = Math.max(2, fitting - (fitting % 2));
      return { row: ((slot % 2) + 2 * Math.floor(slot / PLACES_PER_LINE)) % rows, rowHeight };
    }
    const rowHeight = CONTEXT_GAUGE_HEIGHT + 1 + TAG_HEIGHT + 1;
    const rows = Math.max(1, Math.floor(this.#scene.labelSpace / rowHeight));
    return { row: slot % rows, rowHeight };
  }

  /** Whether an agent shows its name tag: every session always does, walking or not, until it leaves. */
  #showsTag(walker: Walker): boolean {
    return walker.kind === 'session' && !walker.isLeaving;
  }

  /** Draws the agent's name tag over `aboveTop`, with its district's icon beside it once it has one. */
  #drawLabel(context: CanvasRenderingContext2D, walker: Walker, aboveTop: number): void {
    const tag = this.#tagOf(walker)?.canvas;
    if (tag === undefined) return;
    const icon = walker.district === null ? undefined : this.#sprites.icon(walker.district);
    const width = tag.width + (icon === undefined ? 0 : icon.width + 1);
    const left = Math.round(walker.x - width / 2);
    const top = aboveTop - TAG_HEIGHT - 1;
    context.drawImage(tag, left, top);
    const isBlinkedOff = walker.district === 'waiting' && Math.floor(this.#seconds * 3) % 2 === 1;
    if (icon !== undefined && !isBlinkedOff) context.drawImage(icon, left + tag.width + 1, top);
  }

  #tagOf(walker: Walker): NameTag | undefined {
    const cached = this.#tags.get(walker.key);
    if (cached !== undefined && cached.signature === walker.name + walker.hue) return cached;
    const label = tagLabel(walker.name);
    const canvas = this.#factory(Math.max(textWidth(label), 1) + 4, TAG_HEIGHT);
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
