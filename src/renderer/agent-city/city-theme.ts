import type { CityStage } from '../../domain';

/** How one district looks: the name on its sign, the short word down its tower, and its neon colour. */
export interface CityDistrictLook {
  /** Up to 15 characters, drawn in the pixel font. */
  name: string;
  /** Up to 4 characters, drawn top to bottom. */
  tower: string;
  /** `#rrggbb`. */
  neon: string;
}

/**
 * Everything the agents city paints that a theme may change: colours, words on signs and weather. A new theme is
 * one more object of this shape (ADR 0024). Colours are `#rrggbb`.
 */
export interface CityTheme {
  id: string;
  /** Sky bands from top to horizon, blended with an ordered dither. */
  sky: readonly string[];
  stars: boolean;
  moon: { body: string; halo: string };
  skyline: { far: string; mid: string };
  building: { body: string; edge: string; windowDark: string; windowsLit: readonly string[]; litShare: number };
  street: { sidewalk: string; road: string; roadLine: string; puddle: string };
  /** Drops falling at once, 0 for none. */
  rain: { drops: number; colour: string };
  traffic: { body: string; head: string; tail: string };
  billboard: { text: string; neon: string };
  /** The dark of a sign's backing, an outline and a shop's interior. */
  ink: string;
  /** The frame around the canvas: its border and glow, and whether scanlines and a vignette sit over it. */
  frame: { border: string; glow: string; scanlines: boolean };
  agent: { hues: readonly string[]; coatBase: string; skin: string };
  /** The context bar over each agent: its track, its fill, and its fill and warning sign once context is high. */
  context: { track: string; fill: string; high: string };
  districts: Readonly<Record<CityStage, CityDistrictLook>>;
  /** The HQ room (ADR 0028): its floor tiles, walls, furniture, the dark around it, and the light screens cast. */
  hq: {
    backdrop: string;
    floor: string;
    floorLine: string;
    wall: string;
    wallTop: string;
    desk: string;
    deskEdge: string;
    metal: string;
    /** How strongly a station's screens light the floor around it, 0 to 1. */
    glow: number;
  };
}
