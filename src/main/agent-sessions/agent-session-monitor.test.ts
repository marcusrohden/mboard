import { appendFile, mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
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
  return createMonitorOver(Object.fromEntries(alive.map((pid) => [pid, { startTime: START }])));
}

/** A monitor over processes the test can end by deleting them. */
function createMonitorOver(processes: Record<number, { startTime: string }>) {
  return new AgentSessionMonitor({
    configDirs: async () => [config.root],
    inspector: fakeProcesses(processes),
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
  it('carries the running Docker containers, and none when reading them fails', async () => {
    const container = { id: 'abc123', name: 'postgres', image: 'postgres:16' };
    const withDocker = new AgentSessionMonitor({
      configDirs: async () => [config.root],
      inspector: fakeProcesses({}),
      containers: async () => [container],
      now: () => clock.now,
      elapsed: () => clock.elapsed,
    });
    expect((await withDocker.watch()).containers).toEqual([container]);
    withDocker.unwatch();

    const failing = new AgentSessionMonitor({
      configDirs: async () => [config.root],
      inspector: fakeProcesses({}),
      containers: async () => Promise.reject(new Error('daemon down')),
      now: () => clock.now,
      elapsed: () => clock.elapsed,
    });
    expect((await failing.watch()).containers).toEqual([]);
    failing.unwatch();
  });

  it('takes what Herdr says a session’s agent is doing over Claude Code, and Claude Code when Herdr can’t be asked', async () => {
    await seedBusySession();
    const monitorWith = (herdrStatuses: () => Promise<ReadonlyMap<string, 'idle'>>) =>
      new AgentSessionMonitor({
        configDirs: async () => [config.root],
        inspector: fakeProcesses({ 4242: { startTime: START } }),
        herdrStatuses,
        now: () => clock.now,
        elapsed: () => clock.elapsed,
      });

    const inHerdr = monitorWith(async () => new Map([[SESSION_ID, 'idle' as const]]));
    expect((await inHerdr.watch()).sessions[0]).toMatchObject({ herdrStatus: 'idle', state: 'idle' });
    inHerdr.unwatch();

    const herdrDown = monitorWith(async () => Promise.reject(new Error('herdr not answering')));
    expect((await herdrDown.watch()).sessions[0]).toMatchObject({ herdrStatus: null, state: 'working' });
    herdrDown.unwatch();
  });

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

  it('names a session by the project Claude moves into, and keeps it through subfolders and folders outside any', async () => {
    const top = await mkdtemp(path.join(os.tmpdir(), 'mboard-projects-'));
    try {
      const projects = path.join(top, 'Projects');
      const mboard = path.join(projects, 'mboard');
      await mkdir(path.join(mboard, '.git'), { recursive: true });
      await mkdir(path.join(mboard, 'src'), { recursive: true });
      await mkdir(path.join(top, 'notes'), { recursive: true });
      await config.addSession({ pid: 4242, sessionId: SESSION_ID, cwd: projects, status: 'busy', procStart: START });
      const at = (cwd: string, text: string) => `${JSON.stringify({ ...prompt(text), cwd })}\n`;
      const transcript = await config.writeTranscript(SESSION_ID, [{ ...prompt('which project?'), cwd: projects }]);
      const monitor = createMonitor();
      const label = async () => {
        await monitor.poll();
        return monitor.snapshot().sessions[0]?.label;
      };

      expect(await label()).toBe('Projects');
      await appendFile(transcript, at(mboard, 'mboard'));
      expect(await label()).toBe('mboard');
      await appendFile(transcript, at(path.join(mboard, 'src'), 'look in src'));
      expect(await label()).toBe('mboard');
      await appendFile(transcript, at(path.join(top, 'notes'), 'read the notes'));
      expect(await label()).toBe('mboard');
      expect(monitor.snapshot().sessions[0]?.projectFolder).toBe(mboard);
    } finally {
      await rm(top, { recursive: true, force: true });
    }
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

  it('carries the hint of the system prompt each process started with, read once for each process', async () => {
    await seedBusySession();
    const systemPromptHintOf = vi.fn(async () => 'Use pnpm.');
    const monitor = new AgentSessionMonitor({
      configDirs: async () => [config.root],
      inspector: fakeProcesses({ 4242: { startTime: START } }),
      now: () => clock.now,
      elapsed: () => clock.elapsed,
      systemPromptHintOf,
    });
    await monitor.poll();
    await monitor.poll();
    expect(monitor.snapshot().sessions[0]?.systemPromptHint).toBe('Use pnpm.');
    expect(systemPromptHintOf).toHaveBeenCalledTimes(1);
    expect(systemPromptHintOf).toHaveBeenCalledWith(expect.objectContaining({ pid: 4242 }));
  });

  it('carries no hint when the process’s command line can’t be read', async () => {
    await seedBusySession();
    const monitor = new AgentSessionMonitor({
      configDirs: async () => [config.root],
      inspector: fakeProcesses({ 4242: { startTime: START } }),
      now: () => clock.now,
      elapsed: () => clock.elapsed,
      systemPromptHintOf: async () => {
        throw new Error('ps failed');
      },
    });
    await monitor.poll();
    expect(monitor.snapshot().sessions[0]?.systemPromptHint).toBeNull();
  });

  it('never shows a session whose process is gone, nor reads its transcript', async () => {
    await seedBusySession();
    const monitor = createMonitor([]);
    await monitor.poll();
    expect(monitor.snapshot().sessions).toEqual([]);
    expect(monitor.stats()).toEqual({ sessions: 0, followedFiles: 0 });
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

  it('drops a session on the first poll after its process ends, with everything kept for it, though its record stays', async () => {
    await seedBusySession();
    const processes: Record<number, { startTime: string }> = { 4242: { startTime: START } };
    const monitor = createMonitorOver(processes);
    await monitor.poll();
    expect(monitor.stats().followedFiles).toBeGreaterThan(0);

    delete processes[4242];
    await monitor.poll();
    expect(monitor.snapshot().sessions).toEqual([]);
    expect(monitor.stats()).toEqual({ sessions: 0, followedFiles: 0 });

    await monitor.poll();
    expect(monitor.snapshot().sessions, 'its leftover record must not bring the card back').toEqual([]);
  });

  it('drops a session on the first poll after its record disappears', async () => {
    await seedBusySession();
    const monitor = createMonitor();
    await monitor.poll();
    await rm(path.join(config.root, 'sessions', '4242.json'));
    await monitor.poll();
    expect(monitor.snapshot().sessions).toEqual([]);
    expect(monitor.stats()).toEqual({ sessions: 0, followedFiles: 0 });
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
    await config.addSubagent(SESSION_ID, 'done-new', { agentType: 'Plan', finished: true }, [toolUse('Read', {})], {
      modifiedAt: Date.now() - 60_000,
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
    expect(states).toEqual({ abc: 'running', 'done-new': 'done', stuck: 'quiet' });
  });

  it('counts a subagent the person interrupted as done, and as running again once it carries on', async () => {
    await seedBusySession();
    const interruptNote = {
      type: 'user',
      message: { content: [{ type: 'text', text: '[Request interrupted by user]' }] },
    };
    await config.addSubagent(SESSION_ID, 'stopped', { agentType: 'Plan' }, [toolUse('Read', {}), interruptNote]);
    await config.addSubagent(SESSION_ID, 'resumed', { agentType: 'Plan' }, [
      toolUse('Read', {}),
      interruptNote,
      toolUse('Grep', {}),
    ]);
    const monitor = createMonitor();
    await monitor.poll();
    const states = Object.fromEntries(
      monitor.snapshot().sessions[0]?.subagents.map((subagent) => [subagent.id, subagent.state]) ?? [],
    );
    expect(states).toEqual({ abc: 'running', stopped: 'done', resumed: 'running' });
  });

  it('counts background work until it reports back, or until its output stands still too long', async () => {
    await config.addSession({ pid: 4242, sessionId: SESSION_ID, name: 'Fix build', status: 'idle', procStart: START });
    const output = path.join(config.root, 'build.output');
    await writeFile(output, 'building…');
    await config.writeTranscript(SESSION_ID, [
      {
        type: 'user',
        timestamp: new Date(clock.now).toISOString(),
        toolUseResult: { backgroundTaskId: 'b1', backgroundOutputPath: output },
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'started' }] },
      },
    ]);
    const monitor = createMonitor();
    await monitor.poll();
    expect(monitor.snapshot().sessions[0]?.activity.backgroundTasks).toHaveLength(1);

    clock.now += 20 * 60_000;
    await utimes(output, (clock.now - 60_000) / 1000, (clock.now - 60_000) / 1000);
    await monitor.poll();
    expect(monitor.snapshot().sessions[0]?.activity.backgroundTasks, 'output still changing').toHaveLength(1);

    clock.now += 20 * 60_000;
    await monitor.poll();
    expect(monitor.snapshot().sessions[0]?.activity.backgroundTasks, 'output silent for 20 minutes').toHaveLength(0);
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
