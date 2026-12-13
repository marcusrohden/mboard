import { describe, expect, it } from 'vitest';
import {
  agentSessionState,
  claudeAppSessionLink,
  claudeProjectSlug,
  compareAgentSessions,
  compareStartTimes,
  emptyAgentSessionActivity,
  foldAgentSessionActivity,
  isAgentSessionId,
  isUnusedSpare,
  oneRecordPerSession,
  subagentState,
  summariseToolInput,
  type AgentSession,
  type AgentSessionRecord,
} from './agentSessions';

const T0 = Date.parse('2026-12-12T08:00:00.000Z');
const at = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();

const toolUse = (name: string, input: unknown, offsetMs = 0) => ({
  type: 'assistant',
  timestamp: at(offsetMs),
  message: { model: 'claude-opus-5-5', content: [{ type: 'tool_use', name, input }] },
});

const typed = (content: unknown, offsetMs = 0) => ({ type: 'user', timestamp: at(offsetMs), message: { content } });

function record(overrides: Partial<AgentSessionRecord> = {}): AgentSessionRecord {
  return {
    configDir: '/Users/me/.claude',
    pid: 4242,
    sessionId: '11111111-2222-3333-4444-555555555555',
    name: 'Fix build',
    cwd: '/Users/me/proj',
    status: 'idle',
    entrypoint: 'cli',
    procStart: 'Sat Dec 12 08:00:00 2026',
    startedAt: T0,
    statusUpdatedAt: T0,
    hostSessionId: null,
    spare: false,
    alive: true,
    ...overrides,
  };
}

describe('foldAgentSessionActivity', () => {
  it('keeps the latest tool call, its summary, the model and the prompt', () => {
    const activity = foldAgentSessionActivity(emptyAgentSessionActivity(), [
      typed('fix the build'),
      toolUse('Bash', { description: 'Run tests', command: 'npm test' }, 1000),
      toolUse('Edit', { file_path: '/x.ts' }, 2000),
    ]);
    expect(activity).toMatchObject({
      lastTool: 'Edit',
      lastToolSummary: '/x.ts',
      lastPrompt: 'fix the build',
      model: 'claude-opus-5-5',
      lastEventAt: T0 + 2000,
      toolCalls: 2,
    });
  });

  it('never changes the activity it folds into', () => {
    const before = emptyAgentSessionActivity();
    foldAgentSessionActivity(before, [toolUse('Bash', {})]);
    expect(before).toEqual(emptyAgentSessionActivity());
  });

  it('drops the blocks the harness adds, but keeps angle brackets the person typed', () => {
    const activity = foldAgentSessionActivity(emptyAgentSessionActivity(), [
      typed('<system-reminder>ignore me</system-reminder>use Map<string, number> here'),
    ]);
    expect(activity.lastPrompt).toBe('use Map<string, number> here');
  });

  it('does not count tool results or meta entries as prompts', () => {
    const activity = foldAgentSessionActivity(emptyAgentSessionActivity(), [
      typed('real prompt'),
      typed([{ type: 'tool_result', content: 'ok' }], 1000),
      { ...typed('injected'), isMeta: true },
    ]);
    expect(activity.lastPrompt).toBe('real prompt');
  });

  it('marks a finished turn, and a new prompt starts the next', () => {
    const ended = foldAgentSessionActivity(emptyAgentSessionActivity(), [
      { type: 'assistant', timestamp: at(0), message: { stop_reason: 'end_turn', content: [] } },
    ]);
    expect(ended.turnEnded).toBe(true);
    expect(foldAgentSessionActivity(ended, [typed('again', 1000)]).turnEnded).toBe(false);
  });

  it('skips entries it cannot read', () => {
    const activity = foldAgentSessionActivity(emptyAgentSessionActivity(), [null, 'text', 42, { type: 'cost-state' }]);
    expect(activity).toEqual(emptyAgentSessionActivity());
  });

  it('truncates long prompts to one line', () => {
    const activity = foldAgentSessionActivity(emptyAgentSessionActivity(), [typed(`a\n${'b'.repeat(300)}`)]);
    expect(activity.lastPrompt).toHaveLength(140);
    expect(activity.lastPrompt?.endsWith('…')).toBe(true);
    expect(activity.lastPrompt).not.toContain('\n');
  });
});

describe('summariseToolInput', () => {
  it('prefers the description, then the most telling field', () => {
    expect(summariseToolInput({ command: 'ls', description: 'List files' })).toBe('List files');
    expect(summariseToolInput({ pattern: 'foo', other: 1 })).toBe('foo');
    expect(summariseToolInput({ other: 1 })).toBeNull();
    expect(summariseToolInput('text')).toBeNull();
  });
});

describe('agentSessionState', () => {
  const quiet = emptyAgentSessionActivity();

  it("follows Claude's own flag, and ends with the process", () => {
    expect(agentSessionState({ alive: true, status: 'busy' }, quiet, T0)).toBe('working');
    expect(agentSessionState({ alive: true, status: 'idle' }, quiet, T0)).toBe('idle');
    expect(agentSessionState({ alive: false, status: 'busy' }, quiet, T0)).toBe('ended');
  });

  it('falls back to recent activity when Claude reports no flag', () => {
    const recent = { lastEventAt: T0 - 1000, turnEnded: false };
    expect(agentSessionState({ alive: true, status: null }, recent, T0)).toBe('working');
    expect(agentSessionState({ alive: true, status: null }, { ...recent, turnEnded: true }, T0)).toBe('idle');
    expect(agentSessionState({ alive: true, status: null }, { ...recent, lastEventAt: T0 - 120_000 }, T0)).toBe('idle');
  });
});

describe('subagentState', () => {
  const base = { finished: false, parentAlive: true, idleMs: 0, staleMs: 1000 };

  it('covers done, stopped, quiet and running', () => {
    expect(subagentState({ ...base, finished: true })).toBe('done');
    expect(subagentState({ ...base, parentAlive: false })).toBe('stopped');
    expect(subagentState({ ...base, idleMs: 5000 })).toBe('quiet');
    expect(subagentState(base)).toBe('running');
  });
});

describe('isUnusedSpare', () => {
  const spare = record({ spare: true, startedAt: T0 });

  it('hides a spare until it is busy or logs a prompt or reply after it started', () => {
    expect(
      isUnusedSpare({ record: spare, activity: { ...emptyAgentSessionActivity(), lastEventAt: T0 - 86_400_000 } }),
    ).toBe(true);
    expect(isUnusedSpare({ record: spare, activity: { ...emptyAgentSessionActivity(), lastEventAt: T0 + 1000 } })).toBe(
      false,
    );
    expect(isUnusedSpare({ record: { ...spare, status: 'busy' }, activity: emptyAgentSessionActivity() })).toBe(false);
  });

  it('never hides a process that is not a spare', () => {
    expect(isUnusedSpare({ record: record(), activity: emptyAgentSessionActivity() })).toBe(false);
  });
});

describe('oneRecordPerSession', () => {
  it('prefers a live record, then a real process over a spare, then the newest', () => {
    const dead = record({ pid: 1, alive: false, startedAt: T0 + 5000 });
    const real = record({ pid: 2, startedAt: T0 });
    const spare = record({ pid: 3, spare: true, startedAt: T0 + 1000 });
    expect(oneRecordPerSession([dead, spare, real]).map((kept) => kept.pid)).toEqual([2]);
    expect(
      oneRecordPerSession([record({ pid: 4 }), record({ pid: 5, startedAt: T0 + 1 })]).map((kept) => kept.pid),
    ).toEqual([5]);
  });

  it('keeps sessions from different config folders apart', () => {
    expect(oneRecordPerSession([record(), record({ configDir: '/Users/me/.claude-work' })])).toHaveLength(2);
  });
});

describe('compareAgentSessions', () => {
  const session = (state: AgentSession['state'], startedAt: number, lastEventAt = 0): AgentSession => ({
    key: `${state}${startedAt}`,
    record: record({ startedAt, statusUpdatedAt: 0 }),
    state,
    endedAt: null,
    activity: { ...emptyAgentSessionActivity(), lastEventAt },
    subagents: [],
  });

  it('puts working first, then idle, then ended, newest started first within each', () => {
    const sorted = [session('ended', 9), session('idle', 1), session('working', 1), session('idle', 5)].sort(
      compareAgentSessions,
    );
    expect(sorted.map((one) => one.key)).toEqual(['working1', 'idle5', 'idle1', 'ended9']);
  });

  it('keeps cards in place when only their activity changes', () => {
    const older = session('working', 1, T0 + 5000);
    const newer = session('working', 2, T0);
    expect([older, newer].sort(compareAgentSessions).map((one) => one.key)).toEqual(['working2', 'working1']);
  });
});

describe('compareStartTimes', () => {
  it('matches the same second read as UTC or local time, ignoring spacing', () => {
    const instant = new Date(Date.UTC(2026, 11, 12, 8, 47, 14));
    const local = instant.toString().split(' ').slice(0, 5).join(' ');
    expect(compareStartTimes('Sat Dec 12 08:47:14 2026', 'Sat Dec 12  08:47:14 2026')).toBe(true);
    expect(compareStartTimes('Sat Dec 12 08:47:14 2026', local)).toBe(true);
    expect(compareStartTimes('Sat Dec 12 09:47:14 2026', 'Sat Dec 12 08:47:14 2026')).toBe(false);
  });

  it('reports a time it cannot read as unknown', () => {
    expect(compareStartTimes('garbage', 'Sat Dec 12 08:47:14 2026')).toBeNull();
    expect(compareStartTimes('Sat Dec 12 08:47:14 2026', 'garbage')).toBeNull();
  });
});

describe('names and links', () => {
  it('slugs a project folder the way Claude Code does', () => {
    expect(claudeProjectSlug('/Users/me/Library/Application Support/x_y.z')).toBe(
      '-Users-me-Library-Application-Support-x-y-z',
    );
  });

  it('accepts only UUID session ids', () => {
    expect(isAgentSessionId('11111111-2222-3333-4444-555555555555')).toBe(true);
    expect(isAgentSessionId('x; rm -rf ~')).toBe(false);
  });

  it('links to a session in the Claude app only for an id the app gave it', () => {
    expect(claudeAppSessionLink('local_c0a9deb8-c369-4578-bcd0-b917e58a477a')).toBe(
      'claude://claude.ai/epitaxy/local_c0a9deb8-c369-4578-bcd0-b917e58a477a',
    );
    expect(claudeAppSessionLink('local_../../evil')).toBeNull();
    expect(claudeAppSessionLink(null)).toBeNull();
  });
});
