import { describe, expect, it } from 'vitest';
import { SessionLiveness, type ProcessInspector } from './process-inspector';

const RECORDED = 'Sat Dec 12 08:47:14 2026';

function inspector(state: { exists: boolean; startTime: string | null; reads: number }): ProcessInspector {
  return {
    exists: () => state.exists,
    startTimeUtc: async () => {
      state.reads += 1;
      return state.startTime;
    },
    parentPid: async () => null,
  };
}

describe('SessionLiveness', () => {
  it('keeps an answer while the pid lives, and forgets it once the pid is gone', async () => {
    const state = { exists: true, startTime: RECORDED, reads: 0 };
    const liveness = new SessionLiveness(inspector(state));
    expect(await liveness.isAlive(4242, RECORDED)).toBe(true);
    expect(await liveness.isAlive(4242, RECORDED)).toBe(true);
    expect(state.reads).toBe(1);

    state.exists = false;
    expect(await liveness.isAlive(4242, RECORDED)).toBe(false);
    state.exists = true;
    state.startTime = 'Sun Dec 13 10:00:00 2026';
    expect(await liveness.isAlive(4242, RECORDED), 'the pid now belongs to another program').toBe(false);
  });

  it('never keeps an answer ps could not give', async () => {
    const state = { exists: true, startTime: null as string | null, reads: 0 };
    const liveness = new SessionLiveness(inspector(state));
    expect(await liveness.isAlive(4242, RECORDED)).toBe(true);
    state.startTime = 'Sun Dec 13 10:00:00 2026';
    expect(await liveness.isAlive(4242, RECORDED)).toBe(false);
  });
});
