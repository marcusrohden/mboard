import { appendFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createClaudeConfig,
  fakeProcesses,
  prompt,
  toolUse,
  type ClaudeConfigFixture,
} from '../test-support/claude-config';
import { AgentSessionMonitor } from './agent-session-monitor';

const SESSION_ID = '11111111-2222-3333-4444-555555555555';
const START = 'Sat Dec 12 08:00:00 2026';

let config: ClaudeConfigFixture;
let clock: { now: number; elapsed: number };

beforeEach(async () => {
  config = await createClaudeConfig();
  clock = { now: Date.now(), elapsed: 0 };
});

afterEach(() => config.remove());

function createMonitor(alive: readonly number[] = [4242]) {
  return new AgentSessionMonitor({
    configDirs: async () => [config.root],
    inspector: fakeProcesses(Object.fromEntries(alive.map((pid) => [pid, { startTime: START }]))),
    now: () => clock.now,
    elapsed: () => clock.elapsed,
  });
}

async function seedBusySession(): Promise<string> {
  await config.addSession({
    pid: 4242,
    sessionId: SESSION_ID,
    name: 'Fix build',
    cwd: '/Users/me/proj',
    status: 'busy',
    procStart: START,
  });
  const transcript = await config.writeTranscript(SESSION_ID, [
    prompt('fix the build'),
    toolUse('Bash', { description: 'Run tests' }),
  ]);
  await config.addSubagent(SESSION_ID, 'abc', { agentType: 'Explore', description: 'Find callers' }, [
    toolUse('Grep', { pattern: 'foo' }),
  ]);
  return transcript;
}

describe('AgentSessionMonitor', () => {
  it('builds a session with its activity and running subagent', async () => {
    await seedBusySession();
    const monitor = createMonitor();
    await monitor.poll();
    const [session] = monitor.snapshot().sessions;

    expect(session?.record.name).toBe('Fix build');
    expect(session?.state).toBe('working');
    expect(session?.activity).toMatchObject({ lastTool: 'Bash', lastPrompt: 'fix the build' });
    expect(
      session?.subagents.map((subagent) => [subagent.agentType, subagent.state, subagent.activity.lastTool]),
    ).toEqual([['Explore', 'running', 'Grep']]);
  });

  it('picks up appended lines on the next poll, and tells listeners only of changes', async () => {
    const transcript = await seedBusySession();
    const monitor = createMonitor();
    await monitor.poll();
    const listener = vi.fn();
    monitor.onChange(listener);

    await appendFile(transcript, `${JSON.stringify(toolUse('Edit', { file_path: '/x.ts' }))}\n`);
    await monitor.poll();
    expect(monitor.snapshot().sessions[0]?.activity.lastTool).toBe('Edit');
    expect(listener).toHaveBeenCalledOnce();

    await monitor.poll();
    expect(listener).toHaveBeenCalledOnce();
  });

  it('tells listeners again after the heartbeat even when nothing changed, so times move on', async () => {
    await seedBusySession();
    const monitor = createMonitor();
    await monitor.poll();
    const listener = vi.fn();
    monitor.onChange(listener);

    clock.elapsed += 15_000;
    clock.now += 15_000;
    await monitor.poll();
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ now: clock.now }));
  });

  it('shows a dead process as ended, with its subagents stopped', async () => {
    await seedBusySession();
    const monitor = createMonitor([]);
    await monitor.poll();
    const [session] = monitor.snapshot().sessions;
    expect(session?.state).toBe('ended');
    expect(session?.subagents[0]?.state).toBe('stopped');
  });

  it('keeps one session from a stale and a live record of the same id, read once', async () => {
    await seedBusySession();
    await config.addSession({
      pid: 9999,
      sessionId: SESSION_ID,
      name: 'Fix build (resumed)',
      status: 'busy',
      startedAt: 1,
      procStart: START,
    });
    const monitor = createMonitor([9999]);
    await monitor.poll();
    const { sessions } = monitor.snapshot();
    expect(sessions.map((session) => session.record.pid)).toEqual([9999]);
    expect(sessions[0]?.activity.toolCalls).toBe(1);
  });

  it('lets an ended session go after a minute, with everything kept for it, and never brings it back', async () => {
    await seedBusySession();
    const monitor = createMonitor([]);
    await monitor.poll();
    expect(monitor.stats().followedFiles).toBeGreaterThan(0);

    clock.now += 61_000;
    clock.elapsed += 61_000;
    await monitor.poll();
    expect(monitor.snapshot().sessions).toEqual([]);
    expect(monitor.stats()).toEqual({ sessions: 0, followedFiles: 0 });

    clock.now += 5_000;
    clock.elapsed += 5_000;
    await monitor.poll();
    expect(monitor.snapshot().sessions, 'its leftover record must not bring the card back').toEqual([]);
  });

  it('shows a session whose record disappears as ended', async () => {
    await seedBusySession();
    const monitor = createMonitor();
    await monitor.poll();
    await rm(path.join(config.root, 'sessions', '4242.json'));
    await monitor.poll();
    expect(monitor.snapshot().sessions[0]?.state).toBe('ended');
  });

  it('shows a session that has not written a transcript yet, with no activity', async () => {
    await config.addSession({ pid: 4242, sessionId: SESSION_ID, name: 'Fresh', status: 'idle', procStart: START });
    const monitor = createMonitor();
    await monitor.poll();
    expect(monitor.snapshot().sessions[0]).toMatchObject({
      record: { name: 'Fresh' },
      activity: { lastTool: null },
      subagents: [],
    });
  });

  it('lets finished subagents go after the recent window, unfinished ones after the abandoned window', async () => {
    await seedBusySession();
    const old = Date.now() - 15 * 60_000;
    await config.addSubagent(SESSION_ID, 'done-old', { agentType: 'Plan', finished: true }, [toolUse('Read', {})], {
      modifiedAt: old,
    });
    await config.addSubagent(SESSION_ID, 'stuck', { agentType: 'Plan' }, [toolUse('Read', {})], { modifiedAt: old });
    await config.addSubagent(SESSION_ID, 'gone', { agentType: 'Plan' }, [toolUse('Read', {})], {
      modifiedAt: Date.now() - 2 * 3_600_000,
    });
    const monitor = createMonitor();
    await monitor.poll();
    const states = Object.fromEntries(
      monitor.snapshot().sessions[0]?.subagents.map((subagent) => [subagent.id, subagent.state]) ?? [],
    );
    expect(states).toEqual({ abc: 'running', stuck: 'quiet' });
  });

  describe('spare processes the Claude app started ahead of time', () => {
    it('are hidden until they log a prompt or reply after starting', async () => {
      const startedAt = clock.now - 60_000;
      await config.addSession({
        pid: 4242,
        sessionId: SESSION_ID,
        name: 'Old chat',
        status: 'idle',
        spare: true,
        startedAt,
        procStart: START,
      });
      const transcript = await config.writeTranscript(SESSION_ID, [
        prompt('weeks ago', new Date(startedAt - 86_400_000).toISOString()),
        { type: 'session-owner' },
        { type: 'last-prompt', lastPrompt: 'weeks ago' },
      ]);
      const monitor = createMonitor();
      await monitor.poll();
      expect(monitor.snapshot().sessions).toEqual([]);

      await appendFile(transcript, `${JSON.stringify(prompt('start again', new Date(clock.now).toISOString()))}\n`);
      await monitor.poll();
      expect(monitor.snapshot().sessions[0]?.record.name).toBe('Old chat');
    });

    it('show at once while busy', async () => {
      await config.addSession({
        pid: 4242,
        sessionId: SESSION_ID,
        name: 'Adopted',
        status: 'busy',
        spare: true,
        startedAt: clock.now,
        procStart: START,
      });
      const monitor = createMonitor();
      await monitor.poll();
      expect(monitor.snapshot().sessions[0]?.state).toBe('working');
    });

    it('never hide a live session they are attached to', async () => {
      await config.addSession({
        pid: 100,
        sessionId: SESSION_ID,
        name: 'Resumed in a terminal',
        status: 'busy',
        startedAt: clock.now - 600_000,
        procStart: START,
      });
      await config.addSession({
        pid: 200,
        sessionId: SESSION_ID,
        name: 'Spare',
        status: 'idle',
        spare: true,
        startedAt: clock.now - 1000,
        procStart: START,
      });
      const monitor = createMonitor([100, 200]);
      await monitor.poll();
      expect(monitor.snapshot().sessions.map((session) => session.record.pid)).toEqual([100]);
    });
  });

  describe('watching', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('polls while watched and stops once the watch runs out', async () => {
      await seedBusySession();
      const monitor = createMonitor();
      const poll = vi.spyOn(monitor, 'poll');
      await monitor.watch();
      expect(poll).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(3000);
      expect(poll).toHaveBeenCalledTimes(4);

      clock.elapsed += 31_000;
      await vi.advanceTimersByTimeAsync(5000);
      expect(poll).toHaveBeenCalledTimes(4);
    });

    it('stops polling at once when unwatched', async () => {
      await seedBusySession();
      const monitor = createMonitor();
      const poll = vi.spyOn(monitor, 'poll');
      await monitor.watch();
      monitor.unwatch();
      await vi.advanceTimersByTimeAsync(5000);
      expect(poll).toHaveBeenCalledTimes(1);
    });
  });
});
