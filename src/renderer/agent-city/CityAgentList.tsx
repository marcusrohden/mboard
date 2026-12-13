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
  popoverId: string;
  /** The agent whose popover is open, if any. */
  openKey: string | null;
  /** Filled with each entry's button by key, so focus can come back to it when its popover closes. */
  entryRefs: Map<string, HTMLButtonElement>;
  onOpen: (key: string) => void;
  onFocusChange: (key: string | null) => void;
}

/** How a subagent is named in the city: its type and the session it works for. */
export function subagentLabel(subagent: Subagent, session: AgentSession): string {
  return `${subagent.agentType ?? 'Subagent'} of ${sessionName(session)}`;
}

/**
 * Every agent in the city and what it is doing, as buttons that open its popover: how the keyboard and screen
 * readers reach agents the canvas only draws. Hidden until it holds focus, then shown over the city, while the
 * agent in focus is outlined on the street.
 */
export function CityAgentList({
  label,
  sessions,
  popoverId,
  openKey,
  entryRefs,
  onOpen,
  onFocusChange,
}: CityAgentListProps) {
  const entries = sessions.flatMap((session) => [
    {
      key: session.key,
      label: `${sessionName(session)}, ${CITY_STAGE_WORDS[sessionCityStage(session)]}${
        isAwaitingBackground(session) ? ', waiting on background work' : ''
      }`,
    },
    ...session.subagents.flatMap((subagent) => {
      const stage = subagentCityStage(subagent);
      return stage === null
        ? []
        : [
            {
              key: subagentCityKey(session.key, subagent.id),
              label: `${subagentLabel(subagent, session)}, ${CITY_STAGE_WORDS[stage]}`,
            },
          ];
    }),
  ]);

  return (
    <ul className={styles.agentList} aria-label={label}>
      {entries.map((entry) => (
        <li key={entry.key}>
          <button
            ref={(button) => {
              if (button === null) entryRefs.delete(entry.key);
              else entryRefs.set(entry.key, button);
            }}
            type="button"
            className={styles.agentEntry}
            aria-haspopup="dialog"
            aria-expanded={openKey === entry.key}
            aria-controls={openKey === entry.key ? popoverId : undefined}
            onClick={() => onOpen(entry.key)}
            onFocus={() => onFocusChange(entry.key)}
            onBlur={() => onFocusChange(null)}
          >
            {entry.label}
          </button>
        </li>
      ))}
    </ul>
  );
}
