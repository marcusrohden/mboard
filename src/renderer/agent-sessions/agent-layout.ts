import type { ReactNode } from 'react';
import { subagentCityKey, type CityStage } from '../../domain';
import type { AgentSession } from '../../shared/contract';
import type { SelectedAgent } from './selected-agent';
import styles from './OpenAgent.module.css';

/**
 * What every way of showing the agents gets from the Agents view: the cards, the street and the HQ each take these
 * and add what only they need. The view keeps which chat is open; a layout only shows it, marking the open agent's
 * entry with `aria-current` and ringing it in the agent's own colour with {@link OPEN_AGENT_RING}.
 */
export interface AgentLayoutProps {
  /** The agents shown, in the cards' order, which every layout and the agents' keys follow. */
  sessions: readonly AgentSession[];
  /** The agent whose chat is open, a session or a subagent of one picked in the city, or `null`. */
  open: SelectedAgent | null;
  /**
   * What the session is doing now, before any settling, with an idle one past the person's limit not active
   * (ADR 0067): the one rule every layout places its agents by.
   */
  observedStageOf: (session: AgentSession) => CityStage;
  /** The colour of the agent with this key, as in the city, the HQ and its chat. */
  hueOf: (key: string) => string;
  /** Opens the chat on the agent with this key: a session, or a subagent, whose session's chat opens. */
  onOpen: (agentKey: string) => void;
  /** The name of the profile the session with this key belongs to, tagged beside its name (ADR 0061), or `null`. */
  profileOf: (key: string) => string | null;
  /** What sits in the Live agents box's heading, such as New agent and the layout picker. */
  liveAgentsActions: ReactNode;
  /** What the Live agents box says when the profile filter leaves it empty (ADR 0057, ADR 0061), or `null`. */
  emptyNote: string | null;
  /** What shows above the live agents, such as the tasks of a column. */
  children?: ReactNode;
}

/** The class that rings an agent's entry in its own colour, given as `--agent-hue`, while it has `aria-current`. */
export const OPEN_AGENT_RING = styles.openAgent ?? '';

/** The key of the open agent's own entry: a subagent's where one was picked, else its session's. */
export function openAgentKey(open: SelectedAgent | null): string | null {
  if (open === null) return null;
  return open.kind === 'subagent' ? subagentCityKey(open.session.key, open.subagent.id) : open.session.key;
}

/** Whether the session's chat is the open one, for a layout that shows a session and its subagents as one entry. */
export function isSessionOpen(open: SelectedAgent | null, sessionKey: string): boolean {
  return open?.session.key === sessionKey;
}
