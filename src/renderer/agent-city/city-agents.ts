import {
  contextShare,
  isAwaitingBackground,
  subagentCityKey,
  subagentCityStage,
  type AgentSession,
  type CityStage,
} from '../../domain';
import { sessionName } from '../agent-sessions/agent-session-text';
import type { CityTheme } from './city-theme';
import { agentHue } from './colour';
import type { CityAgent } from './city-walkers';
import { drawableText } from './pixel-font';

/** Where a drone goes: where it works, or to the pool with its session when it is quiet there. */
function droneStage(own: CityStage | null, sessionStage: CityStage): CityStage | null {
  return own === 'idle' && sessionStage === 'inactive' ? 'inactive' : own;
}

/**
 * The agents the city shows for a snapshot: each session, in the colour `colours` gave it (see `assignCityColours`),
 * and each of its subagents as a drone in the same colour, each session where `stageOf` places it. A quiet subagent
 * of a session not active follows it to the pool. A name the pixel font can't draw falls back to the session id.
 */
export function cityAgentsOf(
  sessions: readonly AgentSession[],
  theme: CityTheme,
  colours: ReadonlyMap<string, number>,
  stageOf: (session: AgentSession) => CityStage,
): CityAgent[] {
  return sessions.flatMap((session) => {
    const hue = agentHue(theme.agent.hues, colours.get(session.key) ?? 0) ?? theme.billboard.neon;
    const name = sessionName(session);
    const sessionStage = stageOf(session);
    const sessionAgent: CityAgent = {
      key: session.key,
      kind: 'session',
      sessionKey: session.key,
      name: drawableText(name).trim() === '' ? session.record.sessionId.slice(0, 8) : name,
      hue,
      observed: sessionStage,
      context: contextShare(session.activity),
      isAwaitingBackground: isAwaitingBackground(session),
    };
    const drones = session.subagents.map(
      (subagent): CityAgent => ({
        key: subagentCityKey(session.key, subagent.id),
        kind: 'subagent',
        sessionKey: session.key,
        name: subagent.agentType ?? 'agent',
        hue,
        observed: droneStage(subagentCityStage(subagent), sessionStage),
        context: contextShare(subagent.activity),
        isAwaitingBackground: false,
      }),
    );
    return [sessionAgent, ...drones];
  });
}
