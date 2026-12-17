import { CITY_STAGES, type CityStage } from '../../domain';
import type { CityScene, Point, SceneBounds, WalkerKind, Waypoint } from './city-scene';
import type { CityTheme } from './city-theme';
import { CITY_STAGE_WORDS } from './city-text';
import { mix, seededRandom } from './colour';
import { drawNeonText, drawText, textWidth } from './pixel-font';

/** The HQ's own size in pixels, the same as the street's, so switching scenes keeps the scale (ADR 0028). */
export const HQ_WIDTH = 560;
export const HQ_HEIGHT = 270;

const WALL = 6;
const TOP_WALL = 8;
const TILE = 16;
const AISLE_Y = 128;
const DOOR_HALF = 10;
const RACK_TOP = 10;
const RACK_HEIGHT = 28;
const RACK_PITCH = 22;
const PILL_HEIGHT = 9;
const SCREEN_RISE = 6;
const LIGHTS_PER_RACK = 5;

/** One light on a server rack: where on its shelf, its colour, and when in the blink it is on. */
interface RackLight {
  dx: number;
  colour: string;
  phase: number;
}

/** The server annex: a room of its own in the HQ's bottom right, entered by a door in its top wall. */
const ANNEX = { left: 326, right: 470, top: 140, bottom: 258, doorX: 347, walkY: 176 } as const;
const HOLO = { x: 404, y: 224, radius: 14 } as const;
const AI_CORE = { left: 222, right: 258, top: 8, bottom: 38 } as const;
const KITCHEN = { left: 352, right: 432, top: 10, bottom: 30 } as const;
const CLOCK = { x: 302, y: 24, radius: 7 } as const;

/** Stretches of the top wall kept free of server racks, for the AI core and the kitchen. */
const RACK_GAPS: readonly (readonly [number, number])[] = [
  [200, 312],
  [344, 440],
];

/**
 * One station: the middle of its desk, the desk's top and bottom, the line its sessions' feet stand on, where its
 * drones hover, and the top of its name pill, kept clear of its agents' name tags.
 */
interface Station {
  centre: number;
  deskTop: number;
  deskBottom: number;
  deskHalfWidth: number;
  standY: number;
  hoverY: number;
  pillY: number;
}

const STATIONS: Readonly<Record<CityStage, Station>> = {
  execute: { centre: 90, deskTop: 58, deskBottom: 76, deskHalfWidth: 50, standY: 90, hoverY: 62, pillY: 102 },
  research: { centre: 240, deskTop: 58, deskBottom: 76, deskHalfWidth: 50, standY: 90, hoverY: 62, pillY: 102 },
  idle: { centre: 390, deskTop: 62, deskBottom: 76, deskHalfWidth: 26, standY: 90, hoverY: 64, pillY: 102 },
  plan: { centre: 90, deskTop: 184, deskBottom: 202, deskHalfWidth: 50, standY: 168, hoverY: 190, pillY: 208 },
  waiting: { centre: 240, deskTop: 184, deskBottom: 202, deskHalfWidth: 50, standY: 168, hoverY: 190, pillY: 208 },
  delegate: { centre: HOLO.x, deskTop: 210, deskBottom: 238, deskHalfWidth: 14, standY: 198, hoverY: 216, pillY: 244 },
  inactive: { centre: 510, deskTop: 50, deskBottom: 80, deskHalfWidth: 30, standY: 92, hoverY: 44, pillY: 102 },
};

/** The pool's water, inside its rim, where sessions not active swim (ADR 0072). */
export const HQ_POOL_WATER: Readonly<HqRect> = {
  left: STATIONS.inactive.centre - STATIONS.inactive.deskHalfWidth + 2,
  top: STATIONS.inactive.deskTop + 2,
  right: STATIONS.inactive.centre + STATIONS.inactive.deskHalfWidth - 2,
  bottom: STATIONS.inactive.deskBottom - 2,
};

/**
 * Where the `index`th session not active swims (ADR 0072): four across the water and three rows deep, each row a
 * little to the right and close behind the next, as standing rows are, so a row's labels cover little of the heads
 * in front of it.
 */
function poolPlace(index: number): Point {
  const column = index % 4;
  const row = Math.floor(index / 4) % 3;
  return { x: HQ_POOL_WATER.left + 8 + column * 10 + row * 4, y: HQ_POOL_WATER.top + 12 + row * 3 };
}

function isInAnnex(point: Point): boolean {
  return point.x > ANNEX.left && point.x < ANNEX.right && point.y > ANNEX.top && point.y < ANNEX.bottom;
}

/** The way from `point` out to the aisle: straight up or down to it, or out of the annex by its door. */
function waysOut(point: Point): Waypoint[] {
  if (!isInAnnex(point)) return [{ x: point.x, y: AISLE_Y }];
  return [
    { x: point.x, y: ANNEX.walkY },
    { x: ANNEX.doorX, y: ANNEX.walkY },
    { x: ANNEX.doorX, y: AISLE_Y },
  ];
}

/** The way from the aisle in to `point`, the reverse of `waysOut`. */
function waysIn(point: Point): Waypoint[] {
  return [...waysOut(point).reverse(), point];
}

/** `points` without any that repeat the one before, so no leg of a walk has nowhere to go. */
function withoutRepeats(points: readonly Waypoint[]): Waypoint[] {
  return points.filter((point, index) => {
    const previous = points[index - 1];
    return previous === undefined || previous.x !== point.x || previous.y !== point.y;
  });
}

/** A rectangle in the HQ's own pixels: left and top inclusive, right and bottom exclusive. */
export interface HqRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * What no one walks through in the 560×270 room: the desks, the lounge table, the holo table, the kitchen, the AI
 * core and its tank, the server wall, and the annex's walls either side of its door. The pool isn't one: its
 * swimmers climb in, and no one else's way crosses it.
 */
export function hqObstacles(): readonly HqRect[] {
  const desks = CITY_STAGES.filter((stage) => stage !== 'inactive').map((stage): HqRect => {
    const station = STATIONS[stage];
    const hasScreens = stage === 'execute' || stage === 'research' || stage === 'waiting';
    return {
      left: station.centre - station.deskHalfWidth,
      top: hasScreens ? station.deskTop - SCREEN_RISE : station.deskTop,
      right: station.centre + station.deskHalfWidth,
      bottom: station.deskBottom + 2,
    };
  });
  return [
    ...desks,
    { left: 0, top: 0, right: HQ_WIDTH, bottom: RACK_TOP + RACK_HEIGHT + 2 },
    { left: AI_CORE.left - 4, top: AI_CORE.top, right: AI_CORE.right + 24, bottom: AI_CORE.bottom },
    { left: KITCHEN.left, top: KITCHEN.top - 2, right: KITCHEN.right, bottom: KITCHEN.bottom + 2 },
    { left: ANNEX.left, top: ANNEX.top, right: ANNEX.doorX - DOOR_HALF, bottom: ANNEX.top + 5 },
    { left: ANNEX.doorX + DOOR_HALF, top: ANNEX.top, right: ANNEX.right, bottom: ANNEX.top + 5 },
    { left: ANNEX.left, top: ANNEX.top, right: ANNEX.left + 4, bottom: ANNEX.bottom },
    { left: ANNEX.right - 4, top: ANNEX.top, right: ANNEX.right, bottom: ANNEX.bottom },
    { left: ANNEX.left, top: ANNEX.bottom - 4, right: ANNEX.right, bottom: ANNEX.bottom },
  ];
}

/** Where a station's name pill is painted, for the width its words take. */
export function hqPill(stage: CityStage, textWidthOf: (text: string) => number = textWidth): HqRect {
  const station = STATIONS[stage];
  const width = textWidthOf(hqPillText(stage)) + 8;
  const left = station.centre - (width >> 1);
  return { left, top: station.pillY, right: left + width, bottom: station.pillY + PILL_HEIGHT };
}

/** The idle station's name: the kitchen corner where agents with nothing to do take a break. */
const IDLE_STATION_NAME = 'Coffee break - idle';

/** The pool's name: where agents idle past the person's limit swim (ADR 0067, ADR 0072). */
const INACTIVE_STATION_NAME = 'Pool - not active';

/** The words on a station's pill: what an agent there is doing, and for the idle and pool stations their names. */
export function hqPillText(stage: CityStage): string {
  if (stage === 'idle') return IDLE_STATION_NAME.toUpperCase();
  if (stage === 'inactive') return INACTIVE_STATION_NAME.toUpperCase();
  return CITY_STAGE_WORDS[stage].toUpperCase();
}

/**
 * The HQ (ADR 0028): a top-down room at night with one station per stage, each named on a pill in its stage's
 * colour, a wall of servers around an AI core, a kitchen corner, and a server annex where drones gather over a
 * holo table. Sessions come in by the left door along the middle aisle and leave by the right one; drones fly in
 * and out over the top, and a pool in the top-right corner where agents not active swim (ADR 0067, ADR 0072). It works in its own
 * pixels, 560×270; on a wider canvas the room grows sideways to `bounds`,
 * its floor, walls and servers reaching the edges with the furniture kept in the middle, and on a taller one it sits
 * in the middle of a dark backdrop.
 */
export class HqScene implements CityScene {
  readonly width = HQ_WIDTH;
  readonly height = HQ_HEIGHT;
  readonly anchor = 'centre';
  /** Room over a bottom-row agent's head before its labels would reach the top row's pills. */
  readonly labelSpace = 36;
  readonly #theme: CityTheme;
  #bounds: SceneBounds = { left: 0, right: HQ_WIDTH, top: 0, bottom: HQ_HEIGHT };
  #racks: { x: number; lights: RackLight[] }[] = [];
  /** The lighter colours what moves is drawn in, worked out once rather than every frame. */
  readonly #bright: Readonly<Record<CityStage, string>>;

  constructor(theme: CityTheme) {
    this.#theme = theme;
    const bright = (stage: CityStage): string => mix(theme.districts[stage].neon, '#ffffff', 0.5);
    this.#bright = {
      research: bright('research'),
      execute: bright('execute'),
      delegate: bright('delegate'),
      plan: bright('plan'),
      waiting: bright('waiting'),
      idle: bright('idle'),
      inactive: bright('inactive'),
    };
  }

  resize(bounds: SceneBounds): void {
    this.#bounds = bounds;
    this.#racks = this.#rackPositions();
  }

  setMotion(): void {
    return undefined;
  }

  /**
   * Where an agent of `kind` stands at, or hovers over, `stage`'s station as the `index`th there. A session not active
   * swims in the pool.
   */
  slot(stage: CityStage, index: number, kind: WalkerKind): Point {
    const station = STATIONS[stage];
    if (kind === 'subagent') return { x: station.centre - 22 + (index % 5) * 11, y: station.hoverY + (index % 2) * 4 };
    if (stage === 'inactive') return poolPlace(index);
    const column = index % 4;
    const row = Math.floor(index / 4) % 3;
    return { x: station.centre - 21 + column * 14 + row * 5, y: station.standY + (column % 2) * 2 + row * 3 };
  }

  /** Where a new agent comes into view: at the left door, or flying in over the top. */
  entry(kind: WalkerKind): Point {
    if (kind === 'subagent') return { x: HQ_WIDTH / 2, y: this.#bounds.top - 10 };
    return { x: this.#bounds.left - 12, y: AISLE_Y };
  }

  /** The way from `from` to `to`: by the aisle and the annex door for a session, straight for a drone. */
  route(from: Point, to: Point, kind: WalkerKind): Waypoint[] {
    if (kind === 'subagent') return [to];
    return withoutRepeats([...waysOut(from), ...waysIn(to)]);
  }

  /** The way out: by the aisle to the right door for a session, up and away for a drone. */
  exit(from: Point, kind: WalkerKind): Waypoint[] {
    if (kind === 'subagent') return [{ x: from.x, y: this.#bounds.top - 12 }];
    return withoutRepeats([...waysOut(from), { x: this.#bounds.right + 14, y: AISLE_Y }]);
  }

  paintStatic(context: CanvasRenderingContext2D): void {
    this.#paintFloor(context);
    this.#paintWalls(context);
    for (const rack of this.#racks) this.#paintRack(context, rack.x);
    this.#paintAiCore(context);
    this.#paintClock(context);
    this.#paintKitchen(context);
    this.#paintAnnex(context);
    for (const stage of CITY_STAGES) this.#paintGlow(context, stage);
    this.#paintDesk(context, 'execute');
    this.#paintDesk(context, 'research');
    this.#paintDesk(context, 'plan');
    this.#paintDesk(context, 'waiting');
    this.#paintLounge(context);
    this.#paintPool(context);
    this.#paintHoloTable(context);
    for (const stage of CITY_STAGES) this.#paintPill(context, stage);
  }

  /** Paints what moves under and behind agents: screens, blinking servers, the core, the clock, steam and the holo table. */
  paintBehind(context: CanvasRenderingContext2D, seconds: number): void {
    const frame = Math.floor(seconds * 12);
    this.#paintServerLights(context, frame);
    this.#paintCorePulse(context, seconds);
    this.#paintClockHand(context, seconds);
    this.#paintScreens(context, frame, seconds);
    this.#paintSteam(context, frame);
    this.#paintHoloNodes(context, seconds);
    this.#paintPoolGlints(context, frame);
  }

  /** Nothing passes in front of agents in the room. */
  paintInFront(): void {
    return undefined;
  }

  /**
   * The racks along the top wall between its edges, at fixed multiples so a resize never moves one, each with its
   * lights worked out once from its position.
   */
  #rackPositions(): { x: number; lights: RackLight[] }[] {
    const { left, right } = this.#bounds;
    const lit = this.#theme.building.windowsLit;
    const first = Math.ceil((left + WALL + 2) / RACK_PITCH) * RACK_PITCH;
    const racks: { x: number; lights: RackLight[] }[] = [];
    for (let x = first; x + 18 <= right - WALL - 2; x += RACK_PITCH) {
      const isInGap = RACK_GAPS.some(([from, to]) => x + 18 > from && x < to);
      if (isInGap) continue;
      const random = seededRandom(x * 7 + 3);
      const lights = Array.from({ length: LIGHTS_PER_RACK }, () => ({
        dx: 3 + Math.floor(random() * 10),
        colour: lit[Math.floor(random() * lit.length)] ?? '#ffffff',
        phase: Math.floor(random() * 40),
      }));
      racks.push({ x, lights });
    }
    return racks;
  }

  /** Where the racks stand along the top wall, left to right. */
  get rackPositions(): readonly number[] {
    return this.#racks.map((rack) => rack.x);
  }

  #paintFloor(context: CanvasRenderingContext2D): void {
    const { hq } = this.#theme;
    const { left, right, top, bottom } = this.#bounds;
    context.fillStyle = hq.backdrop;
    context.fillRect(left, top, right - left, bottom - top);
    context.fillStyle = hq.floor;
    context.fillRect(left, 0, right - left, HQ_HEIGHT);
    context.fillStyle = hq.floorLine;
    const firstX = Math.floor(left / TILE) * TILE;
    for (let x = firstX; x < right; x += TILE) context.fillRect(x, 0, 1, HQ_HEIGHT);
    for (let y = 0; y < HQ_HEIGHT; y += TILE) context.fillRect(left, y, right - left, 1);
    context.globalAlpha = 0.5;
    context.fillStyle = mix(hq.floor, '#000000', 0.25);
    context.fillRect(left, AISLE_Y - 9, right - left, 1);
    context.fillRect(left, AISLE_Y + 6, right - left, 1);
    context.globalAlpha = 1;
  }

  #paintWalls(context: CanvasRenderingContext2D): void {
    const { hq } = this.#theme;
    const { left, right } = this.#bounds;
    const top = 0;
    const bottom = HQ_HEIGHT;
    context.fillStyle = hq.backdrop;
    context.fillRect(left, top, right - left, 2);
    context.fillRect(left, bottom - 2, right - left, 2);
    context.fillStyle = hq.wall;
    context.fillRect(left, top + 2, right - left, TOP_WALL);
    context.fillRect(left, bottom - WALL, right - left, WALL - 2);
    context.fillRect(left, top, WALL, bottom - top);
    context.fillRect(right - WALL, top, WALL, bottom - top);
    context.fillStyle = hq.wallTop;
    context.fillRect(left, top + TOP_WALL + 1, right - left, 1);
    context.fillRect(left + WALL, top, 1, bottom - top);
    context.fillRect(right - WALL - 1, top, 1, bottom - top);
    for (const doorX of [left, right - WALL - 1]) {
      context.fillStyle = hq.floor;
      context.fillRect(doorX, AISLE_Y - DOOR_HALF - 4, WALL + 1, DOOR_HALF * 2 + 2);
      context.fillStyle = hq.wallTop;
      context.fillRect(doorX, AISLE_Y - DOOR_HALF - 5, WALL + 1, 1);
      context.fillRect(doorX, AISLE_Y + DOOR_HALF - 1, WALL + 1, 1);
    }
  }

  #paintRack(context: CanvasRenderingContext2D, x: number): void {
    const { hq, ink } = this.#theme;
    const y = RACK_TOP;
    context.fillStyle = hq.metal;
    context.fillRect(x, y, 18, RACK_HEIGHT);
    context.fillStyle = hq.wallTop;
    context.fillRect(x, y, 18, 1);
    context.fillStyle = ink;
    for (let shelf = 0; shelf < 5; shelf++) context.fillRect(x + 2, y + 3 + shelf * 5, 14, 3);
    context.fillStyle = mix(hq.metal, '#000000', 0.35);
    context.fillRect(x, y + RACK_HEIGHT, 18, 2);
  }

  #paintServerLights(context: CanvasRenderingContext2D, frame: number): void {
    for (const rack of this.#racks) {
      rack.lights.forEach((light, shelf) => {
        if ((frame + light.phase) % 23 >= 15) return;
        context.fillStyle = light.colour;
        context.fillRect(rack.x + light.dx, RACK_TOP + 4 + shelf * 5, 1, 1);
      });
    }
  }

  #paintAiCore(context: CanvasRenderingContext2D): void {
    const { hq, ink, billboard } = this.#theme;
    const { left, right, top, bottom } = AI_CORE;
    context.fillStyle = hq.metal;
    context.fillRect(left - 4, top + 4, right - left + 8, bottom - top - 4);
    context.fillStyle = ink;
    context.fillRect(left, top, right - left, bottom - top);
    this.#paintFrame(context, left, top, right - left, bottom - top, billboard.neon);
    drawNeonText(context, 'AI', left + ((right - left - textWidth('AI')) >> 1), top + 10, billboard.neon);
    context.fillStyle = mix(billboard.neon, ink, 0.6);
    for (let line = 0; line < 3; line++) context.fillRect(left + 6, top + 18 + line * 3, right - left - 12, 1);
    const coolant = this.#theme.districts.research.neon;
    context.fillStyle = hq.metal;
    context.fillRect(right + 4, top + 6, 2, 2);
    context.fillRect(right + 6, top + 6, 8, 2);
    context.fillStyle = hq.wallTop;
    context.fillRect(right + 12, top + 6, 12, 26);
    context.fillStyle = mix(coolant, ink, 0.4);
    context.fillRect(right + 13, top + 13, 10, 18);
    context.fillStyle = coolant;
    context.fillRect(right + 13, top + 13, 10, 1);
  }

  #paintCorePulse(context: CanvasRenderingContext2D, seconds: number): void {
    const { left, right, top } = AI_CORE;
    context.globalAlpha = 0.35 + 0.35 * Math.abs(Math.sin(seconds * 1.6));
    context.fillStyle = this.#theme.billboard.neon;
    context.fillRect(left + 3, top + 3, right - left - 6, 2);
    context.globalAlpha = 1;
    const bubble = Math.floor(seconds * 8) % 18;
    context.fillStyle = this.#bright.research;
    context.fillRect(right + 16 + (bubble % 3) * 2, top + 30 - (bubble % 16), 1, 1);
  }

  #paintClock(context: CanvasRenderingContext2D): void {
    const { hq, ink } = this.#theme;
    this.#paintDisc(context, CLOCK.x, CLOCK.y, CLOCK.radius + 1, hq.wallTop);
    this.#paintDisc(context, CLOCK.x, CLOCK.y, CLOCK.radius, ink);
    context.fillStyle = hq.deskEdge;
    context.fillRect(CLOCK.x, CLOCK.y - CLOCK.radius + 1, 1, 1);
    context.fillRect(CLOCK.x, CLOCK.y + CLOCK.radius - 1, 1, 1);
    context.fillRect(CLOCK.x - CLOCK.radius + 1, CLOCK.y, 1, 1);
    context.fillRect(CLOCK.x + CLOCK.radius - 1, CLOCK.y, 1, 1);
  }

  #paintClockHand(context: CanvasRenderingContext2D, seconds: number): void {
    const angle = (seconds / 60) * Math.PI * 2;
    context.fillStyle = this.#theme.districts.research.neon;
    for (let step = 0; step < CLOCK.radius - 2; step++) {
      context.fillRect(
        Math.round(CLOCK.x + Math.sin(angle) * step),
        Math.round(CLOCK.y - Math.cos(angle) * step),
        1,
        1,
      );
    }
    context.fillStyle = '#ffffff';
    context.fillRect(CLOCK.x, CLOCK.y - 3, 1, 3);
  }

  #paintKitchen(context: CanvasRenderingContext2D): void {
    const { hq, ink } = this.#theme;
    const neon = this.#theme.districts.idle.neon;
    const { left, right, top, bottom } = KITCHEN;
    context.fillStyle = hq.desk;
    context.fillRect(left, top, right - left, bottom - top);
    context.fillStyle = hq.deskEdge;
    context.fillRect(left, top, right - left, 1);
    context.fillStyle = mix(hq.desk, '#000000', 0.35);
    context.fillRect(left, bottom, right - left, 2);
    context.fillStyle = hq.metal;
    context.fillRect(left + 4, top + 3, 18, 12);
    context.fillStyle = ink;
    context.fillRect(left + 6, top + 5, 11, 8);
    context.fillStyle = neon;
    context.fillRect(left + 19, top + 6, 1, 1);
    context.fillStyle = hq.metal;
    context.fillRect(left + 30, top + 2, 12, 15);
    context.fillStyle = neon;
    context.fillRect(left + 33, top + 5, 6, 2);
    context.fillStyle = '#d8dde8';
    context.fillRect(left + 34, top + 12, 4, 3);
    context.fillStyle = mix(hq.wallTop, '#ffffff', 0.15);
    context.fillRect(right - 18, top - 2, 16, bottom - top + 4);
    context.fillStyle = mix(hq.wallTop, '#000000', 0.3);
    context.fillRect(right - 18, top + 8, 16, 1);
    context.fillRect(right - 6, top + 2, 1, 4);
  }

  #paintLounge(context: CanvasRenderingContext2D): void {
    const { hq } = this.#theme;
    const station = STATIONS.idle;
    const left = station.centre - station.deskHalfWidth;
    const width = station.deskHalfWidth * 2;
    context.fillStyle = hq.desk;
    context.fillRect(left + 2, station.deskTop, width - 4, station.deskBottom - station.deskTop);
    context.fillRect(left, station.deskTop + 2, width, station.deskBottom - station.deskTop - 4);
    context.fillStyle = hq.deskEdge;
    context.fillRect(left + 2, station.deskTop, width - 4, 1);
    context.fillStyle = '#ffffff';
    context.fillRect(station.centre - 10, station.deskTop + 5, 3, 3);
    context.fillRect(station.centre + 8, station.deskTop + 6, 3, 3);
    context.fillStyle = hq.metal;
    for (const offset of [-34, 30]) this.#paintDisc(context, station.centre + offset, station.deskTop + 7, 3, hq.metal);
  }

  /** The pool: water in the station's colour inside a tiled rim, with lane lines, a ladder and a lounger each side. */
  #paintPool(context: CanvasRenderingContext2D): void {
    const { hq, ink } = this.#theme;
    const neon = this.#theme.districts.inactive.neon;
    const station = STATIONS.inactive;
    const left = station.centre - station.deskHalfWidth;
    const width = station.deskHalfWidth * 2;
    const height = station.deskBottom - station.deskTop;
    context.fillStyle = '#d8e0e8';
    context.fillRect(left, station.deskTop, width, height);
    context.fillStyle = mix(neon, ink, 0.35);
    context.fillRect(
      HQ_POOL_WATER.left,
      HQ_POOL_WATER.top,
      HQ_POOL_WATER.right - HQ_POOL_WATER.left,
      HQ_POOL_WATER.bottom - HQ_POOL_WATER.top,
    );
    context.fillStyle = mix(neon, '#ffffff', 0.3);
    for (let lane = 1; lane < 3; lane++) context.fillRect(left + 4, station.deskTop + lane * 9, width - 8, 1);
    context.fillStyle = hq.metal;
    context.fillRect(left + width - 8, station.deskTop - 3, 1, 6);
    context.fillRect(left + width - 5, station.deskTop - 3, 1, 6);
    for (const loungerX of [left - 10, left + width + 3]) {
      context.fillStyle = hq.desk;
      context.fillRect(loungerX, station.deskTop + 6, 7, 18);
      context.fillStyle = hq.deskEdge;
      context.fillRect(loungerX, station.deskTop + 6, 7, 4);
    }
  }

  /** Light catching the pool's water, drifting along its lanes. */
  #paintPoolGlints(context: CanvasRenderingContext2D, frame: number): void {
    const station = STATIONS.inactive;
    const left = station.centre - station.deskHalfWidth + 4;
    const span = station.deskHalfWidth * 2 - 10;
    context.fillStyle = 'rgba(255, 255, 255, 0.7)';
    for (let glint = 0; glint < 4; glint++) {
      const drift = (Math.floor(frame / 2) + glint * 11) % span;
      context.fillRect(left + drift, station.deskTop + 5 + glint * 6, 2, 1);
    }
  }

  #paintSteam(context: CanvasRenderingContext2D, frame: number): void {
    const station = STATIONS.idle;
    context.fillStyle = 'rgba(255, 255, 255, 0.55)';
    for (const x of [KITCHEN.left + 36, station.centre - 9, station.centre + 9]) {
      for (let puff = 0; puff < 2; puff++) {
        const rise = (frame + puff * 4 + x) % 8;
        const baseY = x === KITCHEN.left + 36 ? KITCHEN.top + 11 : station.deskTop + 5;
        context.fillRect(x + ((rise >> 2) % 2), baseY - rise, 1, 1);
      }
    }
  }

  /** A soft pool of light on the floor around a station's screens, in its stage's colour. */
  #paintGlow(context: CanvasRenderingContext2D, stage: CityStage): void {
    const station = STATIONS[stage];
    const neon = this.#theme.districts[stage].neon;
    const strength = this.#theme.hq.glow;
    const middleY = (station.deskTop + station.deskBottom) >> 1;
    context.fillStyle = neon;
    for (let ring = 3; ring >= 1; ring--) {
      context.globalAlpha = strength / 3;
      const halfWidth = station.deskHalfWidth + ring * 9;
      const halfHeight = (station.deskBottom - station.deskTop) / 2 + ring * 7;
      context.fillRect(station.centre - halfWidth, middleY - halfHeight, halfWidth * 2, halfHeight * 2);
    }
    context.globalAlpha = 1;
  }

  #paintDesk(context: CanvasRenderingContext2D, stage: 'execute' | 'research' | 'plan' | 'waiting'): void {
    const { hq, ink } = this.#theme;
    const neon = this.#theme.districts[stage].neon;
    const station = STATIONS[stage];
    const left = station.centre - station.deskHalfWidth;
    const width = station.deskHalfWidth * 2;
    const height = station.deskBottom - station.deskTop;
    context.fillStyle = hq.desk;
    context.fillRect(left, station.deskTop, width, height);
    context.fillStyle = hq.deskEdge;
    context.fillRect(left, station.deskTop, width, 1);
    context.fillStyle = mix(hq.desk, '#000000', 0.35);
    context.fillRect(left, station.deskBottom, width, 2);
    context.fillStyle = mix(hq.desk, '#000000', 0.2);
    context.fillRect(left + 4, station.deskBottom - 5, 12, 3);
    const top = station.deskTop - SCREEN_RISE;
    if (stage === 'execute') {
      this.#paintScreen(context, station.centre - 20, top, 40, 14, neon);
      context.fillStyle = mix(neon, ink, 0.5);
      context.fillRect(station.centre - 14, station.deskTop + 11, 28, 3);
      context.fillStyle = '#e8dcc0';
      context.fillRect(left + 6, station.deskTop + 3, 10, 12);
      context.fillStyle = mix('#e8dcc0', ink, 0.4);
      for (let line = 0; line < 4; line++) context.fillRect(left + 8, station.deskTop + 5 + line * 3, 6, 1);
    } else if (stage === 'research') {
      for (let screen = 0; screen < 3; screen++) this.#paintScreen(context, left + 8 + screen * 26, top, 22, 13, neon);
      this.#paintDisc(context, left + width - 10, station.deskTop + 8, 6, ink);
      this.#paintDisc(context, left + width - 10, station.deskTop + 8, 1, neon);
      context.fillStyle = mix(neon, ink, 0.5);
      context.fillRect(left + 30, station.deskTop + 12, 24, 3);
    } else if (stage === 'plan') {
      context.fillStyle = '#d8e0e8';
      context.fillRect(left + 12, station.deskTop + 2, width - 24, height - 5);
      context.fillStyle = mix(neon, ink, 0.35);
      const nodes = [
        [left + 22, station.deskTop + 6],
        [left + 44, station.deskTop + 11],
        [left + 62, station.deskTop + 5],
        [left + 78, station.deskTop + 10],
      ] as const;
      for (let node = 1; node < nodes.length; node++) {
        const from = nodes[node - 1];
        const to = nodes[node];
        if (from === undefined || to === undefined) continue;
        this.#paintLine(context, from[0], from[1], to[0], to[1]);
      }
      for (const [x, y] of nodes) context.fillRect(x - 1, y - 1, 3, 3);
    } else {
      this.#paintScreen(context, station.centre - 14, top, 28, 13, neon);
      context.fillStyle = neon;
      context.fillRect(left + width - 16, station.deskTop + 8, 6, 3);
      context.fillRect(left + width - 14, station.deskTop + 6, 2, 2);
    }
  }

  #paintScreen(
    context: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
    neon: string,
  ): void {
    context.fillStyle = this.#theme.ink;
    context.fillRect(x, y, width, height);
    this.#paintFrame(context, x, y, width, height, neon);
    context.fillStyle = mix(neon, this.#theme.ink, 0.45);
    for (let line = 0; line < Math.floor((height - 4) / 3); line++) {
      context.fillRect(x + 3, y + 3 + line * 3, Math.max(2, width - 8 - ((line * 7) % 10)), 1);
    }
  }

  #paintScreens(context: CanvasRenderingContext2D, frame: number, seconds: number): void {
    const execute = STATIONS.execute;
    if (frame % 8 < 5) {
      context.fillStyle = this.#bright.execute;
      context.fillRect(execute.centre - 16 + ((frame >> 3) % 6) * 4, execute.deskTop + 4, 2, 1);
    }
    const research = STATIONS.research;
    const researchLeft = research.centre - research.deskHalfWidth;
    context.fillStyle = this.#bright.research;
    for (let screen = 0; screen < 3; screen++) {
      context.fillRect(researchLeft + 11 + screen * 26 + ((frame + screen * 5) % 16), research.deskTop - 2, 1, 1);
    }
    const radarX = researchLeft + research.deskHalfWidth * 2 - 10;
    const sweep = seconds * 2.4;
    for (let step = 1; step < 6; step++) {
      context.fillRect(
        Math.round(radarX + Math.cos(sweep) * step),
        Math.round(research.deskTop + 8 + Math.sin(sweep) * step),
        1,
        1,
      );
    }
    const plan = STATIONS.plan;
    if (frame % 10 < 8) {
      context.fillStyle = this.#theme.districts.plan.neon;
      context.fillRect(plan.centre - 28 + (frame % 56), plan.deskTop + 15, 2, 1);
    }
    const waiting = STATIONS.waiting;
    if (frame % 12 < 7) {
      drawNeonText(context, '!', waiting.centre + 18, waiting.deskTop - 3, this.#theme.districts.waiting.neon);
    }
  }

  #paintAnnex(context: CanvasRenderingContext2D): void {
    const { hq, ink } = this.#theme;
    const neon = this.#theme.districts.delegate.neon;
    const { left, right, top, bottom, doorX } = ANNEX;
    context.fillStyle = mix(hq.floor, '#000000', 0.15);
    context.fillRect(left, top, right - left, bottom - top);
    context.fillStyle = hq.wall;
    context.fillRect(left, top, right - left, 4);
    context.fillRect(left, top, 4, bottom - top);
    context.fillRect(right - 4, top, 4, bottom - top);
    context.fillRect(left, bottom - 4, right - left, 4);
    context.fillStyle = hq.wallTop;
    context.fillRect(left, top + 4, right - left, 1);
    context.fillStyle = mix(hq.floor, '#000000', 0.15);
    context.fillRect(doorX - DOOR_HALF, top, DOOR_HALF * 2, 5);
    context.fillStyle = hq.wallTop;
    context.fillRect(doorX - DOOR_HALF - 1, top, 1, 5);
    context.fillRect(doorX + DOOR_HALF, top, 1, 5);
    this.#paintScreen(context, 378, top + 8, 64, 20, neon);
    context.fillStyle = mix(neon, ink, 0.2);
    const nodes = [
      [388, top + 16],
      [400, top + 22],
      [412, top + 13],
      [424, top + 20],
      [434, top + 15],
    ] as const;
    for (let node = 1; node < nodes.length; node++) {
      const from = nodes[node - 1];
      const to = nodes[node];
      if (from !== undefined && to !== undefined) this.#paintLine(context, from[0], from[1], to[0], to[1]);
    }
    for (const [x, y] of nodes) context.fillRect(x - 1, y - 1, 2, 2);
    for (let rack = 0; rack < 4; rack++) {
      const y = top + 40 + rack * 18;
      context.fillStyle = hq.metal;
      context.fillRect(right - 16, y, 10, 15);
      context.fillStyle = ink;
      for (let shelf = 0; shelf < 3; shelf++) context.fillRect(right - 15, y + 2 + shelf * 4, 8, 2);
    }
  }

  #paintHoloTable(context: CanvasRenderingContext2D): void {
    const { hq, ink } = this.#theme;
    const neon = this.#theme.districts.delegate.neon;
    this.#paintDisc(context, HOLO.x, HOLO.y + 2, HOLO.radius + 1, mix(hq.metal, '#000000', 0.4));
    this.#paintDisc(context, HOLO.x, HOLO.y, HOLO.radius + 1, hq.deskEdge);
    this.#paintDisc(context, HOLO.x, HOLO.y, HOLO.radius, hq.metal);
    this.#paintDisc(context, HOLO.x, HOLO.y, HOLO.radius - 3, mix(neon, ink, 0.75));
  }

  #paintHoloNodes(context: CanvasRenderingContext2D, seconds: number): void {
    const neon = this.#theme.districts.delegate.neon;
    const spin = seconds * 0.9;
    const points: Point[] = [];
    for (let node = 0; node < 5; node++) {
      const angle = spin + (node * Math.PI * 2) / 5;
      const reach = node % 2 === 0 ? 8 : 5;
      points.push({
        x: Math.round(HOLO.x + Math.cos(angle) * reach),
        y: Math.round(HOLO.y + Math.sin(angle) * reach * 0.6),
      });
    }
    context.globalAlpha = 0.5;
    context.fillStyle = neon;
    for (const point of points) this.#paintLine(context, HOLO.x, HOLO.y, point.x, point.y);
    context.globalAlpha = 1;
    context.fillStyle = this.#bright.delegate;
    for (const point of points) context.fillRect(point.x, point.y, 1, 1);
    context.fillRect(HOLO.x, HOLO.y, 1, 1);
  }

  /** A station's name on a pill in its stage's colour, below its agents or its desk. */
  #paintPill(context: CanvasRenderingContext2D, stage: CityStage): void {
    const neon = this.#theme.districts[stage].neon;
    const text = hqPillText(stage);
    const { left: x, top: y, right } = hqPill(stage);
    const width = right - x;
    context.fillStyle = this.#theme.ink;
    context.fillRect(x + 1, y, width - 2, PILL_HEIGHT);
    context.fillRect(x, y + 1, width, PILL_HEIGHT - 2);
    context.fillStyle = mix(neon, this.#theme.ink, 0.15);
    context.fillRect(x + 1, y, width - 2, 1);
    context.fillRect(x + 1, y + PILL_HEIGHT - 1, width - 2, 1);
    context.fillRect(x, y + 1, 1, PILL_HEIGHT - 2);
    context.fillRect(x + width - 1, y + 1, 1, PILL_HEIGHT - 2);
    drawText(context, text, x + 4, y + 2, neon);
  }

  #paintFrame(
    context: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
    neon: string,
  ): void {
    context.globalAlpha = 0.25;
    context.strokeStyle = neon;
    context.lineWidth = 3;
    context.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
    context.globalAlpha = 1;
    context.lineWidth = 1;
    context.strokeStyle = mix(neon, '#ffffff', 0.25);
    context.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
  }

  #paintDisc(
    context: CanvasRenderingContext2D,
    centreX: number,
    centreY: number,
    radius: number,
    colour: string,
  ): void {
    context.fillStyle = colour;
    for (let y = -radius; y <= radius; y++) {
      const half = Math.floor(Math.sqrt(radius * radius - y * y));
      context.fillRect(centreX - half, centreY + y, half * 2 + 1, 1);
    }
  }

  /** A one-pixel line from one point to another, in the current fill colour. */
  #paintLine(context: CanvasRenderingContext2D, fromX: number, fromY: number, toX: number, toY: number): void {
    const steps = Math.max(Math.abs(toX - fromX), Math.abs(toY - fromY), 1);
    for (let step = 0; step <= steps; step++) {
      context.fillRect(
        Math.round(fromX + ((toX - fromX) * step) / steps),
        Math.round(fromY + ((toY - fromY) * step) / steps),
        1,
        1,
      );
    }
  }
}

/** Makes the HQ scene, for `CityEngine`'s `createScene`. */
export function createHqScene(theme: CityTheme): HqScene {
  return new HqScene(theme);
}
