import { settleCityStage, type CityStage, type SettledStage } from '../../domain';

/**
 * The order the Cards view groups agents in: the ones that need the person first, the ones at rest after, and those
 * not active, at the pool, always last (ADR 0067).
 */
export const CARD_STAGE_ORDER: readonly CityStage[] = [
  'waiting',
  'execute',
  'research',
  'plan',
  'delegate',
  'idle',
  'inactive',
];

/** The agents in one stage, in the order they came. */
export interface StageGroup<T> {
  stage: CityStage;
  items: T[];
}

/** Puts `items` in a group per stage in `CARD_STAGE_ORDER`, leaving out stages with none, each keeping its order. */
export function groupByStage<T>(items: readonly T[], stageOf: (item: T) => CityStage): StageGroup<T>[] {
  return CARD_STAGE_ORDER.map((stage) => ({ stage, items: items.filter((item) => stageOf(item) === stage) })).filter(
    (group) => group.items.length > 0,
  );
}

/** How many of `items` are in each stage, every stage of `CARD_STAGE_ORDER` included. */
export function countByStage<T>(items: readonly T[], stageOf: (item: T) => CityStage): Map<CityStage, number> {
  const counts = new Map(CARD_STAGE_ORDER.map((stage) => [stage, 0]));
  for (const item of items) {
    const stage = stageOf(item);
    counts.set(stage, (counts.get(stage) ?? 0) + 1);
  }
  return counts;
}

/**
 * Settles each agent's stage against where it was before, by `settleCityStage`, so an agent whose stage flickers
 * between tool calls keeps its place for a moment as it does in the city. Agents not in `observed` are forgotten.
 */
export function settleStages(
  previous: ReadonlyMap<string, SettledStage>,
  observed: ReadonlyMap<string, CityStage>,
  now: number,
): Map<string, SettledStage> {
  const settled = new Map<string, SettledStage>();
  for (const [key, stage] of observed) {
    const before = previous.get(key);
    settled.set(
      key,
      before === undefined ? { stage, pending: null, pendingSince: null } : settleCityStage(before, stage, now),
    );
  }
  return settled;
}

/** When the soonest pending move among `stages` is due, or `null` when none is pending. */
export function nextSettleAt(stages: Iterable<SettledStage>, dwellMs: number): number | null {
  let soonest: number | null = null;
  for (const { pendingSince } of stages) {
    if (pendingSince === null) continue;
    const due = pendingSince + dwellMs;
    if (soonest === null || due < soonest) soonest = due;
  }
  return soonest;
}
