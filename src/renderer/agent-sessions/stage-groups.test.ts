import { describe, expect, it } from 'vitest';
import { CITY_STAGE_DWELL_MS, type CityStage } from '../../domain';
import { countByStage, groupByStage, nextSettleAt, settleStages } from './stage-groups';

const T0 = 1_000_000;

describe('groupByStage', () => {
  it('groups by stage, waiting first and idle last, leaving out empty stages and keeping each order', () => {
    const agents: [string, CityStage][] = [
      ['a', 'idle'],
      ['b', 'execute'],
      ['c', 'waiting'],
      ['d', 'execute'],
      ['e', 'delegate'],
    ];
    const groups = groupByStage(agents, ([, stage]) => stage);
    expect(groups.map(({ stage, items }) => [stage, items.map(([name]) => name)])).toEqual([
      ['waiting', ['c']],
      ['execute', ['b', 'd']],
      ['delegate', ['e']],
      ['idle', ['a']],
    ]);
  });
});

describe('countByStage', () => {
  it('counts every stage, the empty ones as nought', () => {
    const counts = countByStage<CityStage>(['plan', 'plan', 'idle'], (stage) => stage);
    expect(Object.fromEntries(counts)).toEqual({
      waiting: 0,
      execute: 0,
      research: 0,
      plan: 2,
      delegate: 0,
      idle: 1,
      inactive: 0,
    });
  });
});

describe('settleStages', () => {
  it('puts a new agent straight in its stage, holds a move for the dwell, and forgets agents that left', () => {
    const first = settleStages(
      new Map(),
      new Map([
        ['a', 'execute' as const],
        ['b', 'plan' as const],
      ]),
      T0,
    );
    expect(first.get('a')?.stage).toBe('execute');
    const moving = settleStages(first, new Map([['a', 'research' as const]]), T0 + 1000);
    expect(moving.get('a')).toEqual({ stage: 'execute', pending: 'research', pendingSince: T0 + 1000 });
    expect(moving.has('b')).toBe(false);
    expect(nextSettleAt(moving.values(), CITY_STAGE_DWELL_MS)).toBe(T0 + 1000 + CITY_STAGE_DWELL_MS);
    const moved = settleStages(moving, new Map([['a', 'research' as const]]), T0 + 1000 + CITY_STAGE_DWELL_MS);
    expect(moved.get('a')?.stage).toBe('research');
    expect(nextSettleAt(moved.values(), CITY_STAGE_DWELL_MS)).toBeNull();
  });

  it('moves to waiting at once', () => {
    const working = settleStages(new Map(), new Map([['a', 'execute' as const]]), T0);
    expect(settleStages(working, new Map([['a', 'waiting' as const]]), T0 + 10).get('a')?.stage).toBe('waiting');
  });
});
