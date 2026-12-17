import { useRef, type CSSProperties, type MouseEvent } from 'react';
import {
  CONTEXT_WARNING_SHARE,
  contextPercent,
  contextShare,
  isAwaitingBackground,
  isContextHigh,
  workingFolder,
  type CityStage,
} from '../../domain';
import type { AgentSession, AgentSessionActivity, Subagent } from '../../shared/contract';
import { CITY_STAGE_WORDS } from '../agent-city/city-text';
import { ariaShortcut, formatShortcut, type ShortcutId } from '../shortcuts/keymap';
import { Button } from '../ui/Button';
import { TrashIcon } from '../ui/TrashIcon';
import {
  SUBAGENT_STATE_LABELS,
  entrypointLabel,
  formatAgo,
  formatUptime,
  sessionName,
  shortModel,
  shortenPath,
} from './agent-session-text';
import { OPEN_AGENT_RING } from './agent-layout';
import { stageColourStyle } from './StageSummary';
import styles from './AgentsView.module.css';

/** Where stopping a session has got to: not asked, SIGTERM sent, or SIGTERM ignored long enough to offer SIGKILL. */
export type StopProgress = 'none' | 'stopping' | 'forceable';

interface AgentSessionCardProps {
  session: AgentSession;
  now: number;
  stopProgress: StopProgress;
  /** What the agent is doing, as its group in the Cards view and its place in the city show it. */
  stage: CityStage;
  /** The key that opens its chat, ⌘1 to ⌘9 by its place among the cards (ADR 0039). */
  shortcut?: ShortcutId | null;
  onStop: (force: boolean) => void;
  /** Runs `/clear` in the session, for one in a terminal, which Herdr hosts. */
  onClearContext?: () => void;
  /** The name of the profile the agent belongs to, shown in a tag beside its name (ADR 0061), or `null` for none. */
  profile?: string | null;
  isClearing?: boolean;
  /**
   * Opens the session's conversation in the chat drawer: from its name, or a click anywhere on the card that isn't on
   * one of its controls. Left out where the card already sits above its chat.
   */
  onChat?: () => void;
  /** Whether its chat is the one the drawer shows, which rings the card in the agent's own colour. */
  isChatOpen?: boolean;
  /** The agent's own colour, as in the city, the HQ and its chat. */
  hue?: string;
}

/**
 * The style of an agent's card or row: its stage's colour for its edge, and, only while its chat is open, its own
 * colour for the ring that marks it.
 */
export function agentEntryStyle(stage: CityStage, isChatOpen: boolean, hue: string | undefined): CSSProperties {
  const ringHue = isChatOpen && hue !== undefined ? { '--agent-hue': hue } : {};
  return { ...stageColourStyle(stage), ...ringHue } as CSSProperties;
}

const CONTROLS = 'button, a, input, select, textarea, summary, label, [role="button"], [contenteditable]';

/** Whether a click landed on one of the card's own controls, which act for themselves. */
function isOnControl(event: MouseEvent<HTMLElement>): boolean {
  return event.target instanceof Element && event.target.closest(CONTROLS) !== null;
}

/** Whether text on the card is selected, as after dragging across it to copy its folder. */
function hasSelectedTextIn(card: HTMLElement): boolean {
  const selection = window.getSelection();
  if (selection === null || selection.toString() === '' || selection.anchorNode === null) return false;
  return card.contains(selection.anchorNode);
}

/**
 * Opens the chat from a click on a card or row that wasn't on one of its controls or the end of selecting its
 * text, focusing its name first so focus has somewhere to come back to.
 */
export function chatOpenerFor(
  onChat: (() => void) | undefined,
  nameButton: { current: HTMLButtonElement | null },
): ((event: MouseEvent<HTMLElement>) => void) | undefined {
  if (onChat === undefined) return undefined;
  return (event) => {
    if (isOnControl(event) || hasSelectedTextIn(event.currentTarget)) return;
    nameButton.current?.focus({ preventScroll: true });
    onChat();
  };
}

/**
 * One running agent session, edged in the colour of its stage (ADR 0047): its status dot in that colour, filled
 * while it works; its name, which opens its chat, as a click anywhere else on the card does; a tag saying what it is
 * doing, in the words and colour of its district in the city and HQ; and, for a terminal session, Clear context,
 * which runs `/clear`. Below: where it was started, its model, uptime, tool calls and pid, its folder on a line of its
 * own, its latest tool call and prompt, or what it asked when it waits on the person, and its subagents; and at its
 * foot a bin that stops it, once confirmed, beside Reply when it waits on the person. Its profile shows in a tag
 * beside its name, and above its chat, a hint of the system prompt mboard started it with (ADR 0057). While its
 * chat is open, the card is ringed and tinted in the agent's own colour, the chat's, so each agent stands apart.
 */
export function AgentSessionCard({
  session,
  now,
  stopProgress,
  stage,
  shortcut = null,
  onStop,
  onClearContext,
  isClearing = false,
  profile = null,
  onChat,
  isChatOpen = false,
  hue,
}: AgentSessionCardProps) {
  const { record, activity, state } = session;
  const titleRef = useRef<HTMLButtonElement>(null);
  const folder = workingFolder(session);
  const name = sessionName(session);
  const doing = CITY_STAGE_WORDS[stage];
  const model = shortModel(activity.model);
  const isWaiting = stage === 'waiting';

  return (
    <article
      className={`${styles.card} ${OPEN_AGENT_RING}`}
      data-stage={stage}
      data-opens-chat={onChat !== undefined}
      style={agentEntryStyle(stage, isChatOpen, hue)}
      aria-label={`${name}, ${doing}`}
      aria-current={isChatOpen || undefined}
      onClick={chatOpenerFor(onChat, titleRef)}
    >
      <div className={styles.cardHead}>
        <span className={styles.sessionDot} data-working={state === 'working'} aria-hidden="true" />
        {onChat === undefined ? (
          <span className={styles.title}>{name}</span>
        ) : (
          <button
            ref={titleRef}
            type="button"
            className={styles.titleButton}
            aria-label={`Chat with ${name}`}
            aria-keyshortcuts={shortcut === null ? undefined : ariaShortcut(shortcut)}
            data-chat-opener={session.key}
            onClick={onChat}
          >
            {name}
          </button>
        )}
        {profile !== null && <ProfileTag name={profile} />}
        <span className={styles.stage}>{doing}</span>
        {onChat !== undefined && shortcut !== null && (
          <kbd className={styles.agentKey} aria-hidden="true">
            {formatShortcut(shortcut)}
          </kbd>
        )}
        {onClearContext !== undefined && record.entrypoint === 'cli' && (
          <Button
            variant="quiet"
            className={styles.clearContext}
            aria-label={`Clear the context of ${name}`}
            title="Runs /clear, so the agent starts its context afresh"
            disabled={isClearing}
            onClick={onClearContext}
          >
            {isClearing ? 'Clearing…' : 'Clear context'}
          </Button>
        )}
      </div>
      <div className={styles.meta}>
        <span className={styles.badge}>{entrypointLabel(record.entrypoint)}</span>
        {model !== null && <span>{model}</span>}
        <span>{formatUptime(record.startedAt, now)}</span>
        <span>{`${activity.toolCalls} tool ${activity.toolCalls === 1 ? 'call' : 'calls'}`}</span>
        {onChat !== undefined && <ContextUse activity={activity} />}
        {isAwaitingBackground(session) && (
          <span className={styles.background}>
            {`${activity.backgroundTasks.length} ${activity.backgroundTasks.length === 1 ? 'task' : 'tasks'} in background`}
          </span>
        )}
        <span>{`pid ${record.pid}`}</span>
      </div>
      {folder !== null && (
        <div className={styles.path} title={folder}>
          {shortenPath(folder)}
        </div>
      )}
      {onChat === undefined && session.systemPromptHint !== null && (
        <p className={styles.systemPromptHint} title="The system prompt mboard started this agent with">
          <span className={styles.systemPromptLabel}>System prompt</span> {session.systemPromptHint}
        </p>
      )}
      <ActivityLine activity={activity} now={now} isWaiting={isWaiting} />
      {session.subagents.length > 0 && <SubagentList subagents={session.subagents} now={now} />}
      <div className={styles.cardFoot}>
        {isWaiting && onChat !== undefined && (
          <button
            type="button"
            className={styles.reply}
            aria-label={`Reply to ${name}`}
            onClick={() => {
              titleRef.current?.focus({ preventScroll: true });
              onChat();
            }}
          >
            Reply
          </button>
        )}
        <StopControl progress={stopProgress} name={name} onStop={onStop} />
      </div>
    </article>
  );
}

/** How much of its context window the session has used, in amber once it is high. */
function ContextUse({ activity }: { activity: AgentSessionActivity }) {
  const share = contextShare(activity);
  if (share === null) return null;
  const isHigh = isContextHigh(activity);
  return (
    <span
      className={styles.context}
      data-high={isHigh}
      title={isHigh ? `Context is past ${Math.round(CONTEXT_WARNING_SHARE * 100)}% of the window` : undefined}
    >
      {`${contextPercent(share)}% context`}
    </span>
  );
}

/** The small box beside an agent's name that names the profile it belongs to (ADR 0057, ADR 0061). */
export function ProfileTag({ name }: { name: string }) {
  return (
    <span className={styles.profileTag} title={`In the ${name} profile`}>
      {name}
    </span>
  );
}

/** The bin that stops a session once confirmed, then Stopping…, then Force stop when it hangs on. */
export function StopControl({
  progress,
  name,
  onStop,
}: {
  progress: StopProgress;
  name: string;
  onStop: (force: boolean) => void;
}) {
  if (progress === 'stopping') {
    return (
      <Button variant="quiet" disabled>
        Stopping…
      </Button>
    );
  }
  const force = progress === 'forceable';
  if (force) {
    return (
      <Button variant="danger" aria-label={`Force stop ${name}`} onClick={() => onStop(true)}>
        Force stop
      </Button>
    );
  }
  return (
    <button
      type="button"
      className={styles.stopIcon}
      aria-label={`Stop ${name}`}
      title="Stop this agent"
      onClick={() => onStop(false)}
    >
      <TrashIcon />
    </button>
  );
}

/**
 * The latest tool call, its summary and how long ago, and under it the person's latest prompt, or, while the agent
 * waits on the person, what it last said to them, such as its question, when it has said anything since the prompt.
 */
function ActivityLine({
  activity,
  now,
  isWaiting,
}: {
  activity: AgentSessionActivity;
  now: number;
  isWaiting: boolean;
}) {
  const ask = isWaiting ? activity.latestReplyLine : null;
  return (
    <div className={styles.activity}>
      <div className={styles.activityRow}>
        <span className={styles.tool}>{activity.lastTool ?? '—'}</span>
        <span className={styles.summary}>
          {activity.lastToolSummary ?? (activity.lastTool === null ? 'No tool calls seen yet' : '')}
        </span>
        <span className={styles.ago}>{formatAgo(activity.lastEventAt, now)}</span>
      </div>
      {ask !== null ? (
        <div className={styles.prompt} data-from="claude" title="What the agent said last">
          {ask}
        </div>
      ) : (
        activity.lastPrompt !== null && <div className={styles.prompt}>{activity.lastPrompt}</div>
      )}
    </div>
  );
}

function SubagentList({ subagents, now }: { subagents: readonly Subagent[]; now: number }) {
  const running = subagents.filter((subagent) => subagent.state === 'running').length;
  return (
    <section className={styles.subagents} aria-label="Subagents">
      <div className={styles.subagentsHead}>
        <span>{`Subagents · ${subagents.length}`}</span>
        {running > 0 && <span>{`${running} running`}</span>}
      </div>
      <ul className={styles.subagentList}>
        {subagents.map((subagent) => (
          <li key={subagent.id} className={styles.subagent} data-state={subagent.state}>
            <span className={styles.dot} data-state={subagent.state} aria-hidden="true" />
            <span className={styles.subagentType}>{subagent.agentType ?? 'agent'}</span>
            <span className={styles.subagentDescription}>{subagent.description ?? ''}</span>
            <span className={styles.ago}>
              {`${SUBAGENT_STATE_LABELS[subagent.state]} · ${formatAgo(subagent.updatedAt, now)}`}
            </span>
            <span className={styles.subagentNow}>
              <span className={styles.tool}>{subagent.activity.lastTool ?? '—'}</span>
              <span className={styles.summary}>{subagent.activity.lastToolSummary ?? ''}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
