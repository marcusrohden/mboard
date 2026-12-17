import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { profileOfAgent, type AgentProfile, type LocalDate, type Task, type TaskId } from '../../domain';
import type { AgentSession, AgentSessionsSnapshot } from '../../shared/contract';
import { AgentChatDrawer } from '../agent-chat/AgentChatDrawer';
import { useAgentStartChoices } from '../agent-chat/use-agent-start-choices';
import { Button } from '../ui/Button';
import { AgentsCity } from '../agent-city/AgentsCity';
import { CITY_STAGE_WORDS } from '../agent-city/city-text';
import { ACTIVE_CITY_THEME } from '../agent-city/themes';
import { useAgentColours } from '../agent-city/use-agent-colours';
import { AGENT_SHORTCUT_COUNT, agentShortcut } from '../shortcuts/keymap';
import { useShortcuts } from '../shortcuts/shortcuts';
import { AgentSessionCard } from './AgentSessionCard';
import { ColumnTasks } from './ColumnTasks';
import { IdleAgentRow } from './IdleAgentRow';
import { LiveAgents } from './LiveAgents';
import { findSelectedAgent } from './selected-agent';
import { countByStage, groupByStage } from './stage-groups';
import { StageSummary, stageColourStyle, stageTitle } from './StageSummary';
import { SubagentDetails } from './SubagentDetails';
import { useAgentSessionActions } from './use-agent-session-actions';
import { useAgentsLayout, type AgentsLayout } from './use-agents-layout';
import { useSettledStages } from './use-settled-stages';
import { SHOW_ALL_AGENTS, useProfileFilter } from './use-profile-filter';
import styles from './AgentsView.module.css';

const LAYOUTS: readonly { layout: AgentsLayout; label: string }[] = [
  { layout: 'city', label: 'City' },
  { layout: 'hq', label: 'HQ' },
  { layout: 'cards', label: 'Cards' },
];

/**
 * The name that opens the chat of the session with `key` on its card or row as it is now: where focus goes back to
 * when the control that opened the chat has gone, as when the card moved to another group.
 */
function chatOpenerOf(key: string): HTMLElement | null {
  const openers = document.querySelectorAll<HTMLElement>('[data-chat-opener]');
  return [...openers].find((opener) => opener.dataset['chatOpener'] === key) ?? null;
}

/** A request to open the chat on a session, such as a new agent's: a new `sequence` opens it again. */
export interface ChatRequest {
  key: string;
  sequence: number;
}

interface AgentsViewProps {
  /** The agent sessions, watched by the board screen, or `null` until the first snapshot. */
  snapshot: AgentSessionsSnapshot | null;
  /** The active profile's tasks, shown above the agents a column at a time (ADR 0030, ADR 0033). */
  tasks: readonly Task[];
  today: LocalDate;
  onOpenTask: (id: TaskId) => void;
  /** Opens the New agent dialog for an agent on its own. */
  onNewAgent: () => void;
  /** Starts an agent on the task straight away, or opens New agent for it when its project's place isn't set. */
  onStartAgentOnTask: (taskId: TaskId) => void;
  chatRequest: ChatRequest | null;
  /** Whether a task is open over the view, whose number keys then win over the agents' (ADR 0039). */
  isTaskOpen?: boolean;
}

/** The chat shown: its session, the agent picked for it, and the person's latest request to type to it. */
interface ShownChat {
  key: string;
  /** The agent whose details show above the chat: the session, or a subagent of it picked in the city. */
  agentKey: string;
  /** A new number each time the person asks to type to the session, or `null` when the chat followed a pane. */
  focusRequest: number | null;
}

/**
 * The Agents view: every Claude Code session running on this Mac, with its subagents, in place of the board
 * (ADR 0022), in a Live agents box under the tasks of a column the person picks (ADR 0030, ADR 0033), whose heading holds New agent, Next
 * agent (⌘`, ADR 0048) and the choice of layout. It shows them as a neon street (ADR 0024) or a top-down HQ room (ADR 0028), where agents walk to
 * what they are doing, or as cards grouped by what they are doing, waiting on the person first, under a bar and a count
 * of each stage (ADR 0047), remembered between launches. Each agent's profile is tagged beside its name, and a
 * filter, remembered too, shows every agent or one profile's (ADR 0061). Every layout, and the agents' keys, take
 * the agents shown in the cards' order. Each session keeps one colour in the city, the HQ and its chat; its card shows its stage's, and is ringed in its own while its chat is open. Clicking an agent, in the city, the HQ or its card, opens its chat, ready to type to, with the
 * agent's details and Stop on top; Stop asks first (ADR 0037).
 */
export function AgentsView({
  snapshot,
  tasks,
  today,
  onOpenTask,
  onNewAgent,
  onStartAgentOnTask,
  chatRequest,
  isTaskOpen = false,
}: AgentsViewProps) {
  const { layout, setLayout } = useAgentsLayout();
  const actions = useAgentSessionActions(snapshot?.sessions);
  const { colours, hueOf } = useAgentColours(snapshot?.sessions, ACTIVE_CITY_THEME);
  const stageOf = useSettledStages(snapshot?.sessions);
  const choices = useAgentStartChoices();
  const { filter: storedFilter, setFilter } = useProfileFilter();
  const profiles = useMemo(() => choices?.profiles ?? [], [choices]);
  const filter = profiles.some((profile) => profile.id === storedFilter) ? storedFilter : SHOW_ALL_AGENTS;
  const profileByKey = useMemo(() => {
    const byKey = new Map<string, AgentProfile | null>();
    for (const session of snapshot?.sessions ?? []) {
      const place = {
        projectFolder: session.projectFolder,
        cwd: session.record.cwd,
        configDir: session.record.configDir,
      };
      byKey.set(session.key, choices === null ? null : profileOfAgent(place, profiles, choices.activeProfileId));
    }
    return byKey;
  }, [snapshot?.sessions, choices, profiles]);
  const profileNameOf = useCallback((key: string) => profileByKey.get(key)?.name ?? null, [profileByKey]);
  const shownSessions = useMemo(
    () =>
      (snapshot?.sessions ?? []).filter(
        (session) => filter === SHOW_ALL_AGENTS || profileByKey.get(session.key)?.id === filter,
      ),
    [snapshot?.sessions, filter, profileByKey],
  );
  const filteredProfile = profiles.find((profile) => profile.id === filter) ?? null;
  const groups = useMemo(() => groupByStage(shownSessions, stageOf), [shownSessions, stageOf]);
  const ordered = useMemo(() => groups.flatMap((group) => group.items), [groups]);
  const [chat, setChat] = useState<ShownChat | null>(null);
  const chatRef = useRef<HTMLDivElement>(null);
  const chatOpener = useRef<HTMLElement | null>(null);
  const focusRequests = useRef(0);
  const drafts = useRef(new Map<string, string>());
  useEffect(() => {
    if (snapshot === null) return;
    const running = new Set(snapshot.sessions.map((session) => session.key));
    for (const key of drafts.current.keys()) if (!running.has(key)) drafts.current.delete(key);
  }, [snapshot]);
  const showChatFor = useCallback((key: string, agentKey: string, opener: HTMLElement | null) => {
    if (!chatRef.current?.contains(opener)) chatOpener.current = opener;
    focusRequests.current += 1;
    setChat({ key, agentKey, focusRequest: focusRequests.current });
  }, []);
  const openChat = useCallback(
    (key: string, agentKey: string = key) =>
      showChatFor(key, agentKey, document.activeElement instanceof HTMLElement ? document.activeElement : null),
    [showChatFor],
  );
  const continueChat = useCallback((key: string) => setChat({ key, agentKey: key, focusRequest: null }), []);
  const newAgentButton = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (chatRequest !== null) showChatFor(chatRequest.key, chatRequest.key, newAgentButton.current);
  }, [chatRequest, showChatFor]);
  const sessionKeys = ordered.map((session) => session.key);
  const showAgentAt = (index: number): void => {
    const key = sessionKeys[index];
    if (key !== undefined) openChat(key);
  };
  const showNextAgent = (): void => {
    if (sessionKeys.length === 0) return;
    const current = chat === null ? -1 : sessionKeys.indexOf(chat.key);
    showAgentAt((current + 1) % sessionKeys.length);
  };
  useShortcuts(
    [
      ...Array.from({ length: AGENT_SHORTCUT_COUNT }, (_, index) => {
        const id = agentShortcut(index + 1);
        return id === null ? [] : [[id, () => showAgentAt(index)] as const];
      }).flat(),
      ['nextAgent', showNextAgent],
    ],
    !isTaskOpen,
  );
  const closeChat = useCallback((key: string) => {
    setChat(null);
    const opener = chatOpener.current?.isConnected === true ? chatOpener.current : chatOpenerOf(key);
    (opener ?? document.querySelector<HTMLElement>('[data-agents-filter]'))?.focus();
    chatOpener.current = null;
  }, []);

  if (snapshot === null) {
    return (
      <p role="status" className={styles.loading}>
        Looking for agent sessions…
      </p>
    );
  }

  const sessions = ordered;
  const allSessions = snapshot.sessions;
  const emptyNote =
    filteredProfile === null || allSessions.length === 0
      ? null
      : `No agents are running in ${filteredProfile.name}. Choose Show all to see the ${allSessions.length === 1 ? 'one' : allSessions.length} running elsewhere.`;
  const shortcutOf = (session: AgentSession) => agentShortcut(sessionKeys.indexOf(session.key) + 1);
  const selectAgent = (agentKey: string): void => {
    const picked = findSelectedAgent(sessions, agentKey);
    if (picked === null) return;
    openChat(picked.session.key, agentKey);
  };
  const columnTasksBox = (
    <ColumnTasks tasks={tasks} today={today} onOpen={onOpenTask} onStartAgent={onStartAgentOnTask} />
  );
  const liveAgentsActions = (
    <>
      <Button
        className={styles.headingAction}
        shortcut="newAgent"
        onClick={(event) => {
          newAgentButton.current = event.currentTarget;
          onNewAgent();
        }}
      >
        New agent
      </Button>
      <Button
        className={styles.headingAction}
        shortcutHint="nextAgent"
        disabled={sessions.length === 0}
        title="Opens the next agent's chat, in the cards' order, wrapping round"
        onClick={showNextAgent}
      >
        Next agent
      </Button>
      <select
        className={styles.layoutPicker}
        aria-label="Show the agents of"
        data-agents-filter
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
      >
        <option value={SHOW_ALL_AGENTS}>Show all</option>
        {profiles.map((profile) => (
          <option key={profile.id} value={profile.id}>
            {profile.name}
          </option>
        ))}
      </select>
      <select
        className={styles.layoutPicker}
        aria-label="Show agents as"
        value={layout}
        onChange={(event) => setLayout(event.target.value as AgentsLayout)}
      >
        {LAYOUTS.map((option) => (
          <option key={option.layout} value={option.layout}>
            {option.label}
          </option>
        ))}
      </select>
    </>
  );
  const shownSession = chat === null ? undefined : allSessions.find((session) => session.key === chat.key);
  const shownAgent = chat === null ? null : findSelectedAgent(allSessions, chat.agentKey);
  const chatDetails = shownSession !== undefined && (
    <>
      {shownAgent?.kind === 'subagent' && <SubagentDetails subagent={shownAgent.subagent} parent={shownSession} />}
      <AgentSessionCard
        session={shownSession}
        now={snapshot.now}
        stopProgress={actions.stopProgressOf(shownSession)}
        stage={stageOf(shownSession)}
        profile={profileNameOf(shownSession.key)}
        onStop={(force) => actions.requestStop(shownSession, force)}
      />
    </>
  );

  return (
    <div className={styles.layout}>
      <div className={styles.view} data-scroll-container>
        {layout !== 'cards' ? (
          <AgentsCity
            scene={layout === 'hq' ? 'hq' : 'street'}
            sessions={sessions}
            containers={snapshot.containers}
            colours={colours}
            hueOf={(key) => hueOf(key) ?? ACTIVE_CITY_THEME.billboard.neon}
            selectedKey={chat === null ? null : shownAgent !== null ? chat.agentKey : chat.key}
            onSelect={selectAgent}
            liveAgentsActions={liveAgentsActions}
            emptyNote={emptyNote}
            profileOf={profileNameOf}
          >
            {columnTasksBox}
          </AgentsCity>
        ) : (
          <div className={styles.sections}>
            {columnTasksBox}
            <LiveAgents count={sessions.length} emptyNote={emptyNote} actions={liveAgentsActions}>
              <StageSummary counts={countByStage(sessions, stageOf)} />
              <div className={styles.groups}>
                {groups.map(({ stage, items }) => (
                  <section key={stage} className={styles.group} aria-label={`${stageTitle(stage)}, ${items.length}`}>
                    <div className={styles.groupHead} style={stageColourStyle(stage)} aria-hidden="true">
                      <span className={styles.stage}>{CITY_STAGE_WORDS[stage]}</span>
                      <span className={styles.groupCount}>{items.length}</span>
                    </div>
                    {stage === 'idle' ? (
                      <div className={styles.idleRows}>
                        {items.map((session) => (
                          <IdleAgentRow
                            key={session.key}
                            session={session}
                            now={snapshot.now}
                            shortcut={shortcutOf(session)}
                            stopProgress={actions.stopProgressOf(session)}
                            onStop={(force) => actions.requestStop(session, force)}
                            profile={profileNameOf(session.key)}
                            onClearContext={() => actions.clearContext(session)}
                            isClearing={actions.isClearing(session.key)}
                            onChat={() => openChat(session.key)}
                            isChatOpen={chat?.key === session.key}
                            hue={hueOf(session.key)}
                          />
                        ))}
                      </div>
                    ) : (
                      <div className={styles.grid}>
                        {items.map((session) => (
                          <AgentSessionCard
                            key={session.key}
                            shortcut={shortcutOf(session)}
                            session={session}
                            now={snapshot.now}
                            stopProgress={actions.stopProgressOf(session)}
                            stage={stage}
                            onStop={(force) => actions.requestStop(session, force)}
                            profile={profileNameOf(session.key)}
                            onClearContext={() => actions.clearContext(session)}
                            isClearing={actions.isClearing(session.key)}
                            onChat={() => openChat(session.key)}
                            isChatOpen={chat?.key === session.key}
                            hue={hueOf(session.key)}
                          />
                        ))}
                      </div>
                    )}
                  </section>
                ))}
              </div>
            </LiveAgents>
          </div>
        )}
        {actions.confirmation}
      </div>
      <div ref={chatRef} className={styles.chat}>
        {chat !== null && (
          <AgentChatDrawer
            key={chat.key}
            chatKey={chat.key}
            session={shownSession}
            hue={hueOf(chat.key)}
            details={chatDetails}
            onClose={() => closeChat(chat.key)}
            onContinue={continueChat}
            focusRequest={chat.focusRequest}
            initialDraft={drafts.current.get(chat.key) ?? ''}
            onDraftChange={(text) => {
              if (text === '') drafts.current.delete(chat.key);
              else drafts.current.set(chat.key, text);
            }}
          />
        )}
      </div>
    </div>
  );
}
