import { describe, expect, it } from 'vitest';
import {
  agentSessionState,
  claudeProjectSlug,
  compareAgentSessions,
  compareStartTimes,
  emptyAgentSessionActivity,
  foldAgentSessionActivity,
  isUnusedSpare,
  labelAgentSessions,
  nextProjectFolder,
  oneRecordPerSession,
  subagentState,
  summariseToolInput,
  workingFolder,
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

  it('notes when the latest entry is the interrupt note, until Claude carries on', () => {
    const interrupted = foldAgentSessionActivity(emptyAgentSessionActivity(), [
      toolUse('Read', {}),
      typed([{ type: 'text', text: '[Request interrupted by user for tool use]' }], 1000),
    ]);
    expect(interrupted.interrupted).toBe(true);
    expect(foldAgentSessionActivity(interrupted, [toolUse('Grep', {}, 2000)]).interrupted).toBe(false);
    expect(
      foldAgentSessionActivity(emptyAgentSessionActivity(), [typed('[Request interrupted by user]')]).interrupted,
    ).toBe(true);
  });

  it("keeps the last line Claude wrote since the person's latest prompt, without markdown marks", () => {
    const said = (text: string, offsetMs = 0) => ({
      type: 'assistant',
      timestamp: at(offsetMs),
      message: { model: 'claude-opus-5-5', content: [{ type: 'text', text }] },
    });
    const replied = foldAgentSessionActivity(emptyAgentSessionActivity(), [
      typed('tidy the list'),
      said('I found three points.\n\n- **Shall I add them to the client list?**\n\n', 1000),
      toolUse('Bash', { command: 'ls' }, 2000),
    ]);
    expect(replied.latestReplyLine).toBe('Shall I add them to the client list?');
    const prompted = foldAgentSessionActivity(replied, [typed('yes', 3000)]);
    expect(prompted.latestReplyLine).toBeNull();
    const fromSubagent = foldAgentSessionActivity(prompted, [
      { ...said('a subagent talking', 4000), isSidechain: true },
    ]);
    expect(fromSubagent.latestReplyLine).toBeNull();
  });

  it('forgets what Claude said once its question is answered, and skips error replies and subagents', () => {
    const asked = {
      type: 'assistant',
      timestamp: at(1000),
      message: {
        model: 'claude-opus-5-5',
        content: [
          {
            type: 'tool_use',
            id: 'toolu_q',
            name: 'AskUserQuestion',
            input: { questions: [{ question: 'Which folder?' }] },
          },
        ],
      },
    };
    const answered = foldAgentSessionActivity(emptyAgentSessionActivity(), [
      typed('go'),
      asked,
      typed([{ type: 'tool_result', tool_use_id: 'toolu_q', content: 'src' }], 2000),
    ]);
    expect(answered.latestReplyLine).toBeNull();
    const apiError = {
      type: 'assistant',
      isApiErrorMessage: true,
      message: { model: '<synthetic>', content: [{ type: 'text', text: 'API Error: 529 overloaded' }] },
    };
    const sidechainPrompt = { ...typed('a subagent prompt', 3000), isSidechain: true };
    const kept = foldAgentSessionActivity(emptyAgentSessionActivity(), [typed('go'), asked, apiError, sidechainPrompt]);
    expect(kept.latestReplyLine).toBe('Which folder?');
  });

  it('puts the question Claude asks in place of its text, as what it said last', () => {
    const activity = foldAgentSessionActivity(emptyAgentSessionActivity(), [
      typed('go'),
      {
        type: 'assistant',
        timestamp: at(1000),
        message: {
          model: 'claude-opus-5-5',
          content: [
            { type: 'text', text: 'Before I start:' },
            {
              type: 'tool_use',
              id: 'toolu_q',
              name: 'AskUserQuestion',
              input: { questions: [{ question: 'Which folder?', options: [] }, { question: 'Second?' }] },
            },
          ],
        },
      },
    ]);
    expect(activity.latestReplyLine).toBe('Which folder?');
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

  it('sums up a prompt by what the person wrote, or by what they pasted when they wrote nothing else', () => {
    const withWords = foldAgentSessionActivity(emptyAgentSessionActivity(), [
      typed('see this <pasted_content id="p1">a long log</pasted_content>'),
    ]);
    expect(withWords.lastPrompt).toBe('see this');
    const pastedOnly = foldAgentSessionActivity(emptyAgentSessionActivity(), [
      typed('<pasted_content id="p2">\nsent from mboard\n</pasted_content>'),
    ]);
    expect(pastedOnly.lastPrompt).toBe('sent from mboard');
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

  describe('the question the session asked the person', () => {
    const question = (id: string, offsetMs = 0) => ({
      type: 'assistant',
      timestamp: at(offsetMs),
      message: {
        stop_reason: 'tool_use',
        content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input: {} }],
      },
    });
    const answer = (id: string, offsetMs = 0) =>
      typed([{ type: 'tool_result', tool_use_id: id, content: 'Yes' }], offsetMs);
    const reply = (offsetMs = 0) => ({
      type: 'assistant',
      timestamp: at(offsetMs),
      message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] },
    });
    const asked = foldAgentSessionActivity(emptyAgentSessionActivity(), [question('toolu_q')]);

    it('stays open until it is answered', () => {
      expect(asked.openQuestionId).toBe('toolu_q');
      const otherResult = typed([{ type: 'tool_result', tool_use_id: 'toolu_other', content: 'ok' }], 500);
      expect(foldAgentSessionActivity(asked, [otherResult]).openQuestionId).toBe('toolu_q');
      expect(foldAgentSessionActivity(asked, [answer('toolu_q', 1000)]).openQuestionId).toBeNull();
    });

    it('closes once the turn ends with a reply, though the question was the latest tool call', () => {
      const answered = foldAgentSessionActivity(asked, [answer('toolu_q', 1000), reply(2000)]);
      expect(answered.lastTool).toBe('AskUserQuestion');
      expect(answered.openQuestionId).toBeNull();
    });

    it('closes when the person types something else instead', () => {
      expect(foldAgentSessionActivity(asked, [typed('never mind', 1000)]).openQuestionId).toBeNull();
    });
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

  it("follows Claude's own flag", () => {
    expect(agentSessionState({ status: 'busy' }, quiet, T0)).toBe('working');
    expect(agentSessionState({ status: 'idle' }, quiet, T0)).toBe('idle');
  });

  it('takes Claude Code’s shell status, idle with background shells running, as idle, and guesses at a flag it doesn’t know', () => {
    const recent = { lastEventAt: T0 - 1000, turnEnded: false };
    expect(agentSessionState({ status: 'shell' }, recent, T0)).toBe('idle');
    expect(agentSessionState({ status: 'some-new-flag' }, recent, T0)).toBe('working');
    expect(agentSessionState({ status: 'some-new-flag' }, { ...recent, turnEnded: true }, T0)).toBe('idle');
  });

  it('follows Herdr over Claude Code for a session Herdr runs, and Claude Code when Herdr can’t tell', () => {
    expect(agentSessionState({ status: 'busy' }, quiet, T0, 'idle')).toBe('idle');
    expect(agentSessionState({ status: 'busy' }, quiet, T0, 'done')).toBe('idle');
    expect(agentSessionState({ status: 'idle' }, quiet, T0, 'working')).toBe('working');
    expect(agentSessionState({ status: 'idle' }, quiet, T0, 'blocked')).toBe('working');
    expect(agentSessionState({ status: 'busy' }, quiet, T0, 'unknown')).toBe('working');
    expect(agentSessionState({ status: 'busy' }, quiet, T0, null)).toBe('working');
  });

  it('falls back to recent activity when Claude reports no flag', () => {
    const recent = { lastEventAt: T0 - 1000, turnEnded: false };
    expect(agentSessionState({ status: null }, recent, T0)).toBe('working');
    expect(agentSessionState({ status: null }, { ...recent, turnEnded: true }, T0)).toBe('idle');
    expect(agentSessionState({ status: null }, { ...recent, lastEventAt: T0 - 120_000 }, T0)).toBe('idle');
  });
});

describe('subagentState', () => {
  const base = { finished: false, idleMs: 0, staleMs: 1000 };

  it('covers done, quiet and running', () => {
    expect(subagentState({ ...base, finished: true })).toBe('done');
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
    label: `${state}${startedAt}`,
    record: record({ startedAt, statusUpdatedAt: 0 }),
    state,
    activity: { ...emptyAgentSessionActivity(), lastEventAt },
    projectFolder: null,
    systemPromptHint: null,
    herdrStatus: null,
    subagents: [],
  });

  it('puts working first, then idle, newest started first within each', () => {
    const sorted = [session('idle', 1), session('working', 1), session('idle', 5)].sort(compareAgentSessions);
    expect(sorted.map((one) => one.key)).toEqual(['working1', 'idle5', 'idle1']);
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
});

describe('foldAgentSessionActivity: context and background work', () => {
  const reply = (usage: unknown, content: unknown[] = [], model = 'claude-opus-5-5') => ({
    type: 'assistant',
    timestamp: at(0),
    message: { model, content, usage },
  });
  const toolResult = (toolUseId: string, toolUseResult: unknown, offsetMs = 0) => ({
    type: 'user',
    timestamp: at(offsetMs),
    toolUseResult,
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: 'ok' }] },
  });
  const commandStarted = (toolUseId: string, taskId: string) =>
    toolResult(toolUseId, { stdout: '', backgroundTaskId: taskId, backgroundOutputPath: `/tmp/${taskId}.output` }, 500);
  const agentStarted = (toolUseId: string, agentId: string) =>
    toolResult(toolUseId, { isAsync: true, status: 'async_launched', agentId, outputFile: `/tmp/${agentId}.output` });
  const notice = (toolUseId: string, taskId: string, status = 'completed') =>
    `<task-notification>\n<task-id>${taskId}</task-id>\n<tool-use-id>${toolUseId}</tool-use-id>\n<status>${status}</status>\n</task-notification>`;

  it('keeps the tokens in context at the latest reply', () => {
    const activity = foldAgentSessionActivity(emptyAgentSessionActivity(), [
      reply({
        input_tokens: 2,
        cache_creation_input_tokens: 1000,
        cache_read_input_tokens: 50_000,
        output_tokens: 300,
      }),
      reply({ input_tokens: 1, cache_creation_input_tokens: 500, cache_read_input_tokens: 51_000, output_tokens: 10 }),
    ]);
    expect(activity.contextTokens).toBe(51_501);
  });

  it('ignores replies that record no tokens, such as rate-limit notices, and their model', () => {
    const first = foldAgentSessionActivity(emptyAgentSessionActivity(), [reply({ input_tokens: 10 })]);
    const after = foldAgentSessionActivity(first, [
      reply(undefined),
      reply({ input_tokens: 0, cache_read_input_tokens: 0 }, [], '<synthetic>'),
    ]);
    expect(after).toMatchObject({ contextTokens: 10, model: 'claude-opus-5-5' });
  });

  it('forgets the count at a compaction, until the next reply', () => {
    const first = foldAgentSessionActivity(emptyAgentSessionActivity(), [reply({ input_tokens: 900_000 })]);
    expect(foldAgentSessionActivity(first, [{ type: 'system', subtype: 'compact_boundary' }]).contextTokens).toBeNull();
  });

  it('starts tracking background work from what the tool result reports, however it was asked for', () => {
    const activity = foldAgentSessionActivity(emptyAgentSessionActivity(), [
      commandStarted('toolu_a', 'bwz6'),
      agentStarted('toolu_b', 'afbb'),
      toolResult('toolu_c', { stdout: 'done' }),
    ]);
    expect(activity.backgroundTasks).toEqual([
      { toolUseId: 'toolu_a', taskId: 'bwz6', outputPath: '/tmp/bwz6.output', startedAt: T0 + 500 },
      { toolUseId: 'toolu_b', taskId: 'afbb', outputPath: '/tmp/afbb.output', startedAt: T0 },
    ]);
  });

  it('ends a task on its notice, queued or delivered, and on a TaskStop', () => {
    const started = foldAgentSessionActivity(emptyAgentSessionActivity(), [
      commandStarted('toolu_a', 'ba'),
      commandStarted('toolu_b', 'bb'),
      commandStarted('toolu_c', 'bc'),
    ]);
    const after = foldAgentSessionActivity(started, [
      { type: 'queue-operation', operation: 'enqueue', content: notice('toolu_a', 'ba') },
      { type: 'user', timestamp: at(1000), message: { role: 'user', content: notice('toolu_b', 'bb', 'killed') } },
      reply({ input_tokens: 1 }, [{ type: 'tool_use', id: 'toolu_d', name: 'TaskStop', input: { task_id: 'bc' } }]),
    ]);
    expect(after.backgroundTasks).toEqual([]);
  });

  it('never ends a task because a tool result merely shows a notice', () => {
    const started = foldAgentSessionActivity(emptyAgentSessionActivity(), [commandStarted('toolu_a', 'ba')]);
    const after = foldAgentSessionActivity(started, [
      {
        type: 'user',
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'toolu_x', content: notice('toolu_a', 'ba') }],
        },
      },
    ]);
    expect(after.backgroundTasks).toHaveLength(1);
  });

  it('keeps at most the latest 32 tasks', () => {
    const many = Array.from({ length: 40 }, (_, index) => commandStarted(`toolu_${index}`, `b${index}`));
    const activity = foldAgentSessionActivity(emptyAgentSessionActivity(), many);
    expect(activity.backgroundTasks).toHaveLength(32);
    expect(activity.backgroundTasks[0]?.toolUseId).toBe('toolu_8');
  });
});

describe('the folder Claude works in', () => {
  it('follows the main thread’s latest absolute folder, not a subagent’s nor a relative one', () => {
    const activity = foldAgentSessionActivity(emptyAgentSessionActivity(), [
      { type: 'user', cwd: '/Users/me/Projects', message: { role: 'user', content: 'which project?' } },
      { type: 'user', cwd: '/Users/me/Projects/mboard/src', message: { role: 'user', content: 'mboard' } },
      { type: 'assistant', cwd: 'relative/ignored', message: { model: 'claude-opus-5-5', content: [] } },
      { type: 'assistant', isSidechain: true, cwd: '/elsewhere', message: { model: 'claude-opus-5-5', content: [] } },
    ]);
    expect(activity.cwd).toBe('/Users/me/Projects/mboard/src');
  });
});

describe('nextProjectFolder', () => {
  const projects = '/Users/me/Projects';

  it('takes the repository Claude moved into, at or inside where the session started', () => {
    expect(nextProjectFolder(projects, `${projects}/Personal/mboard`, null)).toBe(`${projects}/Personal/mboard`);
    expect(nextProjectFolder(`${projects}/mboard`, `${projects}/mboard`, null)).toBe(`${projects}/mboard`);
  });

  it('keeps the folder it started in for a repository around it, so one started inside a project keeps its name', () => {
    expect(nextProjectFolder(`${projects}/monorepo/packages/api`, `${projects}/monorepo`, null)).toBeNull();
  });

  it('keeps the project it had for a folder outside any repository or a repository elsewhere', () => {
    expect(nextProjectFolder(projects, null, `${projects}/mboard`)).toBe(`${projects}/mboard`);
    expect(nextProjectFolder(projects, '/Users/me/.claude-personal', `${projects}/mboard`)).toBe(`${projects}/mboard`);
    expect(nextProjectFolder(projects, '/Users/me/ProjectsOld/x', null)).toBeNull();
    expect(nextProjectFolder(null, `${projects}/mboard`, null)).toBeNull();
  });
});

describe('labelAgentSessions', () => {
  const labelled = (...overrides: Partial<AgentSessionRecord>[]) =>
    labelAgentSessions(overrides.map((override) => ({ record: record(override), projectFolder: null }))).map(
      (session) => session.label,
    );

  it('names a session by its project folder', () => {
    expect(labelled({ cwd: '/Users/me/Projects/mboard', name: 'Fix build' })).toEqual(['mboard']);
    expect(labelled({ cwd: '/Users/me/Projects/3D_Models/' })).toEqual(['3D_Models']);
  });

  it('names a session by the project Claude moved into, not the folder it started in', () => {
    const started = record({ cwd: '/Users/me/Projects' });
    const sessions = labelAgentSessions([{ record: started, projectFolder: '/Users/me/Projects/Personal/mboard' }]);
    expect(sessions.map((session) => session.label)).toEqual(['mboard']);
    expect(workingFolder({ record: started, projectFolder: null })).toBe('/Users/me/Projects');
  });

  it("keeps a Claude app session's chat title, since it runs in a scratch folder", () => {
    expect(labelled({ entrypoint: 'claude-desktop', cwd: '/tmp/scratch/abc', name: 'Plan the release' })).toEqual([
      'Plan the release',
    ]);
  });

  it('tells sessions in the same folder apart by the start of their id', () => {
    expect(
      labelled(
        { cwd: '/p/mboard', sessionId: '31721893-0000-0000-0000-000000000000' },
        { cwd: '/p/mboard', sessionId: 'cb20df96-0000-0000-0000-000000000000' },
        { cwd: '/p/rag' },
      ),
    ).toEqual(['mboard #3172', 'mboard #cb20', 'rag']);
  });

  it('tells sessions in the same folder apart by their chat titles when each has its own', () => {
    expect(
      labelled(
        { cwd: '/Users/me/Projects', name: 'Lunch bookings', sessionId: '31721893-0000-0000-0000-000000000000' },
        { cwd: '/Users/me/Projects', name: 'Fix login', sessionId: 'cb20df96-0000-0000-0000-000000000000' },
        { cwd: '/Users/me/Projects', name: null, sessionId: 'aa11bb22-0000-0000-0000-000000000000' },
        { cwd: '/p/rag', name: 'Fix login' },
      ),
    ).toEqual(['Lunch bookings', 'Projects #cb20', 'Projects #aa11', 'rag']);
  });

  it('falls back to the name, then the id, without a folder', () => {
    expect(
      labelled(
        { cwd: null, name: 'Fix build' },
        { cwd: null, name: null, sessionId: 'abcdef12-0000-0000-0000-000000000000' },
      ),
    ).toEqual(['Fix build', 'abcdef12']);
  });
});
