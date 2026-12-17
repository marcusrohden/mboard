import { describe, expect, it } from 'vitest';
import type { HerdrAgentStatus } from '../../domain';
import { HerdrStatusReader } from './herdr-statuses';

const IDLE: ReadonlyMap<string, HerdrAgentStatus> = new Map([['s1', 'idle']]);

function reader() {
  let elapsed = 0;
  let calls = 0;
  let answer: () => Promise<ReadonlyMap<string, HerdrAgentStatus>> = async () => IDLE;
  const statusReader = new HerdrStatusReader({
    read: () => {
      calls++;
      return answer();
    },
    elapsed: () => elapsed,
  });
  return {
    statusReader,
    calls: () => calls,
    pass: (ms: number) => {
      elapsed += ms;
    },
    fail: () => {
      answer = async () => Promise.reject(new Error('herdr not answering'));
    },
    recover: () => {
      answer = async () => IDLE;
    },
  };
}

describe('HerdrStatusReader', () => {
  it('says what Herdr says at every poll while it answers', async () => {
    const { statusReader, calls, pass } = reader();
    expect(await statusReader.statuses()).toBe(IDLE);
    pass(1000);
    expect(await statusReader.statuses()).toBe(IDLE);
    expect(calls()).toBe(2);
  });

  it('keeps the last answer for a moment after Herdr fails, then none', async () => {
    const { statusReader, pass, fail } = reader();
    await statusReader.statuses();
    fail();
    pass(1000);
    expect(await statusReader.statuses()).toBe(IDLE);
    pass(3000);
    expect((await statusReader.statuses()).size).toBe(0);
  });

  it('leaves Herdr alone for a while after it fails, then asks again', async () => {
    const { statusReader, calls, pass, fail, recover } = reader();
    fail();
    expect((await statusReader.statuses()).size).toBe(0);
    pass(5000);
    await statusReader.statuses();
    expect(calls()).toBe(1);
    recover();
    pass(5000);
    expect(await statusReader.statuses()).toBe(IDLE);
    expect(calls()).toBe(2);
  });
});
