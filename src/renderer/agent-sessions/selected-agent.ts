import { subagentCityKey, subagentCityStage, type AgentSession, type Subagent } from '../../domain';

/** The agent the person picked: a session, or a still-running subagent of one. */
export type SelectedAgent =
  | { kind: 'session'; session: AgentSession }
  | { kind: 'subagent'; session: AgentSession; subagent: Subagent };

/** The session or still-running subagent with this key: a done subagent has left the city. */
export function findSelectedAgent(sessions: readonly AgentSession[], key: string | null): SelectedAgent | null {
  if (key === null) return null;
  for (const session of sessions) {
    if (session.key === key) return { kind: 'session', session };
    const subagent = session.subagents.find(
      (candidate) => subagentCityKey(session.key, candidate.id) === key && subagentCityStage(candidate) !== null,
    );
    if (subagent !== undefined) return { kind: 'subagent', session, subagent };
  }
  return null;
}
