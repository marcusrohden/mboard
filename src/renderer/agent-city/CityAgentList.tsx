import type { CSSProperties, RefObject } from 'react';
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
  /** The colour the agent with this key is drawn in. */
  hueOf: (key: string) => string;
  /** Filled with each entry's button by key, so focus can come back to it when its popover closes. */
  entryRefs: Map<string, HTMLButtonElement>;
  /** The list, so a press on it can change the selection while a popover shows. */
  listRef: RefObject<HTMLUListElement | null>;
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
}

/**
 * Every agent in the city and what it is doing, as a row of name boxes above the scene, each in the agent's colour:
 * clicking one, or choosing it with the keyboard, selects the agent as clicking it in the scene does (ADR 0030). A
 * subagent's box is smaller and follows its session's. The agent in focus is outlined in the scene.
 */
export function CityAgentList({
  label,
  sessions,
  hueOf,
  popoverId,
  openKey,
  entryRefs,
  listRef,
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
              },
            ];
      }),
    ];
  });

  return (
    <ul ref={listRef} className={styles.agentList} aria-label={label}>
      {entries.map((entry) => (
        <li key={entry.key}>
          <button
            ref={(button) => {
              if (button === null) entryRefs.delete(entry.key);
              else entryRefs.set(entry.key, button);
            }}
            type="button"
            className={styles.agentEntry}
            data-subagent={entry.isSubagent || undefined}
            style={{ '--agent-hue': entry.hue } as CSSProperties}
            aria-label={entry.label}
            aria-haspopup="dialog"
            aria-expanded={openKey === entry.key}
            aria-controls={openKey === entry.key ? popoverId : undefined}
            onClick={() => onOpen(entry.key)}
            onFocus={() => onFocusChange(entry.key)}
            onBlur={() => onFocusChange(null)}
          >
            <span className={styles.agentSwatch} aria-hidden="true" />
            <span className={styles.agentName}>{entry.name}</span>
            <span className={styles.agentStage} aria-hidden="true">
              {entry.stage}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
