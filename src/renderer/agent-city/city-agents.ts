import {
  cityHueIndex,
  contextShare,
  isAwaitingBackground,
  sessionCityStage,
  subagentCityKey,
  subagentCityStage,
  type AgentSession,
} from '../../domain';
import { sessionName } from '../agent-sessions/agent-session-text';
import type { CityTheme } from './city-theme';
import type { CityAgent } from './city-walkers';
import { drawableText } from './pixel-font';

/**
 * The agents the city shows for a snapshot: each session, in a colour picked from its key, and each of its
 * subagents as a drone in the same colour. A name the pixel font can't draw falls back to the session id.
 */
export function cityAgentsOf(sessions: readonly AgentSession[], theme: CityTheme): CityAgent[] {
  return sessions.flatMap((session) => {
    const hue = theme.agent.hues[cityHueIndex(session.key, theme.agent.hues.length)] ?? theme.billboard.neon;
    const name = sessionName(session);
    const sessionAgent: CityAgent = {
      key: session.key,
      kind: 'session',
      sessionKey: session.key,
      name: drawableText(name).trim() === '' ? session.record.sessionId.slice(0, 8) : name,
      hue,
      observed: sessionCityStage(session),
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
        observed: subagentCityStage(subagent),
        context: contextShare(subagent.activity),
        isAwaitingBackground: false,
      }),
    );
    return [sessionAgent, ...drones];
  });
}
