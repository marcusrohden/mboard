import type { CityStage } from '../../domain';
import type { CityTheme } from './city-theme';
import { mix } from './colour';

/** A person's poses: standing, walking, and what they do in each district, swimming at the pool. */
export type PersonPose =
  | 'stand'
  | 'walk'
  | 'type1'
  | 'type2'
  | 'read'
  | 'sip1'
  | 'sip2'
  | 'wait1'
  | 'wait2'
  | 'swim1'
  | 'swim2';
/** A subagent's two hover frames. */
export type DronePose = 'drone1' | 'drone2';
export type Pose = PersonPose | DronePose;

/**
 * Palette-indexed pixel maps. `.` is clear; `h` hair, `v` visor, `s` skin, `c` coat, `d` coat shade, `l` legs,
 * `b` boots, `w` cup, `g` datapad glow, `p` rotor. An outline is added around every map when it is drawn.
 */
const HEAD = ['...hhh...', '..hhhhh..', '..hvvvh..', '..hsssh..', '...sss...'];
const TORSO = ['..ccccc..', '.ccdcdcc.', '.cccdccc.'];
const LEGS = ['...ccc...', '...l.l...', '...l.l...', '..bb.bb..'];

const PERSON_MAPS: Readonly<Record<PersonPose, readonly string[]>> = {
  stand: [...HEAD, ...TORSO, '.s.ccc.s.', ...LEGS],
  walk: [...HEAD, ...TORSO, '.s.ccc.s.', '...ccc...', '..l...l..', '.l.....l.', 'bb.....bb'],
  type1: [...HEAD, ...TORSO, 's..ccc..s', ...LEGS],
  type2: [...HEAD, ...TORSO.slice(0, 2), '.cccdcccs', '.s.ccc...', ...LEGS],
  read: [...HEAD, ...TORSO.slice(0, 2), '.cccdccsg', '.s.ccc.sg', ...LEGS],
  sip1: [...HEAD.slice(0, 4), '...sssw..', '..cccccs.', ...TORSO.slice(1), '.s.ccc...', ...LEGS],
  sip2: [...HEAD, ...TORSO, '.s.ccc.sw', ...LEGS],
  wait1: [...HEAD, ...TORSO, '..sssss..', ...LEGS],
  wait2: [...HEAD, ...TORSO, '..sssss..', '...ccc...', '...l.l...', '...l..l..', '..bb..bb.'],
  swim1: ['.s.hhh...', '.shhhhh..', '.shvvvh..', '..hsssh..', '...sss...', '.ccccccs.'],
  swim2: ['...hhh.s.', '..hhhhhs.', '..hvvvhs.', '..hsssh..', '...sss...', '.sccccccs'],
};

const DRONE_MAPS: Readonly<Record<DronePose, readonly string[]>> = {
  drone1: ['..ddd..', '.dvvvd.', 'ddddddd', '.p...p.'],
  drone2: ['..ddd..', '.dvvvd.', 'ddddddd', 'p.....p'],
};

/** The 5×5 sign each district hangs over an agent working there. */
const STAGE_ICON_MAPS: Readonly<Record<CityStage, readonly string[]>> = {
  research: ['01110', '10001', '10001', '01110', '00011'],
  execute: ['10000', '01000', '00100', '01000', '10111'],
  delegate: ['10001', '01110', '11111', '01110', '10001'],
  plan: ['01110', '11111', '11111', '01110', '00100'],
  waiting: ['00100', '00100', '00100', '00000', '00100'],
  idle: ['01010', '00000', '11110', '11101', '01110'],
  inactive: ['00000', '01001', '10110', '00000', '01001'],
};

/** Makes an offscreen canvas, or `null` where canvases can't be drawn on. */
export type CanvasFactory = (width: number, height: number) => HTMLCanvasElement | null;

/** Facing right, and the same frame mirrored to face left. */
export interface FacingFrames {
  right: HTMLCanvasElement;
  left: HTMLCanvasElement;
}

function paintMap(
  factory: CanvasFactory,
  rows: readonly string[],
  colours: Readonly<Record<string, string>>,
  outline: string,
): HTMLCanvasElement | null {
  const width = (rows[0]?.length ?? 0) + 2;
  const canvas = factory(width, rows.length + 2);
  const context = canvas?.getContext('2d');
  if (!canvas || !context) return null;
  const isFilled = (x: number, y: number): boolean => {
    const cell = rows[y]?.[x];
    return cell !== undefined && cell !== '.';
  };
  rows.forEach((row, y) =>
    [...row].forEach((cell, x) => {
      if (cell === '.') return;
      context.fillStyle = colours[cell] ?? outline;
      context.fillRect(x + 1, y + 1, 1, 1);
    }),
  );
  context.fillStyle = outline;
  for (let y = -1; y <= rows.length; y++) {
    for (let x = -1; x < width - 1; x++) {
      if (isFilled(x, y)) continue;
      if (isFilled(x - 1, y) || isFilled(x + 1, y) || isFilled(x, y - 1) || isFilled(x, y + 1)) {
        context.fillRect(x + 1, y + 1, 1, 1);
      }
    }
  }
  return canvas;
}

function mirrored(factory: CanvasFactory, source: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = factory(source.width, source.height);
  const context = canvas?.getContext('2d');
  if (!canvas || !context) return source;
  context.scale(-1, 1);
  context.drawImage(source, -source.width, 0);
  return canvas;
}

/**
 * Pre-drawn frames for every pose in each agent colour, and the district signs. Built on first use and kept: the
 * colours come from the theme's short list, so the cache can't grow past it.
 */
export class SpriteBook {
  readonly #factory: CanvasFactory;
  readonly #theme: CityTheme;
  readonly #byHue = new Map<string, ReadonlyMap<Pose, FacingFrames>>();
  readonly #icons = new Map<CityStage, HTMLCanvasElement>();

  constructor(factory: CanvasFactory, theme: CityTheme) {
    this.#factory = factory;
    this.#theme = theme;
  }

  /** The frame for `pose` in `hue`, or `undefined` where canvases can't be drawn on. */
  frame(hue: string, pose: Pose): FacingFrames | undefined {
    let frames = this.#byHue.get(hue);
    if (frames === undefined) {
      frames = this.#paintHue(hue);
      this.#byHue.set(hue, frames);
    }
    return frames.get(pose);
  }

  /** The district's sign, 9×9 with its border. */
  icon(stage: CityStage): HTMLCanvasElement | undefined {
    if (!this.#icons.has(stage)) {
      const icon = this.#paintIcon(stage);
      if (icon !== null) this.#icons.set(stage, icon);
    }
    return this.#icons.get(stage);
  }

  /** How many colours have frames drawn, for checking that memory stays flat. */
  get size(): number {
    return this.#byHue.size;
  }

  #paintHue(hue: string): ReadonlyMap<Pose, FacingFrames> {
    const { agent, ink } = this.#theme;
    const coat = mix(hue, agent.coatBase, 0.55);
    const colours = {
      h: mix(hue, '#ffffff', 0.1),
      v: mix(hue, '#ffffff', 0.6),
      s: agent.skin,
      c: coat,
      d: mix(coat, '#000000', 0.35),
      l: '#1b1b2a',
      b: '#0c0c14',
      w: '#ffffff',
      g: hue,
      p: hue,
    };
    const frames = new Map<Pose, FacingFrames>();
    for (const [pose, rows] of Object.entries(PERSON_MAPS) as [PersonPose, readonly string[]][]) {
      const right = paintMap(this.#factory, rows, colours, ink);
      if (right !== null) frames.set(pose, { right, left: mirrored(this.#factory, right) });
    }
    for (const [pose, rows] of Object.entries(DRONE_MAPS) as [DronePose, readonly string[]][]) {
      const drone = paintMap(this.#factory, rows, { ...colours, d: coat }, ink);
      if (drone !== null) frames.set(pose, { right: drone, left: drone });
    }
    return frames;
  }

  #paintIcon(stage: CityStage): HTMLCanvasElement | null {
    const neon = this.#theme.districts[stage].neon;
    const canvas = this.#factory(9, 9);
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return null;
    context.fillStyle = this.#theme.ink;
    context.fillRect(0, 0, 9, 9);
    context.strokeStyle = neon;
    context.strokeRect(0.5, 0.5, 8, 8);
    context.fillStyle = mix(neon, '#ffffff', 0.4);
    STAGE_ICON_MAPS[stage].forEach((row, y) =>
      [...row].forEach((bit, x) => {
        if (bit === '1') context.fillRect(2 + x, 2 + y, 1, 1);
      }),
    );
    return canvas;
  }
}
