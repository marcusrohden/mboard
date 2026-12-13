import type { StreetLayout } from './city-walkers';
import type { CityTheme } from './city-theme';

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
export interface CityScene extends StreetLayout {
  readonly width: number;
  readonly height: number;
  readonly anchor: SceneAnchor;
  /** Reaches out to `bounds` for the next paint. */
  resize(bounds: SceneBounds): void;
  /** Turns weather and other ambient motion on or off, as reduced motion asks. */
  setMotion(isMoving: boolean): void;
  paintStatic(context: CanvasRenderingContext2D): void;
  paintBehind(context: CanvasRenderingContext2D, seconds: number, step: number): void;
  paintInFront(context: CanvasRenderingContext2D, seconds: number, step: number): void;
}

/** Makes a scene of `kind` in `theme`. */
export type CitySceneFactory = (theme: CityTheme) => CityScene;
