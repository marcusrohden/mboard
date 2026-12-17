import { describe, expect, it } from 'vitest';
import { emptyAgentSessionActivity, type AgentSession, type CityStage, type Subagent } from '../../domain';
import { cityAgentsOf } from './city-agents';
import { ACTIVE_CITY_THEME } from './themes';

function subagent(id: string, state: Subagent['state']): Subagent {
  return {
    id,
    agentType: 'Explore',
    description: null,
    model: null,
    background: true,
    state,
    updatedAt: 0,
    activity: { ...emptyAgentSessionActivity(), lastTool: 'Grep' },
  };
}

const SESSION = {
  key: 'a',
  label: 'Old chore',
  state: 'idle',
  activity: emptyAgentSessionActivity(),
  projectFolder: null,
  systemPromptHint: null,
  herdrStatus: null,
  subagents: [subagent('quiet', 'quiet'), subagent('busy', 'running')],
  record: { sessionId: 'aaaaaaaa', name: 'Old chore', status: 'idle' },
} as unknown as AgentSession;

function stagesWhenSessionIs(stage: CityStage): (CityStage | null)[] {
  return cityAgentsOf([SESSION], ACTIVE_CITY_THEME, new Map(), () => stage).map((agent) => agent.observed);
}

describe('cityAgentsOf', () => {
  it('places each session where it is told, and a quiet drone with its session at the pool', () => {
    expect(stagesWhenSessionIs('inactive')).toEqual(['inactive', 'inactive', 'research']);
    expect(stagesWhenSessionIs('idle')).toEqual(['idle', 'idle', 'research']);
  });
});
