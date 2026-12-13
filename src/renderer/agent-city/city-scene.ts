import type { CityStage } from '../../domain';
import type { CityTheme } from './city-theme';
import type { PoolArea } from './docker-pool';

/** A point in a scene's own pixels. */
export interface Point {
  x: number;
  y: number;
}

/** A point on a walker's way, ridden faster when `express`. */
export interface Waypoint extends Point {
  express?: boolean;
}

/** A session walks; a subagent is a drone and flies. */
export type WalkerKind = 'session' | 'subagent';

/** Where walkers stand and how they get there. */
export interface SceneLayout {
  slot(stage: CityStage, index: number, kind: WalkerKind): Point;
  entry(kind: WalkerKind): Point;
  route(from: Point, to: Point, kind: WalkerKind): Waypoint[];
  exit(from: Point, kind: WalkerKind): Waypoint[];
}

/** The scenes the agents city can show: the neon street, or the top-down HQ room (ADR 0028). */
export type CitySceneKind = 'street' | 'hq';

/**
 * How far the canvas reaches around the scene, in the scene's own pixels: left of 0, right of its width, above 0
 * and below its height.
 */
export interface SceneBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Where a scene sits in a canvas bigger than it: on its bottom edge, as a street does, or in its middle. */
export type SceneAnchor = 'bottom' | 'centre';

/**
 * One scene of the agents city: where agents stand and how they walk there, and how it paints itself. Agents work
 * in the scene's own pixels, `width`×`height`; on a bigger canvas the scene reaches out to `bounds` around it.
 * What never moves is painted once by `paintStatic`; `paintBehind` and `paintInFront` add the few moving pixels
 * each frame, around the agents. Everything that moves follows `seconds`, which stops under reduced motion.
 */
export interface CityScene extends SceneLayout {
  readonly width: number;
  readonly height: number;
  readonly anchor: SceneAnchor;
  /**
   * How many pixels over an agent's head its context gauge and name tag may stack into before they would cover
   * something of the scene's, or `Infinity` where there is open sky.
   */
  readonly labelSpace: number;
  /** Where the Docker pool goes (ADR 0030): a small spot nothing else uses, such as a roof or a corner. */
  readonly poolArea: PoolArea;
  /** Reaches out to `bounds` for the next paint. */
  resize(bounds: SceneBounds): void;
  /** Turns weather and other ambient motion on or off, as reduced motion asks. */
  setMotion(isMoving: boolean): void;
  paintStatic(context: CanvasRenderingContext2D): void;
  paintBehind(context: CanvasRenderingContext2D, seconds: number, step: number): void;
  paintInFront(context: CanvasRenderingContext2D, seconds: number, step: number): void;
}

/** Makes a scene in `theme`. */
export type CitySceneFactory = (theme: CityTheme) => CityScene;
