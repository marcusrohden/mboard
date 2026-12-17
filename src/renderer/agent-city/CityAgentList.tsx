import type { CSSProperties } from 'react';
import {
  isAwaitingBackground,
  subagentCityKey,
  subagentCityStage,
  type AgentSession,
  type CityStage,
  type Subagent,
} from '../../domain';
import { sessionName } from '../agent-sessions/agent-session-text';
import { OPEN_AGENT_RING } from '../agent-sessions/agent-layout';
import { CITY_STAGE_WORDS } from './city-text';
import styles from './AgentsCity.module.css';

interface CityAgentListProps {
  /** The list's name for screen readers, after the scene it lists the agents of. */
  label: string;
  sessions: readonly AgentSession[];
  /** What each session is doing, as the scene places it. */
  stageOf: (session: AgentSession) => CityStage;
  /** The key of the open agent's own box: a subagent's where one was picked, else its session's, or `null`. */
  openKey: string | null;
  /** The colour the agent with this key is drawn in. */
  hueOf: (key: string) => string;
  /** The name of the profile the session with this key belongs to, tagged beside its name (ADR 0061), or `null`. */
  profileOf?: (key: string) => string | null;
  onOpen: (key: string) => void;
  onFocusChange: (key: string | null) => void;
}

/** How a subagent is named in the city: its type and the session it works for. */
export function subagentLabel(subagent: Subagent, session: AgentSession): string {
  return `${subagent.agentType ?? 'Subagent'} of ${sessionName(session)}`;
}

/** One agent's name box: its key, its words for screen readers, its name and stage as shown, and its colour. */
interface AgentEntry {
  key: string;
  label: string;
  name: string;
  stage: string;
  hue: string;
  isSubagent: boolean;
  profile: string | null;
}

/**
 * Every agent in the city and what it is doing, as a row of name boxes above the scene, each in the agent's colour:
 * clicking one, or choosing it with the keyboard, selects the agent as clicking it in the scene does (ADR 0030). A
 * subagent's box is smaller and follows its session's. A session's box tags the profile it belongs to (ADR 0061).
 * The agent in focus is outlined in the scene, and the open agent's box is ringed in its colour.
 */
export function CityAgentList({
  label,
  sessions,
  stageOf,
  hueOf,
  profileOf = () => null,
  openKey,
  onOpen,
  onFocusChange,
}: CityAgentListProps) {
  const entries = sessions.flatMap((session): AgentEntry[] => {
    const stage = stageOf(session);
    const hue = hueOf(session.key);
    return [
      {
        key: session.key,
        label: `${sessionName(session)}, ${CITY_STAGE_WORDS[stage]}${
          isAwaitingBackground(session) ? ', waiting on background work' : ''
        }`,
        name: sessionName(session),
        stage: CITY_STAGE_WORDS[stage],
        hue,
        isSubagent: false,
        profile: profileOf(session.key),
      },
      ...session.subagents.flatMap((subagent): AgentEntry[] => {
        const subagentStage = subagentCityStage(subagent);
        return subagentStage === null
          ? []
          : [
              {
                key: subagentCityKey(session.key, subagent.id),
                label: `${subagentLabel(subagent, session)}, ${CITY_STAGE_WORDS[subagentStage]}`,
                name: subagent.agentType ?? 'Subagent',
                stage: CITY_STAGE_WORDS[subagentStage],
                hue,
                isSubagent: true,
                profile: null,
              },
            ];
      }),
    ];
  });

  return (
    <ul className={styles.agentList} aria-label={label}>
      {entries.map((entry) => (
        <li key={entry.key}>
          <button
            type="button"
            className={`${styles.agentEntry} ${OPEN_AGENT_RING}`}
            data-subagent={entry.isSubagent || undefined}
            style={{ '--agent-hue': entry.hue } as CSSProperties}
            aria-label={entry.label}
            aria-current={openKey === entry.key || undefined}
            onClick={() => onOpen(entry.key)}
            onFocus={() => onFocusChange(entry.key)}
            onBlur={() => onFocusChange(null)}
          >
            <span className={styles.agentSwatch} aria-hidden="true" />
            <span className={styles.agentName}>{entry.name}</span>
            {entry.profile !== null && (
              <span className={styles.agentProfile} title={`In the ${entry.profile} profile`}>
                {entry.profile}
              </span>
            )}
            <span className={styles.agentStage} aria-hidden="true">
              {entry.stage}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
