import { describe, expect, it } from 'vitest';
import {
  CITY_STAGE_DWELL_MS,
  agentsWaitingOnYou,
  assignCityColours,
  cityHueIndex,
  hasRunningSubagent,
  isAwaitingBackground,
  sessionCityStage,
  sessionStage,
  settleCityStage,
  subagentCityKey,
  subagentCityStage,
  type SettledStage,
} from './agentCity';
import type { HerdrAgentStatus } from './agentChat';
import { emptyAgentSessionActivity, type Subagent, type SubagentState } from './agentSessions';

const T0 = 1_000_000;

function session(
  lastTool: string | null,
  {
    state = 'working',
    status = 'busy' as string | null,
    subagents = [] as SubagentState[],
    background = true,
    herdrStatus = null as HerdrAgentStatus | null,
  } = {},
) {
  return {
    state: state as 'working' | 'idle',
    herdrStatus,
    record: { status } as never,
    activity: { ...emptyAgentSessionActivity(), lastTool },
    subagents: subagents.map((subagentState) => ({ state: subagentState, background }) as Subagent),
  };
}

const settled = (stage: SettledStage['stage']): SettledStage => ({ stage, pending: null, pendingSince: null });

describe('sessionCityStage', () => {
  it.each([
    ['Read', 'research'],
    ['WebSearch', 'research'],
    ['Bash', 'execute'],
    ['Edit', 'execute'],
    ['Agent', 'delegate'],
    ['TodoWrite', 'plan'],
    ['SomeNewTool', 'plan'],
    [null, 'plan'],
    ['AskUserQuestion', 'plan'],
  ])('puts a working session whose latest tool is %s in %s', (tool, stage) => {
    expect(sessionCityStage(session(tool))).toBe(stage);
  });

  it('sends a session with a question open to the person', () => {
    const asking = session('AskUserQuestion');
    expect(sessionCityStage({ ...asking, activity: { ...asking.activity, openQuestionId: 'toolu_q' } })).toBe(
      'waiting',
    );
  });

  it('sends an idle session whose question was answered to idle, not to the person', () => {
    expect(sessionCityStage(session('AskUserQuestion', { state: 'idle', status: 'idle' }))).toBe('idle');
  });

  it('sends a session Claude Code says is waiting to the person, whatever its tool', () => {
    expect(sessionCityStage(session('Bash', { status: 'waiting' }))).toBe('waiting');
  });

  it('sends an idle session waiting on its own background work on a break, its work shown apart', () => {
    const waitingOnBuild = {
      state: 'idle' as const,
      herdrStatus: null,
      subagents: [],
      record: { status: 'shell' } as never,
      activity: {
        ...emptyAgentSessionActivity(),
        lastTool: 'Bash',
        backgroundTasks: [{ toolUseId: 'toolu_1', taskId: 'b1', outputPath: null, startedAt: 0 }],
      },
    };
    expect(isAwaitingBackground(waitingOnBuild)).toBe(true);
    expect(sessionCityStage(waitingOnBuild)).toBe('idle');
    expect(isAwaitingBackground({ ...waitingOnBuild, record: { status: 'waiting' } as never })).toBe(false);
    expect(isAwaitingBackground({ ...waitingOnBuild, state: 'working' as const })).toBe(false);
  });

  describe('a session Herdr runs, by what Herdr says, as its sidebar shows it', () => {
    it('is idle when Herdr says idle or done, whatever runs for it', () => {
      for (const herdrStatus of ['idle', 'done'] as const) {
        const resting = session('Agent', { state: 'idle', status: 'shell', subagents: ['running'], herdrStatus });
        expect(sessionCityStage(resting)).toBe('idle');
      }
    });

    it('waits on the person when Herdr says blocked, and not when Claude Code alone says waiting', () => {
      expect(sessionCityStage(session('Bash', { status: 'busy', herdrStatus: 'blocked' }))).toBe('waiting');
      expect(sessionCityStage(session('Bash', { state: 'idle', status: 'waiting', herdrStatus: 'idle' }))).toBe('idle');
    });

    it('goes by its own tool while Herdr says working', () => {
      expect(sessionCityStage(session('Read', { herdrStatus: 'working' }))).toBe('research');
    });

    it('waits on an unanswered question only while Herdr says working, not idle or done', () => {
      const asking = session('AskUserQuestion', { herdrStatus: 'working' });
      const withQuestion = (herdrStatus: HerdrAgentStatus, state: 'working' | 'idle') => ({
        ...asking,
        state,
        herdrStatus,
        activity: { ...asking.activity, openQuestionId: 'toolu_q' },
      });
      expect(sessionCityStage(withQuestion('working', 'working'))).toBe('waiting');
      expect(sessionCityStage(withQuestion('idle', 'idle'))).toBe('idle');
      expect(sessionCityStage(withQuestion('done', 'idle'))).toBe('idle');
    });

    it('shows background work beside the stage when Herdr says idle, whatever Claude Code’s file says', () => {
      const idleWithServers = {
        state: 'idle' as const,
        herdrStatus: 'idle' as const,
        subagents: [],
        record: { status: 'waiting' } as never,
        activity: {
          ...emptyAgentSessionActivity(),
          backgroundTasks: [{ toolUseId: 'toolu_1', taskId: 'b1', outputPath: null, startedAt: 0 }],
        },
      };
      expect(isAwaitingBackground(idleWithServers)).toBe(true);
    });

    it('goes by Claude Code when Herdr can’t tell', () => {
      expect(sessionCityStage(session('Bash', { status: 'waiting', herdrStatus: 'unknown' }))).toBe('waiting');
    });
  });

  it('sends an idle session on a break', () => {
    expect(sessionCityStage(session('Bash', { state: 'idle', status: 'idle' }))).toBe('idle');
  });

  it('keeps an idle session orchestrating while a subagent it started still runs', () => {
    const orchestrating = session('Agent', { state: 'idle', status: 'idle', subagents: ['done', 'running'] });
    expect(hasRunningSubagent(orchestrating)).toBe(true);
    expect(sessionCityStage(orchestrating)).toBe('delegate');
    expect(sessionCityStage({ ...orchestrating, activity: { ...orchestrating.activity, lastTool: 'Read' } })).toBe(
      'delegate',
    );
  });

  it('counts a foreground subagent only while Claude Code does not call the session idle', () => {
    const foreground = { subagents: ['running'] as SubagentState[], background: false };
    expect(sessionCityStage(session('Agent', { state: 'idle', status: 'idle', ...foreground }))).toBe('idle');
    expect(sessionCityStage(session('Agent', { state: 'idle', status: null, ...foreground }))).toBe('delegate');
  });

  it('sends an idle session on a break once its subagents are done or quiet', () => {
    expect(sessionCityStage(session('Agent', { state: 'idle', status: 'idle', subagents: ['done', 'quiet'] }))).toBe(
      'idle',
    );
  });

  it('sends a session waiting on the person there even while a subagent runs', () => {
    expect(sessionCityStage(session('Agent', { state: 'idle', status: 'waiting', subagents: ['running'] }))).toBe(
      'waiting',
    );
  });

  it('follows a working session by its own tool while a subagent runs', () => {
    expect(sessionCityStage(session('Edit', { subagents: ['running'] }))).toBe('execute');
  });
});

describe('subagentCityStage', () => {
  const activity = (lastTool: string | null) => ({ ...emptyAgentSessionActivity(), lastTool });

  it('follows a running subagent by its tool, researching when it has none', () => {
    expect(subagentCityStage({ state: 'running', activity: activity('Edit') })).toBe('execute');
    expect(subagentCityStage({ state: 'running', activity: activity(null) })).toBe('research');
  });

  it('sends a quiet subagent on a break and lets a done one leave', () => {
    expect(subagentCityStage({ state: 'quiet', activity: activity('Edit') })).toBe('idle');
    expect(subagentCityStage({ state: 'done', activity: activity('Edit') })).toBeNull();
  });
});

describe('settleCityStage', () => {
  it('waits for a new stage to hold before moving', () => {
    const first = settleCityStage(settled('research'), 'execute', T0);
    expect(first).toEqual({ stage: 'research', pending: 'execute', pendingSince: T0 });
    expect(settleCityStage(first, 'execute', T0 + CITY_STAGE_DWELL_MS - 1).stage).toBe('research');
    expect(settleCityStage(first, 'execute', T0 + CITY_STAGE_DWELL_MS)).toEqual(settled('execute'));
  });

  it('keeps counting while the agent flits between other stages, then goes to the latest', () => {
    const first = settleCityStage(settled('plan'), 'research', T0);
    const second = settleCityStage(first, 'execute', T0 + 1500);
    expect(second).toEqual({ stage: 'plan', pending: 'execute', pendingSince: T0 });
    const third = settleCityStage(second, 'research', T0 + 3000);
    expect(settleCityStage(third, 'execute', T0 + CITY_STAGE_DWELL_MS)).toEqual(settled('execute'));
  });

  it('cancels the move when the agent comes back to its stage', () => {
    const first = settleCityStage(settled('research'), 'execute', T0);
    expect(settleCityStage(first, 'research', T0 + 3500)).toEqual(settled('research'));
  });

  it('goes to and leaves waiting and idle at once', () => {
    expect(settleCityStage(settled('execute'), 'waiting', T0)).toEqual(settled('waiting'));
    expect(settleCityStage(settled('execute'), 'idle', T0)).toEqual(settled('idle'));
    expect(settleCityStage(settled('waiting'), 'execute', T0)).toEqual(settled('execute'));
    expect(settleCityStage(settled('idle'), 'research', T0)).toEqual(settled('research'));
  });
});

describe('keys and colours', () => {
  it('names a subagent under its session', () => {
    expect(subagentCityKey('/u/.claude:abc', 'a1')).toBe('/u/.claude:abc/a1');
  });

  it('picks the same colour for a key every time, within range', () => {
    const keys = ['a', 'b', '/Users/me/.claude:11111111', 'x/y'];
    for (const key of keys) {
      expect(cityHueIndex(key, 7)).toBe(cityHueIndex(key, 7));
      expect(cityHueIndex(key, 7)).toBeGreaterThanOrEqual(0);
      expect(cityHueIndex(key, 7)).toBeLessThan(7);
    }
  });
});

describe('agentsWaitingOnYou', () => {
  it('counts the sessions waiting on the person, and no others', () => {
    const asking = session('AskUserQuestion');
    expect(
      agentsWaitingOnYou([
        session('Bash'),
        session('Bash', { status: 'waiting' }),
        { ...asking, activity: { ...asking.activity, openQuestionId: 'toolu_q' } },
        session('AskUserQuestion', { state: 'idle', status: 'idle' }),
      ]),
    ).toBe(2);
    expect(agentsWaitingOnYou([])).toBe(0);
  });
});

describe('assignCityColours', () => {
  it('gives every session running at once its own colour, past the palette once it is full', () => {
    const keys = Array.from({ length: 10 }, (_, index) => `session-${index}`);
    const colours = assignCityColours(keys, new Map(), 7);
    expect(new Set(colours.values()).size).toBe(10);
    expect([...colours.values()].filter((colour) => colour < 7)).toHaveLength(7);
  });

  it('keeps a session’s colour while it runs, and gives an ended one’s colour to the next', () => {
    const first = assignCityColours(['a', 'b', 'c'], new Map(), 3);
    const afterEnd = assignCityColours(['a', 'c', 'd'], first, 3);
    expect(afterEnd.get('a')).toBe(first.get('a'));
    expect(afterEnd.get('c')).toBe(first.get('c'));
    expect(afterEnd.get('d')).toBe(first.get('b'));
  });

  it('starts from the colour a key hashes to when it is free, so colours stay steady across launches', () => {
    expect(assignCityColours(['solo'], new Map(), 7).get('solo')).toBe(cityHueIndex('solo', 7));
  });
});

describe('an agent idle past the limit', () => {
  const HOUR = 3_600_000;
  const NOW = 100 * HOUR;
  function idleFor(ms: number | null, overrides: { startedAt?: number | null; status?: string } = {}) {
    const base = session(null, { state: 'idle', status: overrides.status ?? 'idle' });
    return {
      ...base,
      record: {
        status: overrides.status ?? 'idle',
        startedAt: 'startedAt' in overrides ? overrides.startedAt : NOW - 10 * HOUR,
      } as never,
      activity: { ...base.activity, lastEventAt: ms === null ? null : NOW - ms },
    };
  }

  it('is not active once it has been idle for the limit, counting from its last transcript event', () => {
    expect(sessionStage(idleFor(8 * HOUR), NOW, 8 * HOUR)).toBe('inactive');
    expect(sessionStage(idleFor(8 * HOUR - 1), NOW, 8 * HOUR)).toBe('idle');
  });

  it('counts from when it started when its transcript has no event yet', () => {
    expect(sessionStage(idleFor(null, { startedAt: NOW - 3 * HOUR }), NOW, 2 * HOUR)).toBe('inactive');
    expect(sessionStage(idleFor(null, { startedAt: null }), NOW, 2 * HOUR)).toBe('idle');
  });

  it('counts from when it started when it was resumed on an older transcript', () => {
    expect(sessionStage(idleFor(30 * HOUR, { startedAt: NOW - HOUR }), NOW, 8 * HOUR)).toBe('idle');
    expect(sessionStage(idleFor(30 * HOUR, { startedAt: NOW - 9 * HOUR }), NOW, 8 * HOUR)).toBe('inactive');
  });

  it('stays idle with no limit, and only an idle agent can be not active', () => {
    expect(sessionStage(idleFor(30 * HOUR), NOW, null)).toBe('idle');
    expect(sessionStage(idleFor(30 * HOUR, { status: 'waiting' }), NOW, HOUR)).toBe('waiting');
    const working = { ...session('Bash'), record: { status: 'busy', startedAt: 0 } as never };
    expect(sessionStage(working, NOW, HOUR)).toBe('execute');
  });

  it('moves to and from not active at once', () => {
    expect(settleCityStage(settled('idle'), 'inactive', T0)).toEqual(settled('inactive'));
    expect(settleCityStage(settled('inactive'), 'execute', T0)).toEqual(settled('execute'));
  });
});
