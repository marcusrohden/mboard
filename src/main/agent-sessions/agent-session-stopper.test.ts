import { describe, expect, it } from 'vitest';
import { fakeProcesses } from '../test-support/claude-config';
import { AgentSessionStopper, StopMessage, type StopSignal } from './agent-session-stopper';

const RECORDED = 'Sat Dec 12 08:47:14 2026';

function createStopper({
  startTime = RECORDED as string | null,
  exists = true,
  signalError = null as string | null,
} = {}) {
  const signals: { pid: number; signal: StopSignal }[] = [];
  const inspector = fakeProcesses(exists ? { 4242: { startTime } } : {});
  const stopper = new AgentSessionStopper(inspector, (pid, signal) => {
    if (signalError !== null) throw Object.assign(new Error(signalError), { code: signalError });
    signals.push({ pid, signal });
  });
  return { stopper, signals };
}

describe('AgentSessionStopper', () => {
  it('sends SIGTERM to a process whose start time matches its record, and SIGKILL only when forced', async () => {
    const { stopper, signals } = createStopper();
    await expect(stopper.stop({ pid: 4242, procStart: RECORDED }, false)).resolves.toBe('SIGTERM');
    await expect(stopper.stop({ pid: 4242, procStart: RECORDED }, true)).resolves.toBe('SIGKILL');
    expect(signals).toEqual([
      { pid: 4242, signal: 'SIGTERM' },
      { pid: 4242, signal: 'SIGKILL' },
    ]);
  });

  it('refuses a pid macOS gave to another program', async () => {
    const { stopper, signals } = createStopper({ startTime: 'Sat Dec 12 09:30:00 2026' });
    await expect(stopper.stop({ pid: 4242, procStart: RECORDED }, false)).rejects.toThrow(
      StopMessage.otherProgram(4242),
    );
    expect(signals).toEqual([]);
  });

  it.each([
    ['no recorded start time', {}, { pid: 4242, procStart: null }],
    ['a recorded start time that does not parse', {}, { pid: 4242, procStart: 'garbage' }],
    ['an actual start time that does not parse', { startTime: 'garbage' }, { pid: 4242, procStart: RECORDED }],
    ['ps saying nothing about a live pid', { startTime: null }, { pid: 4242, procStart: RECORDED }],
    ['pid 1', {}, { pid: 1, procStart: RECORDED }],
    ['pid 0', {}, { pid: 0, procStart: RECORDED }],
    ['pid -1', {}, { pid: -1, procStart: RECORDED }],
  ] as const)('refuses when it cannot confirm the process: %s', async (_case, options, record) => {
    const { stopper, signals } = createStopper(options);
    await expect(stopper.stop(record, false)).rejects.toThrow("mboard couldn't confirm");
    expect(signals).toEqual([]);
  });

  it('says so when the process is already gone', async () => {
    await expect(
      createStopper({ exists: false }).stopper.stop({ pid: 4242, procStart: RECORDED }, false),
    ).rejects.toThrow(StopMessage.notRunning(4242));
    await expect(
      createStopper({ signalError: 'ESRCH' }).stopper.stop({ pid: 4242, procStart: RECORDED }, false),
    ).rejects.toThrow(StopMessage.notRunning(4242));
  });

  it('says so when it may not signal the process', async () => {
    await expect(
      createStopper({ signalError: 'EPERM' }).stopper.stop({ pid: 4242, procStart: RECORDED }, false),
    ).rejects.toThrow(StopMessage.notAllowed(4242));
  });
});
