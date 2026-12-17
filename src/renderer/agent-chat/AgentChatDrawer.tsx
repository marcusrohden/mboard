import {
  memo,
  useEffect,
  useId,
  useRef,
  useState,
  type ClipboardEvent,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  canTickOn,
  contextPercent,
  contextShare,
  isContextHigh,
  MAX_CHAT_ATTACHMENTS,
  MAX_TERMINAL_TEXT_LENGTH,
  isQuestionPickable,
  messageWithAttachments,
  promptDigitKeys,
  shownQuestionOf,
  type ChatQuestionEntry,
  type QuestionChoice,
  type QuestionHookStatus,
  type ShownQuestion,
  type TerminalFallback,
  type TerminalKey,
  type TerminalKeyHint,
} from '../../domain';
import type {
  AgentChatSnapshot,
  AgentSession,
  ChatCommand,
  ChatEntry,
  ChatKey,
  MboardApi,
  QuestionHookSetup,
} from '../../shared/contract';
import { MarkdownText } from '../markdown/MarkdownText';
import { getMboardApi } from '../mboard-api';
import { useToasts } from '../notices/ToastProvider';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { ChatResizeHandle } from './ChatResizeHandle';
import { QuestionCard, QuestionReviewCard } from './QuestionCard';
import { SlashCommandPicker } from './SlashCommandPicker';
import { useChatWidth } from './use-chat-width';
import { useSlashPicker } from './use-slash-picker';
import { attachFiles, pathOfFile, type ChatAttachment } from './chat-attachments';
import { useAgentChat } from './use-agent-chat';
import styles from './AgentChatDrawer.module.css';

const STATUS_LABELS: Readonly<Record<NonNullable<AgentChatSnapshot['status']>, string>> = {
  working: 'Working',
  idle: 'Idle',
  done: 'Done',
  blocked: 'Waiting on you',
  unknown: 'Unknown',
};

const HANDOFF_LABELS: Readonly<Record<NonNullable<AgentChatSnapshot['handoff']>, string>> = {
  writing: 'Claude is writing its handoff note…',
  clearing: 'Clearing the session…',
  continuing: 'Sending the note to the fresh session…',
};

/** How long a sent message shows as sending when the transcript doesn't show it, as when Claude queues it. */
export const PENDING_MESSAGE_MS = 60_000;
/**
 * How long a question card stays settled after the drawer answers or declines it, while the terminal moves on, so a
 * second press, or Esc, can't reach the terminal again.
 */
export const SETTLED_QUESTION_MS = 3_000;

/** A message the person sent that the conversation doesn't show yet. */
interface PendingMessage {
  text: string;
  /** The person's latest message in the conversation when this one was sent. */
  after: string | null;
}

/** Whether focus has fallen out of everything, as when what held it was removed or disabled. */
function isFocusLost(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || (active instanceof HTMLButtonElement && active.disabled);
}

function lastSentId(entries: readonly ChatEntry[] | undefined): string | null {
  return entries?.findLast((entry) => entry.kind === 'you')?.id ?? null;
}

const MOVE_KEYS: readonly { key: ChatKey; label: string }[] = [
  { key: 'up', label: '↑' },
  { key: 'down', label: '↓' },
  { key: 'enter', label: 'Enter' },
  { key: 'esc', label: 'Esc' },
];

const COMMANDS: Readonly<Record<ChatCommand, { label: string; title: string; message: string; confirm: string }>> = {
  handoff: {
    label: 'Hand off & clear',
    title: 'Hand off and clear?',
    message:
      'Claude writes a handoff note, the session is cleared, and the note is sent to the fresh session so it carries on. The conversation so far leaves Claude’s context.',
    confirm: 'Hand off',
  },
  compact: {
    label: 'Compact',
    title: 'Compact the session?',
    message: 'Claude Code summarises the conversation so far to free up context. Details it leaves out are gone.',
    confirm: 'Compact',
  },
  clear: {
    label: 'Clear',
    title: 'Clear the session?',
    message: 'Claude starts afresh with an empty context. Nothing of this conversation is carried over.',
    confirm: 'Clear',
  },
};

const TERMINAL_KEY_LABELS: Readonly<Record<string, { glyph: string; name: string }>> = {
  up: { glyph: '↑', name: 'Up' },
  down: { glyph: '↓', name: 'Down' },
  left: { glyph: '←', name: 'Left' },
  right: { glyph: '→', name: 'Right' },
  enter: { glyph: 'Enter', name: 'Enter' },
  esc: { glyph: 'Esc', name: 'Esc' },
  tab: { glyph: 'Tab', name: 'Tab' },
  'shift+tab': { glyph: '⇧Tab', name: 'Shift+Tab' },
  space: { glyph: 'Space', name: 'Space' },
  backspace: { glyph: '⌫', name: 'Backspace' },
};

/** How the drawer shows a key a menu offers: a short glyph for the button and a name to read out. */
function terminalKeyLabel(key: TerminalKey): { glyph: string; name: string } {
  const known = TERMINAL_KEY_LABELS[key];
  if (known !== undefined) return known;
  const chord = /^ctrl\+([a-z])$/.exec(key);
  if (chord !== null) return { glyph: `⌃${chord[1]?.toUpperCase()}`, name: `Ctrl+${chord[1]?.toUpperCase()}` };
  return { glyph: key, name: key };
}

/** What a command warns of while the terminal fallback shows (ADR 0069). */
const UNRECOGNISED_FIRST =
  'The terminal shows something mboard doesn’t recognise, and the command is typed into whatever it shows.';

/** How long the terminal fallback's keys wait for the screen to change after a press, in milliseconds (ADR 0069). */
export const FALLBACK_PRESS_WAIT_MS = 1500;

/** What the terminal fallback says, by what it lets the person do (ADR 0069). */
function fallbackNote({ keys, canType }: TerminalFallback): string {
  if (keys.length === 1) {
    return 'The terminal shows a prompt mboard doesn’t recognise. Answer it in the terminal, or back out with Esc.';
  }
  if (!canType) {
    return 'mboard doesn’t recognise what the terminal shows. While Claude works, you can only move and back out here.';
  }
  return 'mboard doesn’t recognise what the terminal shows, so here it is as it is. Keys and typing go to it.';
}

/** What a command does first while Claude waits on the person (ADR 0064). */
const WAITING_FIRST = 'Claude is waiting on you, so this presses Esc first, declining what it asked.';

interface AgentChatDrawerProps {
  chatKey: string;
  session: AgentSession | undefined;
  /** The session's colour, which tints the conversation's bubbles, or `undefined` to use the accent colour. */
  hue?: string;
  /** The agent's details, shown above the conversation: what it is doing, with Stop. */
  details?: ReactNode;
  /** What was typed for this session before the drawer last showed another, put back in the reply box. */
  initialDraft?: string;
  /** Told each change to what is typed, so it outlives switching to another agent and back (ADR 0039). */
  onDraftChange?: (text: string) => void;
  onClose: () => void;
  /** Called when the conversation goes on in another session, after a clear or a handoff. */
  onContinue: (key: string) => void;
  /**
   * The person's latest request to type to the session, which moves focus to the reply box, a new number each time;
   * `null` when the drawer followed a pane instead.
   */
  focusRequest: number | null;
}

/** A request to main that is under way, which disables what would send another. */
type InFlight = 'stop' | 'answer' | 'command' | 'setup' | null;

const QUESTION_HOOK_SETUP = {
  title: 'Show Claude’s questions as cards?',
  message:
    'Claude Code saves a question Claude asks on its own only once it is answered, so mboard can’t show it as a card. mboard adds a hook to the settings.json of each Claude profile that copies each question to mboard’s folder as Claude asks it. While mboard runs, it keeps a question for at most a day; while it doesn’t, they wait there until it next starts. The hook prints nothing and can’t block or change a question. Sessions already running may need a restart to pick it up. mboard can’t take the hook out again: to remove it, delete the PreToolUse entry mentioning mboard-question-hook from each settings.json.',
  confirm: 'Add the hook',
};

/** What setting up the question hook did, for the person to read. */
function questionHookSetupNotice({ added, failed }: QuestionHookSetup): string {
  if (failed.length === 0) {
    return added.length === 0
      ? 'The question hook was already set up.'
      : 'Claude’s questions will show as cards. Restart a running session if its next question doesn’t.';
  }
  const problems = failed.map(({ file, reason }) => `${file}: ${reason}`).join(' ');
  const addedTo = added.length === 0 ? '' : ` It was added to ${added.join(', ')}.`;
  return `mboard couldn’t add the question hook to every profile. ${problems}${addedTo}`;
}

/**
 * The chat drawer (ADR 0027): one session's conversation, and, for one running in Herdr, a box to reply, Stop to
 * interrupt Claude's turn, answers to the prompt it is waiting at, and Hand off & clear, Compact and Clear, with the
 * agent's `details` on top and its bubbles in its colour. Mount it
 * keyed by `chatKey`, so nothing typed for one session is sent to another. When the person opens it, focus moves to
 * the reply box, or to the title until there is one; when focus falls out after following a pane, confirming a
 * command or the details going, as when the session ends, it moves to the title. Esc never closes it, only ✕ does:
 * while it shows a question Claude asked as a card, Esc declines the question as Esc does in the terminal, and
 * otherwise it is left to the chat's own controls, such as the skills list, and never reaches the rest of the window
 * (ADR 0045).
 */
export function AgentChatDrawer({
  chatKey,
  session,
  hue,
  details,
  onClose,
  onContinue,
  focusRequest,
  initialDraft = '',
  onDraftChange,
}: AgentChatDrawerProps) {
  const { snapshot: chat, error } = useAgentChat(chatKey);
  const chatWidth = useChatWidth();
  const drawerId = useId();
  const notify = useToasts();
  const [confirming, setConfirming] = useState<ChatCommand | null>(null);
  const [isConfirmingHook, setConfirmingHook] = useState(false);
  const [pending, setPending] = useState<PendingMessage | null>(null);
  const [inFlight, setInFlight] = useState<InFlight>(null);
  const [draft, setDraftState] = useState(initialDraft);
  const setDraft = (text: string): void => {
    setDraftState(text);
    onDraftChange?.(text);
  };
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const status = chat?.status ?? null;
  const isAnswering = chat?.isHerdrAnswering ?? true;
  const hasComposer = status !== null || !isAnswering;
  const waitingScreen = status === 'blocked' ? (chat?.screen ?? null) : null;
  const overlay = chat?.overlay ?? null;
  const fallback = chat?.fallback ?? null;
  const [confirmingSend, setConfirmingSend] = useState<{ resolve: (isSent: boolean) => void } | null>(null);
  const shownQuestion = waitingScreen === null ? null : shownQuestionOf(chat?.entries ?? [], waitingScreen);
  const [settledQuestion, setSettledQuestion] = useState<string | null>(null);
  const isQuestionSettled =
    shownQuestion !== null && settledQuestion === questionKey(shownQuestion.toolUseId, shownQuestion.activeIndex);
  const isReviewAfterSettledAnswer =
    shownQuestion?.step.kind === 'review' &&
    settledQuestion === questionKey(shownQuestion.toolUseId, shownQuestion.activeIndex - 1);
  const shownQuestionKey =
    shownQuestion === null ? null : questionKey(shownQuestion.toolUseId, shownQuestion.activeIndex);
  const cardRef = useRef<HTMLElement>(null);
  const answerFocusRef = useRef<{ origin: Element | null; isAnswered: boolean } | null>(null);

  useEffect(() => {
    if (focusRequest !== null) (inputRef.current ?? titleRef.current)?.focus();
    else if (isFocusLost()) titleRef.current?.focus();
  }, [focusRequest]);

  useEffect(() => {
    if (focusRequest !== null && hasComposer && document.activeElement === titleRef.current) inputRef.current?.focus();
  }, [focusRequest, hasComposer]);

  useEffect(() => {
    if (confirming === null && !isConfirmingHook && isFocusLost()) titleRef.current?.focus();
  }, [confirming, isConfirmingHook]);

  const hasDetails = details !== undefined && details !== null && details !== false;
  useEffect(() => {
    if (!hasDetails && isFocusLost()) titleRef.current?.focus();
  }, [hasDetails]);

  useEffect(() => {
    if (chat?.continuedAs) onContinue(chat.continuedAs);
  }, [chat?.continuedAs, onContinue]);

  const lastSent = lastSentId(chat?.entries);
  useEffect(() => {
    if (pending !== null && lastSent !== pending.after) setPending(null);
  }, [lastSent, pending]);

  const isMenuOpen = overlay !== null;
  const hasTerminalPanel = isMenuOpen || fallback !== null;
  useEffect(() => {
    if (hasTerminalPanel) setPending(null);
    else if (isFocusLost()) (inputRef.current ?? titleRef.current)?.focus();
  }, [hasTerminalPanel]);

  useEffect(() => {
    if (pending === null) return undefined;
    const timer = setTimeout(() => setPending(null), PENDING_MESSAGE_MS);
    return () => clearTimeout(timer);
  }, [pending]);

  async function run(action: () => Promise<void>): Promise<boolean> {
    try {
      await action();
      return true;
    } catch (failure) {
      notify(failure instanceof Error ? failure.message : String(failure));
      return false;
    }
  }

  async function runOnce(kind: NonNullable<InFlight>, action: () => Promise<void>): Promise<void> {
    if (inFlight !== null) return;
    setInFlight(kind);
    await run(action);
    setInFlight(null);
  }

  const shownCallRef = useRef<string | null>(null);
  useEffect(() => {
    const shownCall = shownQuestion?.toolUseId ?? null;
    if (shownCall === null) return;
    const isSameCallMovedOn = shownCall === shownCallRef.current;
    shownCallRef.current = shownCall;
    if (isSameCallMovedOn && isFocusLost()) cardRef.current?.focus();
  }, [shownQuestionKey]);

  useEffect(() => {
    if (settledQuestion === null) return undefined;
    const timer = setTimeout(() => setSettledQuestion(null), SETTLED_QUESTION_MS);
    return () => clearTimeout(timer);
  }, [settledQuestion]);

  useEffect(() => {
    const after = answerFocusRef.current;
    if (inFlight !== null || after === null) return;
    answerFocusRef.current = null;
    if (!isFocusLost()) return;
    const { origin, isAnswered } = after;
    const isOriginBack = !isAnswered && origin instanceof HTMLElement && origin.isConnected;
    (isOriginBack ? origin : (cardRef.current ?? titleRef.current))?.focus();
  }, [inFlight]);

  /**
   * Answers or declines the question the card shows. Once main has, the card is settled for a few seconds while the
   * terminal moves on, so a second press, or Esc, can't reach the terminal. If the button
   * pressed lost focus while it was disabled, focus goes back to it when main refused, or else to the card.
   */
  async function answerQuestion(request: Parameters<MboardApi['answerAgentQuestion']>[1]): Promise<boolean> {
    if (inFlight !== null) return false;
    const origin = document.activeElement;
    setInFlight('answer');
    const isAnswered = await run(() => getMboardApi().answerAgentQuestion(chatKey, request));
    if (isAnswered) setSettledQuestion(questionKey(request.toolUseId, request.questionIndex));
    answerFocusRef.current = { origin, isAnswered };
    setInFlight(null);
    return isAnswered;
  }

  async function sendNow(text: string): Promise<boolean> {
    setPending({ text: text.trim(), after: lastSent });
    const isSent = await run(() => getMboardApi().sendAgentChat(chatKey, text));
    if (!isSent) setPending(null);
    return isSent;
  }

  /**
   * Sends `text`, or, while the terminal fallback shows, asks first (ADR 0069), settling once the person answers, so
   * the reply box stays sending, and keeps its draft and attachments as it does for any send, until then.
   */
  async function send(text: string): Promise<boolean> {
    if (fallback === null) return sendNow(text);
    const isConfirmed = await new Promise<boolean>((resolve) => setConfirmingSend({ resolve }));
    return isConfirmed ? sendNow(text) : false;
  }

  function pressTerminalKey(key: TerminalKey, shown: string): void {
    void runOnce('answer', () => getMboardApi().pressAgentTerminalKey(chatKey, key, shown));
  }

  function typeIntoTerminal(text: string, shown: string): Promise<boolean> {
    return run(() => getMboardApi().typeIntoAgentTerminal(chatKey, text, shown));
  }

  /**
   * Declines the question the card shows, as Esc does in the terminal, and once main has, moves focus to the reply
   * box, so the person can tell Claude what to do instead once it stops waiting.
   */
  async function cancelQuestion({ toolUseId, activeIndex }: ShownQuestion): Promise<void> {
    const isDeclined = await answerQuestion({ toolUseId, questionIndex: activeIndex, choice: { kind: 'decline' } });
    if (isDeclined) inputRef.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>): void {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (confirming !== null || isConfirmingHook) return;
    event.preventDefault();
    const target = event.target;
    const isTextField =
      target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.type !== 'checkbox');
    if (isTextField && target.value !== '') return;
    if (target === inputRef.current && attachments.length > 0) return;
    const isCancellable =
      shownQuestion !== null && !event.repeat && !isQuestionSettled && !isReviewAfterSettledAnswer && inFlight === null;
    if (isCancellable) void cancelQuestion(shownQuestion);
  }

  const isHandingOff = chat?.handoff != null;
  const hasCleared = chat?.handoff === 'clearing' || chat?.handoff === 'continuing';
  const isFallbackGuarded = fallback !== null && !fallback.keys.includes('enter');
  const canSend = status !== null && !isHandingOff && !isMenuOpen && !isFallbackGuarded;
  const canCommand =
    (status === 'idle' || status === 'done' || status === 'blocked') &&
    !isHandingOff &&
    !isMenuOpen &&
    inFlight === null;
  const name = session?.label ?? 'Agent';
  return (
    <aside
      id={drawerId}
      className={styles.drawer}
      aria-label={`Chat with ${name}`}
      style={
        {
          '--chat-width': `${chatWidth.width}px`,
          ...(hue === undefined ? {} : { '--agent-hue': hue }),
        } as CSSProperties
      }
      onKeyDown={onKeyDown}
    >
      <ChatResizeHandle
        width={chatWidth.width}
        maxWidth={chatWidth.maxWidth}
        controls={drawerId}
        onPreview={chatWidth.preview}
        onCommit={chatWidth.commit}
      />
      <header className={styles.header}>
        <div className={styles.heading}>
          <h2 ref={titleRef} className={styles.title} tabIndex={-1}>
            {name}
          </h2>
          <p className={styles.meta}>
            <span data-status={status ?? 'none'} className={styles.status}>
              {status !== null ? STATUS_LABELS[status] : isAnswering ? 'Not in Herdr' : 'Herdr not answering'}
            </span>
          </p>
        </div>
        <Button variant="quiet" aria-label="Close chat" onClick={onClose}>
          ✕
        </Button>
      </header>

      {hasDetails && (
        <section className={styles.details} aria-label={`About ${name}`}>
          {details}
        </section>
      )}

      {status !== null && (
        <div className={styles.commands} role="group" aria-label="Session">
          {(Object.keys(COMMANDS) as ChatCommand[]).map((command) => (
            <Button key={command} variant="quiet" disabled={!canCommand} onClick={() => setConfirming(command)}>
              {COMMANDS[command].label}
            </Button>
          ))}
        </div>
      )}

      {chat === null && error !== null ? (
        <p role="alert" className={styles.notice}>
          {error}
        </p>
      ) : (
        <Conversation entries={chat?.entries ?? []} pending={pending} isLoading={chat === null} />
      )}

      <p role="status" className={styles.notice} hidden={!isHandingOff}>
        {chat?.handoff ? HANDOFF_LABELS[chat.handoff] : ''}
      </p>
      {chat?.unsentNote != null && status !== null && (
        <section className={styles.unsent} aria-label="Handoff note not sent">
          <p className={styles.unsentText}>The handoff note didn&apos;t reach the fresh session.</p>
          <Button variant="quiet" onClick={() => setDraft(chat.unsentNote ?? '')}>
            Put the note in the reply box
          </Button>
        </section>
      )}
      {waitingScreen !== null && (
        <WaitingPrompt
          shown={shownQuestion}
          screen={waitingScreen}
          isEnabled={inFlight === null && !isQuestionSettled}
          onAnswerKeys={(keys, shown) =>
            void runOnce('answer', () => getMboardApi().answerAgentChat(chatKey, keys, shown))
          }
          onAnswerQuestion={(toolUseId, questionIndex, choice) => answerQuestion({ toolUseId, questionIndex, choice })}
          onCancelQuestion={() => {
            if (shownQuestion !== null) void cancelQuestion(shownQuestion);
          }}
          cardRef={cardRef}
          questionHook={chat?.questionHook ?? null}
          onSetUpQuestionHook={() => setConfirmingHook(true)}
        />
      )}
      {overlay !== null && (
        <TerminalPanel
          key={`menu\n${overlay.title}\n${overlay.hint}`}
          label="Menu open in the terminal"
          note="Claude Code opened this in the terminal. Work it from here, or close it to reply."
          shown={overlay.screen}
          lines={overlay.part}
          keys={overlay.keys}
          canType={overlay.canType}
          isEnabled={inFlight === null}
          onPress={pressTerminalKey}
          onType={typeIntoTerminal}
        />
      )}
      {fallback !== null && (
        <TerminalPanel
          key="fallback"
          label="Terminal"
          note={fallbackNote(fallback)}
          shown={fallback.screen}
          lines={fallback.lines}
          keys={fallback.keys.map((key) => ({ key, action: '' }))}
          canType={fallback.canType}
          waitsForScreen
          isEnabled={inFlight === null}
          onPress={pressTerminalKey}
          onType={typeIntoTerminal}
        />
      )}
      {status === null && chat !== null && (
        <p className={styles.notice}>
          {isAnswering
            ? "This session doesn't run in Herdr, so mboard can only show it. Open it in its terminal or the Claude app to reply."
            : "Herdr isn't answering, so mboard can only show this session for now. It keeps trying."}
        </p>
      )}
      {session !== undefined && <ContextBar session={session} />}
      {hasComposer && (
        <Composer
          chatKey={chatKey}
          inputRef={inputRef}
          draft={draft}
          onDraftChange={setDraft}
          attachments={attachments}
          onAttachmentsChange={setAttachments}
          isEnabled={canSend}
          isClaudeWaiting={status === 'blocked'}
          hint={
            isMenuOpen
              ? 'Close the menu in the terminal to reply'
              : isFallbackGuarded
                ? 'Wait for what the terminal shows to close, or back out with Esc, to reply'
                : fallback !== null && canSend
                  ? 'The terminal shows something mboard doesn’t recognise. Sending asks first.'
                  : null
          }
          onSend={send}
          onProblem={notify}
          stop={
            status === null
              ? null
              : {
                  isEnabled: status === 'working' && inFlight === null && !hasCleared,
                  onStop: () => void runOnce('stop', () => getMboardApi().interruptAgentChat(chatKey)),
                }
          }
        />
      )}

      {confirming !== null && (
        <ConfirmDialog
          title={COMMANDS[confirming].title}
          message={
            status === 'blocked'
              ? `${WAITING_FIRST} ${COMMANDS[confirming].message}`
              : fallback !== null
                ? `${UNRECOGNISED_FIRST} ${COMMANDS[confirming].message}`
                : COMMANDS[confirming].message
          }
          confirmLabel={COMMANDS[confirming].confirm}
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            const command = confirming;
            setConfirming(null);
            void runOnce('command', () => getMboardApi().commandAgentChat(chatKey, command));
          }}
        />
      )}
      {confirmingSend !== null && (
        <ConfirmDialog
          title="Send anyway?"
          message="The terminal shows something mboard doesn’t recognise. Your message and Enter are typed into whatever it shows."
          confirmLabel="Send"
          onCancel={() => {
            confirmingSend.resolve(false);
            setConfirmingSend(null);
          }}
          onConfirm={() => {
            confirmingSend.resolve(true);
            setConfirmingSend(null);
          }}
        />
      )}
      {isConfirmingHook && (
        <ConfirmDialog
          title={QUESTION_HOOK_SETUP.title}
          message={QUESTION_HOOK_SETUP.message}
          confirmLabel={QUESTION_HOOK_SETUP.confirm}
          onCancel={() => setConfirmingHook(false)}
          onConfirm={() => {
            setConfirmingHook(false);
            void runOnce('setup', async () =>
              notify(questionHookSetupNotice(await getMboardApi().setUpQuestionHook())),
            );
          }}
        />
      )}
    </aside>
  );
}

/**
 * How full the session's context window is, as a bar between the conversation and the reply box, in the agent's
 * colour and amber once it is high (ADR 0026). Nothing until a reply has said how many tokens it holds.
 */
function ContextBar({ session }: { session: AgentSession }) {
  const share = contextShare(session.activity);
  if (share === null) return null;
  const percent = contextPercent(share);
  const isHigh = isContextHigh(session.activity);
  return (
    <div className={styles.contextBar} data-high={isHigh}>
      <div
        className={styles.contextTrack}
        role="meter"
        aria-label="Context used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${percent}% of the context window${isHigh ? ', high' : ''}`}
      >
        <div className={styles.contextFill} style={{ transform: `scaleX(${share})` }} />
      </div>
      <span className={styles.context} data-high={isHigh} aria-hidden="true">{`${percent}% context`}</span>
    </div>
  );
}

/**
 * The conversation, newest at the bottom, kept scrolled to the end as lines arrive, and as it gets shorter or taller
 * while the reply box grows or shrinks, unless the person scrolled up. A scroll event for its own move to the end,
 * which can arrive after the list has shrunk again, never unpins it. It is a log, so a screen reader reads out lines
 * as they arrive.
 */
function Conversation({
  entries,
  pending,
  isLoading,
}: {
  entries: readonly ChatEntry[];
  pending: PendingMessage | null;
  isLoading: boolean;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const isPinnedRef = useRef(true);
  const pinnedScrollTopRef = useRef<number | null>(null);

  function keepAtEnd(list: HTMLDivElement): void {
    if (!isPinnedRef.current) return;
    list.scrollTop = list.scrollHeight;
    pinnedScrollTopRef.current = list.scrollTop;
  }

  useEffect(() => {
    const list = listRef.current;
    if (list !== null) keepAtEnd(list);
  }, [entries, pending]);
  useEffect(() => {
    const list = listRef.current;
    if (list === null) return;
    const observer = new ResizeObserver(() => keepAtEnd(list));
    observer.observe(list);
    return () => observer.disconnect();
  }, [isLoading]);

  if (isLoading) {
    return (
      <p role="status" className={styles.loading}>
        Reading the conversation…
      </p>
    );
  }
  return (
    <div
      ref={listRef}
      role="log"
      className={styles.conversation}
      aria-label="Conversation"
      onScroll={(event) => {
        const list = event.currentTarget;
        if (list.scrollTop === pinnedScrollTopRef.current) return;
        pinnedScrollTopRef.current = null;
        isPinnedRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < 24;
      }}
    >
      <ol className={styles.lines}>
        {entries.map((entry) => (
          <ChatLine key={entry.id} entry={entry} />
        ))}
        {pending !== null && (
          <li className={styles.you} data-pending="true">
            <p className={styles.bubble}>{pending.text}</p>
            <span className={styles.sending}>Sending…</span>
          </li>
        )}
      </ol>
    </div>
  );
}

const ChatLine = memo(function ChatLine({ entry }: { entry: ChatEntry }) {
  switch (entry.kind) {
    case 'you':
      return (
        <li className={styles.you}>
          <p className={styles.bubble}>{entry.text}</p>
        </li>
      );
    case 'claude':
      return (
        <li className={styles.claude}>
          <MarkdownText text={entry.text} className={styles.reply} />
        </li>
      );
    case 'tool':
      return (
        <li className={styles.tool}>
          <span className={styles.toolName}>{entry.name}</span>
          {entry.summary !== null && <span className={styles.toolSummary}>{entry.summary}</span>}
        </li>
      );
    case 'question':
      return <QuestionLine entry={entry} />;
    case 'compacted':
      return (
        <li className={styles.divider} role="separator">
          Conversation compacted
        </li>
      );
  }
});

/** What the person answered to one of Claude's questions, as the conversation shows it. */
function answerText(entry: ChatQuestionEntry, question: string): string {
  if (entry.answer === null) return 'Waiting for your answer';
  if (entry.answer.kind === 'declined') return 'Declined';
  return entry.answer.answers[question] ?? 'Answered';
}

/** Claude's questions in the conversation: each one, with its tag, and the person's answer once they gave one. */
function QuestionLine({ entry }: { entry: ChatQuestionEntry }) {
  return (
    <li className={styles.question} data-answered={entry.answer !== null}>
      {entry.questions.map((question, index) => (
        <div key={index} className={styles.questionItem}>
          {question.header !== null && <span className={styles.questionHeader}>{question.header}</span>}
          <p className={styles.questionText}>{question.question}</p>
          <p className={styles.questionAnswer}>{answerText(entry, question.question)}</p>
        </div>
      ))}
    </li>
  );
}

/** Which question of which question call, as a key: to tell whether the drawer has just answered it, or for React. */
function questionKey(toolUseId: string, questionIndex: number): string {
  return `${toolUseId}:${questionIndex}`;
}

/**
 * What Claude waits on at the terminal. While it is a question Claude asked and the terminal shows it, the question
 * as a card, which can be cancelled, with the terminal and its keys folded away under it, open when the question
 * needs them; at the review step of several questions, their answers as a card to submit or cancel (ADR 0044);
 * otherwise, as at a permission prompt, the terminal and its keys.
 */
function WaitingPrompt({
  shown,
  screen,
  isEnabled,
  onAnswerKeys,
  onAnswerQuestion,
  onCancelQuestion,
  cardRef,
  questionHook,
  onSetUpQuestionHook,
}: {
  shown: ShownQuestion | null;
  screen: string;
  isEnabled: boolean;
  onAnswerKeys: (keys: ChatKey[], shown: string) => void;
  onAnswerQuestion: (toolUseId: string, questionIndex: number, choice: QuestionChoice) => Promise<boolean>;
  /** Declines the question shown, as Esc does in the terminal, so the person can tell Claude something else. */
  onCancelQuestion: () => void;
  /** The question card, for the drawer to move focus to. */
  cardRef: RefObject<HTMLElement | null>;
  questionHook: QuestionHookStatus | null;
  onSetUpQuestionHook: () => void;
}) {
  if (shown === null) {
    return (
      <>
        <BlockedPrompt screen={screen} isEnabled={isEnabled} onAnswer={onAnswerKeys} />
        <QuestionHookOffer status={questionHook} isEnabled={isEnabled} onSetUp={onSetUpQuestionHook} />
      </>
    );
  }
  const { entry, toolUseId, activeIndex, step } = shown;
  const terminal = (
    <details
      key={questionKey(toolUseId, activeIndex)}
      className={styles.terminal}
      open={step.kind === 'question' && !isQuestionPickable(step.question) && !canTickOn(step.question, screen)}
    >
      <summary className={styles.terminalSummary}>Answer in the terminal</summary>
      <BlockedPrompt screen={screen} isEnabled={isEnabled} onAnswer={onAnswerKeys} />
    </details>
  );
  if (step.kind === 'review') {
    return (
      <>
        <QuestionReviewCard
          questions={entry.questions}
          review={step.review}
          isEnabled={isEnabled}
          onSubmit={() =>
            void onAnswerQuestion(toolUseId, activeIndex, { kind: 'submit', answers: step.review.answers })
          }
          onCancel={onCancelQuestion}
          cardRef={cardRef}
        />
        {terminal}
      </>
    );
  }
  return (
    <>
      <QuestionCard
        questions={entry.questions}
        activeIndex={activeIndex}
        isEnabled={isEnabled}
        canTick={canTickOn(step.question, screen)}
        onPick={(questionIndex, optionIndex) =>
          void onAnswerQuestion(toolUseId, questionIndex, { kind: 'option', index: optionIndex })
        }
        onWrite={(questionIndex, text) => onAnswerQuestion(toolUseId, questionIndex, { kind: 'own', text })}
        onTick={(questionIndex, indexes) =>
          void onAnswerQuestion(toolUseId, questionIndex, { kind: 'options', indexes })
        }
        onCancel={onCancelQuestion}
        cardRef={cardRef}
      />
      {terminal}
    </>
  );
}

/**
 * Below the terminal, while the session's profile doesn't run the question hook: how to have Claude's questions show
 * as cards (ADR 0040), or why mboard can't set it up.
 */
function QuestionHookOffer({
  status,
  isEnabled,
  onSetUp,
}: {
  status: QuestionHookStatus | null;
  isEnabled: boolean;
  onSetUp: () => void;
}) {
  if (status === 'unreadable') {
    return (
      <p className={styles.notice}>
        mboard can’t read or doesn’t understand this profile’s settings.json, so a question Claude asks on its own shows
        as the terminal.
      </p>
    );
  }
  if (status !== 'off') return null;
  return (
    <div className={styles.hookOffer}>
      <p className={styles.notice}>
        A question Claude asks on its own shows as the terminal until mboard’s question hook is set up.
      </p>
      <Button variant="quiet" disabled={!isEnabled} onClick={onSetUp}>
        Show questions as cards…
      </Button>
    </div>
  );
}

/** The keys that answer the prompt on `screen`: a digit for each of its rows, then the arrows, Enter and Esc. */
function answerKeys(screen: string): { key: ChatKey; label: string }[] {
  return [...promptDigitKeys(screen).map((key) => ({ key, label: key })), ...MOVE_KEYS];
}

/** What the terminal shows while Claude waits at a prompt, with the keys to answer it. */
function BlockedPrompt({
  screen,
  isEnabled,
  onAnswer,
}: {
  screen: string;
  isEnabled: boolean;
  onAnswer: (keys: ChatKey[], shown: string) => void;
}) {
  return (
    <section className={styles.blocked} aria-label="Claude is waiting on you">
      <pre className={styles.screen}>{screen.trimEnd()}</pre>
      <div className={styles.keys} role="group" aria-label="Answer">
        {answerKeys(screen).map(({ key, label }) => (
          <Button
            key={key}
            variant="quiet"
            aria-label={`Press ${key === 'up' ? 'Up' : key === 'down' ? 'Down' : label}`}
            disabled={!isEnabled}
            onClick={() => onAnswer([key], screen)}
          >
            {label}
          </Button>
        ))}
      </div>
    </section>
  );
}

/**
 * What the terminal shows in place of Claude Code's input box, live, with keys to work it: a menu a command opened,
 * such as `/resume`'s picker, with a button for each key its hint offers (ADR 0068), or a screen mboard doesn't
 * recognise, shown as it is with a keypad, so the drawer never shows nothing while the terminal shows something
 * (ADR 0069). A box types into it, where it takes typing. Each action sends the screen it was chosen on, so main
 * presses nothing on a screen the person didn't see.
 */
function TerminalPanel({
  label,
  note,
  shown,
  lines,
  keys,
  canType,
  waitsForScreen = false,
  isEnabled,
  onPress,
  onType,
}: {
  label: string;
  note: string;
  /** The whole screen read, sent back with each action. */
  shown: string;
  /** The lines of it the panel shows. */
  lines: string;
  keys: readonly TerminalKeyHint[];
  canType: boolean;
  /**
   * Whether a key waits for the screen to change, or for a moment, before the next, as main checks each against the
   * very screen shown (ADR 0069).
   */
  waitsForScreen?: boolean;
  isEnabled: boolean;
  onPress: (key: TerminalKey, shown: string) => void;
  onType: (text: string, shown: string) => Promise<boolean>;
}) {
  const [text, setText] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [pressedOn, setPressedOn] = useState<string | null>(null);
  const isWaitingForScreen = pressedOn !== null && pressedOn === shown;

  useEffect(() => {
    if (pressedOn === null) return undefined;
    const timer = setTimeout(() => setPressedOn(null), FALLBACK_PRESS_WAIT_MS);
    return () => clearTimeout(timer);
  }, [pressedOn]);

  function press(key: TerminalKey): void {
    if (waitsForScreen) setPressedOn(shown);
    onPress(key, shown);
  }

  async function type(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (text.trim() === '' || isTyping) return;
    setIsTyping(true);
    const isTyped = await onType(text, shown);
    setIsTyping(false);
    if (!isTyped) return;
    setText('');
    if (waitsForScreen) setPressedOn(shown);
  }

  return (
    <section className={styles.blocked} aria-label={label}>
      <p className={styles.menuNote}>{note}</p>
      <pre className={styles.screen}>{lines.trimEnd()}</pre>
      <div className={styles.keys} role="group" aria-label="Terminal keys">
        {keys.map(({ key, action }) => {
          const { glyph, name } = terminalKeyLabel(key);
          return (
            <Button
              key={key}
              variant="quiet"
              aria-label={action === '' ? `Press ${name}` : `Press ${name}: ${action}`}
              disabled={!isEnabled || isWaitingForScreen}
              onClick={() => press(key)}
            >
              <span className={styles.menuKey}>{glyph}</span>
              {action === '' ? '' : ` ${action}`}
            </Button>
          );
        })}
      </div>
      {canType && (
        <form className={styles.menuType} onSubmit={(event) => void type(event)}>
          <input
            className={styles.menuTypeInput}
            aria-label="Type into the terminal"
            placeholder="Type a line into the terminal"
            maxLength={MAX_TERMINAL_TEXT_LENGTH}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <Button type="submit" variant="quiet" disabled={!isEnabled || isTyping || text.trim() === ''}>
            Type
          </Button>
        </form>
      )}
    </section>
  );
}

/**
 * The reply box: Enter sends, Shift+Enter starts a new line. Kept as typed when sending fails. While Claude can't take
 * a message it is read only rather than disabled, so it keeps focus and what was typed. Pasting or dropping files
 * attaches them, shown above the box until sent or removed; the message names each by its path (ADR 0032).
 */
function Composer({
  chatKey,
  inputRef,
  draft,
  onDraftChange,
  attachments,
  onAttachmentsChange,
  isEnabled,
  isClaudeWaiting,
  hint,
  onSend,
  onProblem,
  stop,
}: {
  chatKey: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  draft: string;
  onDraftChange: (text: string) => void;
  /** The files attached so far, kept by the drawer so they outlive the box. */
  attachments: readonly ChatAttachment[];
  onAttachmentsChange: (attachments: ChatAttachment[]) => void;
  isEnabled: boolean;
  /** Whether Claude waits on the person, so sending presses Esc first, declining what it asked (ADR 0064). */
  isClaudeWaiting: boolean;
  /** What the box says in place of its usual placeholder, such as why it can't take a message now, or `null`. */
  hint: string | null;
  onSend: (text: string) => Promise<boolean>;
  onProblem: (problem: string) => void;
  /** Stops Claude's turn, as Esc in the terminal does, for a session in Herdr; usable only while Claude works. */
  stop: { isEnabled: boolean; onStop: () => void } | null;
}) {
  const picker = useSlashPicker(chatKey, draft, onDraftChange, isEnabled);
  const hasPickerList = picker.isOpen && !picker.hasFailed && (picker.matches?.length ?? 0) > 0;
  const [isSending, setIsSending] = useState(false);
  const [pendingAttaches, setPendingAttaches] = useState(0);
  const latestAttachments = useRef<readonly ChatAttachment[]>(attachments);
  latestAttachments.current = attachments;
  const attachQueue = useRef<Promise<void>>(Promise.resolve());
  const isAttaching = pendingAttaches > 0;
  const hasContent = draft.trim() !== '' || attachments.length > 0;

  function changeAttachments(next: ChatAttachment[]): void {
    latestAttachments.current = next;
    onAttachmentsChange(next);
  }

  async function attachNow(files: readonly File[]): Promise<void> {
    const { attached, problems } = await attachFiles(files);
    for (const problem of problems) onProblem(problem);
    const current = latestAttachments.current;
    const fresh = attached.filter(
      (attachment, index) =>
        !current.some((existing) => existing.path === attachment.path) &&
        attached.findIndex((other) => other.path === attachment.path) === index,
    );
    const room = Math.max(0, MAX_CHAT_ATTACHMENTS - current.length);
    if (fresh.length > room) onProblem(`A message can carry up to ${MAX_CHAT_ATTACHMENTS} files.`);
    if (room > 0 && fresh.length > 0) changeAttachments([...current, ...fresh.slice(0, room)]);
  }

  /** Attaches `files` after any attaching under way, one batch at a time, so the limit holds across quick pastes. */
  function attach(files: readonly File[]): void {
    if (files.length === 0) return;
    setPendingAttaches((count) => count + 1);
    attachQueue.current = attachQueue.current
      .then(() => attachNow(files))
      .catch((error: unknown) => onProblem(error instanceof Error ? error.message : String(error)))
      .finally(() => setPendingAttaches((count) => count - 1));
  }

  async function submit(event?: FormEvent): Promise<void> {
    event?.preventDefault();
    if (!hasContent || isSending || isAttaching || !isEnabled) return;
    setIsSending(true);
    const sentPaths = attachments.map((attachment) => attachment.path);
    const isSent = await onSend(messageWithAttachments(draft, sentPaths));
    setIsSending(false);
    if (isSent) {
      onDraftChange('');
      changeAttachments(latestAttachments.current.filter((attachment) => !sentPaths.includes(attachment.path)));
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (picker.onKeyDown(event)) return;
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  }

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>): void {
    const files = Array.from(event.clipboardData.files);
    if (files.length === 0) return;
    const isTextWithPicture =
      event.clipboardData.getData('text/plain').trim() !== '' && files.every((file) => pathOfFile(file) === '');
    if (isTextWithPicture) return;
    event.preventDefault();
    attach(files);
  }

  function onDragOver(event: DragEvent<HTMLFormElement>): void {
    if (event.dataTransfer.types.includes('Files')) event.preventDefault();
  }

  function onDrop(event: DragEvent<HTMLFormElement>): void {
    const files = Array.from(event.dataTransfer.files);
    if (files.length === 0) return;
    event.preventDefault();
    attach(files);
  }

  return (
    <form className={styles.composer} onSubmit={(event) => void submit(event)} onDragOver={onDragOver} onDrop={onDrop}>
      {(attachments.length > 0 || isAttaching) && (
        <ul className={styles.attachments} aria-label="Attached files">
          {attachments.map((attachment) => (
            <li key={attachment.path} className={styles.attachment} title={attachment.path}>
              {attachment.preview !== null ? (
                <img className={styles.attachmentPreview} src={attachment.preview} alt="" />
              ) : (
                <span className={styles.attachmentIcon} aria-hidden="true">
                  📄
                </span>
              )}
              <span className={styles.attachmentName}>{attachment.name}</span>
              <button
                type="button"
                className={styles.attachmentRemove}
                aria-label={`Remove ${attachment.name}`}
                onClick={() =>
                  changeAttachments(latestAttachments.current.filter((item) => item.path !== attachment.path))
                }
              >
                ✕
              </button>
            </li>
          ))}
          {isAttaching && (
            <li className={styles.attachment} role="status">
              Attaching…
            </li>
          )}
        </ul>
      )}
      <SlashCommandPicker picker={picker} />
      <div className={styles.composerRow}>
        <textarea
          ref={inputRef}
          className={styles.input}
          aria-label="Message"
          aria-autocomplete="list"
          aria-controls={hasPickerList ? picker.listId : undefined}
          aria-activedescendant={hasPickerList ? picker.optionId(picker.activeIndex) : undefined}
          placeholder={
            hint ??
            (!isEnabled
              ? 'Claude can’t take a message right now'
              : isClaudeWaiting
                ? 'Sending declines what Claude asked first. Answer above to reply to it.'
                : 'Reply to Claude… / for skills, paste or drop files to attach them')
          }
          value={draft}
          readOnly={!isEnabled}
          aria-disabled={!isEnabled}
          onChange={(event) => onDraftChange(event.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        <div className={styles.composerActions}>
          {stop !== null && (
            <Button aria-label="Stop Claude’s turn" disabled={!stop.isEnabled} onClick={stop.onStop}>
              Stop
            </Button>
          )}
          <Button type="submit" variant="primary" disabled={!isEnabled || isSending || isAttaching || !hasContent}>
            Send
          </Button>
        </div>
      </div>
    </form>
  );
}
