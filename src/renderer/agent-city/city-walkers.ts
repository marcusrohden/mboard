import { cityHueIndex, settleCityStage, type CityStage, type SettledStage } from '../../domain';
import type { Point, SceneLayout, Waypoint, WalkerKind } from './city-scene';

/** One agent as the city is told about it: who it is, and the stage it is in now, or `null` once it should go. */
export interface CityAgent {
  key: string;
  kind: WalkerKind;
  /** The session it belongs to: its own key for a session. */
  sessionKey: string;
  name: string;
  hue: string;
  observed: CityStage | null;
  /** The share of its context window it has used, from 0 to 1, or `null` before its first reply. */
  context: number | null;
  /** Whether its turn is over but work it started still runs in the background. */
  isAwaitingBackground: boolean;
}

/** An agent in the city's scene. */
export interface Walker {
  readonly key: string;
  readonly kind: WalkerKind;
  readonly sessionKey: string;
  name: string;
  hue: string;
  context: number | null;
  isAwaitingBackground: boolean;
  x: number;
  y: number;
  path: Waypoint[];
  facing: 1 | -1;
  /** The district it stands in or is heading to, and its place there. */
  district: CityStage | null;
  slot: number;
  settled: SettledStage;
  observed: CityStage | null;
  isLeaving: boolean;
  /** Whether it appears in its place rather than walking there: true for agents already running when the city opens. */
  arrivesInPlace: boolean;
  /** Offsets its animation from the others', so a crowd doesn't move in step. */
  phase: number;
}

const SPEED = { session: 30, subagent: 46 } as const;
const EXPRESS = 2.2;
const PHASES = 10;

/** How far from its feet an agent can be clicked: half its width, its height above, a little below. */
const HIT_BOX = {
  session: { halfWidth: 7, above: 18, below: 3 },
  subagent: { halfWidth: 7, above: 9, below: 3 },
} as const;
/** A swimmer shows only its head and shoulders over the water, so only they can be clicked. */
const SWIMMER_HIT_BOX = { halfWidth: 7, above: 9, below: 2 } as const;

/**
 * Every agent in the scene: where it is, where it's going, and which place it holds in its district. Agents
 * already running when the city opens appear in their place; one that starts later walks in. One that changes
 * stage walks over once `settleCityStage` says so, and one that's gone walks out and is then forgotten, places
 * and all. With `isInstant`, agents always appear where they belong.
 */
export class CityWalkers {
  readonly #layout: SceneLayout;
  readonly #walkers = new Map<string, Walker>();
  readonly #taken = new Map<string, Set<number>>();
  #isInstant: boolean;
  #speed = 1;
  #hasSynced = false;

  constructor(layout: SceneLayout, { isInstant = false }: { isInstant?: boolean } = {}) {
    this.#layout = layout;
    this.#isInstant = isInstant;
  }

  /** Makes agents jump rather than walk; any on their way arrive at once. */
  setInstant(isInstant: boolean): void {
    this.#isInstant = isInstant;
    if (!isInstant) return;
    for (const walker of this.#walkers.values()) {
      const end = walker.path.at(-1);
      if (end === undefined) continue;
      walker.x = end.x;
      walker.y = end.y;
      walker.path = [];
    }
  }

  /** Makes agents walk and fly `coefficient` times as fast as they do at 1. */
  setSpeed(coefficient: number): void {
    this.#speed = coefficient;
  }

  /**
   * Takes in the agents there are now. One not seen before joins, unless it is already done: in its place on the
   * first call, walking in after. One no longer listed, or whose stage is `null`, leaves; one on its way out that is
   * listed again turns back.
   */
  sync(agents: readonly CityAgent[]): void {
    const listed = new Set<string>();
    for (const agent of agents) {
      listed.add(agent.key);
      const walker = this.#walkers.get(agent.key);
      if (walker === undefined) {
        if (agent.observed !== null) this.#join(agent, !this.#hasSynced);
        continue;
      }
      walker.name = agent.name;
      walker.hue = agent.hue;
      walker.context = agent.context;
      walker.isAwaitingBackground = agent.isAwaitingBackground;
      walker.observed = agent.observed;
      if (walker.isLeaving && agent.observed !== null) {
        walker.isLeaving = false;
        walker.path = [];
      }
    }
    for (const walker of this.#walkers.values()) if (!listed.has(walker.key)) walker.observed = null;
    this.#hasSynced = true;
  }

  /**
   * Moves time on by `step` seconds at `now` milliseconds: settles stages, sends walkers on their way and moves
   * them. Returns the keys of walkers that left the scene.
   */
  advance(now: number, step: number): string[] {
    const gone: string[] = [];
    for (const walker of this.#walkers.values()) {
      this.#retarget(walker, now);
      this.#move(walker, step);
      if (walker.isLeaving && walker.path.length === 0) gone.push(walker.key);
    }
    for (const key of gone) this.#walkers.delete(key);
    return gone;
  }

  /** Sends walkers on their way out to the scene's edges as they are now, after the city changed size. */
  rerouteLeavers(): void {
    for (const walker of this.#walkers.values()) {
      if (walker.isLeaving && walker.path.length > 0) walker.path = this.#layout.exit(walker, walker.kind);
    }
  }

  /** The walkers, back to front, as they should be drawn. */
  inDrawingOrder(): Walker[] {
    return [...this.#walkers.values()].sort((a, b) => a.y - b.y);
  }

  get(key: string): Walker | undefined {
    return this.#walkers.get(key);
  }

  get size(): number {
    return this.#walkers.size;
  }

  /** Where a walker stands, or is heading, in its district: a steady point for it, while it walks there too. */
  anchorOf(key: string): Point | undefined {
    const walker = this.#walkers.get(key);
    if (walker === undefined) return undefined;
    if (walker.district === null) return { x: walker.x, y: walker.y };
    return this.#layout.slot(walker.district, walker.slot, walker.kind);
  }

  /** The front-most walker under the point, if any. */
  hitTest(point: Point): Walker | undefined {
    return this.inDrawingOrder()
      .reverse()
      .find((walker) => {
        if (walker.isLeaving) return false;
        const box = isSwimming(walker) ? SWIMMER_HIT_BOX : HIT_BOX[walker.kind];
        return (
          Math.abs(point.x - walker.x) <= box.halfWidth &&
          point.y >= walker.y - box.above &&
          point.y <= walker.y + box.below
        );
      });
  }

  #join(agent: CityAgent, arrivesInPlace: boolean): void {
    const entry = this.#layout.entry(agent.kind);
    const stage = agent.observed ?? 'idle';
    this.#walkers.set(agent.key, {
      key: agent.key,
      kind: agent.kind,
      sessionKey: agent.sessionKey,
      name: agent.name,
      hue: agent.hue,
      context: agent.context,
      isAwaitingBackground: agent.isAwaitingBackground,
      x: entry.x,
      y: entry.y,
      path: [],
      facing: 1,
      district: null,
      slot: -1,
      settled: { stage, pending: null, pendingSince: null },
      observed: agent.observed,
      isLeaving: false,
      arrivesInPlace,
      phase: cityHueIndex(agent.key, PHASES),
    });
  }

  #retarget(walker: Walker, now: number): void {
    if (walker.isLeaving) return;
    if (walker.observed === null) {
      this.#release(walker);
      walker.isLeaving = true;
      walker.path = this.#isInstant ? [] : this.#layout.exit(walker, walker.kind);
      return;
    }
    walker.settled = settleCityStage(walker.settled, walker.observed, now);
    if (walker.district === walker.settled.stage) return;
    this.#release(walker);
    const stage = walker.settled.stage;
    const slot = this.#claim(stage, walker.kind);
    const target = this.#layout.slot(stage, slot, walker.kind);
    walker.district = stage;
    walker.slot = slot;
    if (this.#isInstant || walker.arrivesInPlace) {
      walker.arrivesInPlace = false;
      walker.x = target.x;
      walker.y = target.y;
      walker.path = [];
    } else {
      walker.path = this.#layout.route(walker, target, walker.kind);
    }
  }

  #move(walker: Walker, step: number): void {
    const target = walker.path[0];
    if (target === undefined) return;
    const dx = target.x - walker.x;
    const dy = target.y - walker.y;
    const distance = Math.hypot(dx, dy);
    const reach = SPEED[walker.kind] * this.#speed * (target.express ? EXPRESS : 1) * step;
    if (Math.abs(dx) > 0.5) walker.facing = dx < 0 ? -1 : 1;
    if (distance <= reach) {
      walker.x = target.x;
      walker.y = target.y;
      walker.path.shift();
    } else {
      walker.x += (dx / distance) * reach;
      walker.y += (dy / distance) * reach;
    }
  }

  #claim(stage: CityStage, kind: WalkerKind): number {
    const key = `${stage}:${kind}`;
    let taken = this.#taken.get(key);
    if (taken === undefined) {
      taken = new Set();
      this.#taken.set(key, taken);
    }
    let slot = 0;
    while (taken.has(slot)) slot++;
    taken.add(slot);
    return slot;
  }

  #release(walker: Walker): void {
    if (walker.district !== null) this.#taken.get(`${walker.district}:${walker.kind}`)?.delete(walker.slot);
    walker.district = null;
    walker.slot = -1;
  }
}

/** Whether a walker is on its way rather than standing in its district. */
export function isWalking(walker: Walker): boolean {
  return walker.path.length > 0;
}

/** Whether a walker is a session in its place in the pool, where it swims (ADR 0072). */
export function isSwimming(walker: Walker): boolean {
  return walker.kind === 'session' && walker.district === 'inactive' && !isWalking(walker);
}
