import type { CSSProperties } from 'react';
import {
  isAwaitingBackground,
  sessionCityStage,
  subagentCityKey,
  subagentCityStage,
  type AgentSession,
  type Subagent,
} from '../../domain';
import { sessionName } from '../agent-sessions/agent-session-text';
import { CITY_STAGE_WORDS } from './city-text';
import styles from './AgentsCity.module.css';

interface CityAgentListProps {
  /** The list's name for screen readers, after the scene it lists the agents of. */
  label: string;
  sessions: readonly AgentSession[];
  /** The agent whose chat shows, if any. */
  selectedKey: string | null;
  /** The colour the agent with this key is drawn in. */
  hueOf: (key: string) => string;
  /** The name of the workspace the session with this key belongs to, tagged beside its name (ADR 0057), or `null`. */
  workspaceOf?: (key: string) => string | null;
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
  workspace: string | null;
}

/**
 * Every agent in the city and what it is doing, as a row of name boxes above the scene, each in the agent's colour:
 * clicking one, or choosing it with the keyboard, selects the agent as clicking it in the scene does (ADR 0030). A
 * subagent's box is smaller and follows its session's. A session's box tags the workspace it belongs to (ADR 0057). The
 * agent in focus is outlined in the scene.
 */
export function CityAgentList({
  label,
  sessions,
  hueOf,
  workspaceOf = () => null,
  selectedKey,
  onOpen,
  onFocusChange,
}: CityAgentListProps) {
  const entries = sessions.flatMap((session): AgentEntry[] => {
    const stage = sessionCityStage(session);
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
        workspace: workspaceOf(session.key),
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
                workspace: null,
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
            className={styles.agentEntry}
            data-subagent={entry.isSubagent || undefined}
            style={{ '--agent-hue': entry.hue } as CSSProperties}
            aria-label={entry.label}
            aria-current={selectedKey === entry.key || undefined}
            onClick={() => onOpen(entry.key)}
            onFocus={() => onFocusChange(entry.key)}
            onBlur={() => onFocusChange(null)}
          >
            <span className={styles.agentSwatch} aria-hidden="true" />
            <span className={styles.agentName}>{entry.name}</span>
            {entry.workspace !== null && (
              <span className={styles.agentWorkspace} title={`In the ${entry.workspace} workspace`}>
                {entry.workspace}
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
