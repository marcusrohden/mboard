import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { contextPercent, contextShare, isContextHigh } from '../../domain';
import type { AgentChatSnapshot, AgentSession, ChatCommand, ChatEntry, ChatKey } from '../../shared/contract';
import { MarkdownText } from '../markdown/MarkdownText';
import { getMboardApi } from '../mboard-api';
import { useToasts } from '../notices/ToastProvider';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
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

const ANSWER_KEYS: readonly { key: ChatKey; label: string }[] = [
  { key: '1', label: '1' },
  { key: '2', label: '2' },
  { key: '3', label: '3' },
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

interface AgentChatDrawerProps {
  chatKey: string;
  session: AgentSession | undefined;
  onClose: () => void;
  /** Called when the conversation goes on in another session, after a clear or a handoff. */
  onContinue: (key: string) => void;
}

/**
 * The chat drawer (ADR 0027): one session's conversation, and, for one running in Herdr, a box to reply, Stop to
 * interrupt Claude's turn, answers to the prompt it is waiting at, and Hand off & clear, Compact and Clear.
 */
export function AgentChatDrawer({ chatKey, session, onClose, onContinue }: AgentChatDrawerProps) {
  const chat = useAgentChat(chatKey);
  const notify = useToasts();
  const [confirming, setConfirming] = useState<ChatCommand | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  useEffect(() => {
    if (chat?.continuedAs) onContinue(chat.continuedAs);
  }, [chat?.continuedAs, onContinue]);

  useEffect(() => {
    if (chat?.notice) notify(chat.notice);
  }, [chat?.notice, notify]);

  useEffect(() => {
    if (pending !== null && chat?.entries.some((entry) => entry.kind === 'you' && entry.text === pending))
      setPending(null);
  }, [chat?.entries, pending]);

  async function run(action: () => Promise<void>): Promise<boolean> {
    try {
      await action();
      return true;
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
      return false;
    }
  }

  async function send(text: string): Promise<boolean> {
    setPending(text.trim());
    const isSent = await run(() => getMboardApi().sendAgentChat(chatKey, text));
    if (!isSent) setPending(null);
    return isSent;
  }

  const status = chat?.status ?? null;
  const canSend = status !== null && status !== 'blocked' && chat?.handoff === null;
  const canCommand = status === 'idle' || status === 'done';
  const name = session?.label ?? 'Agent';
  return (
    <aside className={styles.drawer} aria-label={`Chat with ${name}`}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <h2 className={styles.title}>{name}</h2>
          <p className={styles.meta}>
            <span data-status={status ?? 'none'} className={styles.status}>
              {status === null ? 'Not in Herdr' : STATUS_LABELS[status]}
            </span>
            {session !== undefined && <ContextFigure session={session} />}
          </p>
        </div>
        {status === 'working' && (
          <Button onClick={() => void run(() => getMboardApi().interruptAgentChat(chatKey))}>Stop turn</Button>
        )}
        <Button variant="quiet" aria-label="Close chat" onClick={onClose}>
          ✕
        </Button>
      </header>

      {status !== null && (
        <div className={styles.commands} role="group" aria-label="Session">
          {(Object.keys(COMMANDS) as ChatCommand[]).map((command) => (
            <Button key={command} variant="quiet" disabled={!canCommand} onClick={() => setConfirming(command)}>
              {COMMANDS[command].label}
            </Button>
          ))}
        </div>
      )}

      <Conversation entries={chat?.entries ?? []} pending={pending} isLoading={chat === null} />

      {chat?.handoff ? (
        <p role="status" className={styles.notice}>
          {HANDOFF_LABELS[chat.handoff]}
        </p>
      ) : null}
      {status === 'blocked' && chat?.screen != null && (
        <BlockedPrompt
          screen={chat.screen}
          onAnswer={(keys) => void run(() => getMboardApi().answerAgentChat(chatKey, keys))}
        />
      )}
      {status === null && chat !== null ? (
        <p className={styles.notice}>
          This session doesn&apos;t run in Herdr, so mboard can only show it. Open it in its terminal or the Claude app
          to reply.
        </p>
      ) : (
        <Composer isEnabled={canSend} onSend={send} />
      )}

      {confirming !== null && (
        <ConfirmDialog
          title={COMMANDS[confirming].title}
          message={COMMANDS[confirming].message}
          confirmLabel={COMMANDS[confirming].confirm}
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            const command = confirming;
            setConfirming(null);
            void run(() => getMboardApi().commandAgentChat(chatKey, command));
          }}
        />
      )}
    </aside>
  );
}

function ContextFigure({ session }: { session: AgentSession }) {
  const share = contextShare(session.activity);
  if (share === null) return null;
  return (
    <span className={styles.context} data-high={isContextHigh(session.activity)}>
      {`${contextPercent(share)}% context`}
    </span>
  );
}

/** The conversation, newest at the bottom, kept scrolled to the end as lines arrive unless the person scrolled up. */
function Conversation({
  entries,
  pending,
  isLoading,
}: {
  entries: readonly ChatEntry[];
  pending: string | null;
  isLoading: boolean;
}) {
  const listRef = useRef<HTMLOListElement>(null);
  const isPinnedRef = useRef(true);
  useEffect(() => {
    const list = listRef.current;
    if (list !== null && isPinnedRef.current) list.scrollTop = list.scrollHeight;
  }, [entries, pending]);

  if (isLoading) {
    return (
      <p role="status" className={styles.loading}>
        Reading the conversation…
      </p>
    );
  }
  return (
    <ol
      ref={listRef}
      className={styles.conversation}
      aria-label="Conversation"
      onScroll={(event) => {
        const list = event.currentTarget;
        isPinnedRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < 24;
      }}
    >
      {entries.map((entry) => (
        <ChatLine key={entry.id} entry={entry} />
      ))}
      {pending !== null && (
        <li className={styles.you} data-pending="true">
          <p className={styles.bubble}>{pending}</p>
          <span className={styles.sending}>Sending…</span>
        </li>
      )}
    </ol>
  );
}

function ChatLine({ entry }: { entry: ChatEntry }) {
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
    case 'compacted':
      return (
        <li className={styles.divider} role="separator">
          Conversation compacted
        </li>
      );
  }
}

/** What the terminal shows while Claude waits at a prompt, with the keys to answer it. */
function BlockedPrompt({ screen, onAnswer }: { screen: string; onAnswer: (keys: ChatKey[]) => void }) {
  return (
    <section className={styles.blocked} aria-label="Claude is waiting on you">
      <pre className={styles.screen}>{screen.trimEnd()}</pre>
      <div className={styles.keys} role="group" aria-label="Answer">
        {ANSWER_KEYS.map(({ key, label }) => (
          <Button
            key={key}
            variant="quiet"
            aria-label={`Press ${key === 'up' ? 'Up' : key === 'down' ? 'Down' : label}`}
            onClick={() => onAnswer([key])}
          >
            {label}
          </Button>
        ))}
      </div>
    </section>
  );
}

/** The reply box: Enter sends, Shift+Enter starts a new line. Kept as typed when sending fails. */
function Composer({ isEnabled, onSend }: { isEnabled: boolean; onSend: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState('');
  const [isSending, setIsSending] = useState(false);

  async function submit(event?: FormEvent): Promise<void> {
    event?.preventDefault();
    if (text.trim() === '' || isSending || !isEnabled) return;
    setIsSending(true);
    const isSent = await onSend(text);
    setIsSending(false);
    if (isSent) setText('');
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  }

  return (
    <form className={styles.composer} onSubmit={(event) => void submit(event)}>
      <textarea
        className={styles.input}
        aria-label="Message"
        placeholder={isEnabled ? 'Reply to Claude…' : 'Claude can’t take a message right now'}
        rows={3}
        value={text}
        disabled={!isEnabled}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <Button type="submit" variant="primary" disabled={!isEnabled || isSending || text.trim() === ''}>
        Send
      </Button>
    </form>
  );
}
