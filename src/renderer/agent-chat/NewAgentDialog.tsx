import { useEffect, useId, useState } from 'react';
import { MAX_CHAT_MESSAGE_LENGTH } from '../../domain';
import type { AgentConfigChoice, AgentStartResult } from '../../shared/contract';
import { getMboardApi } from '../mboard-api';
import { useToasts } from '../notices/ToastProvider';
import { Button } from '../ui/Button';
import fields from '../ui/fields.module.css';
import { AUTOFOCUS_ATTRIBUTE, Modal } from '../ui/Modal';
import styles from './NewAgentDialog.module.css';

/** What the person is told when a start ends without a chat to open. */
export const NEW_AGENT_NOTICES: Readonly<Record<Exclude<AgentStartResult['kind'], 'started'>, string>> = {
  sent: 'Claude has your first message. Open its chat from the Agents view once it shows there.',
  unsent:
    "Claude is running, but Herdr didn't take your first message. mboard brought its tab up in Herdr: type it there.",
  waiting:
    'Claude is asking something in Herdr before it starts. Answer it there, and mboard sends your first message once Claude is ready.',
};

interface NewAgentDialogProps {
  /** Called once the agent has its first message: with its session's key, or `null` when there's no chat to open yet. */
  onStarted: (key: string | null, notice: string | null) => void;
  onClose: () => void;
}

/**
 * Starts a new Claude Code agent in Herdr (ADR 0029): a folder chosen with the system's folder picker, one of the
 * Claude config folders mboard reads, and the first message, which Herdr needs before it knows the session. ⌘O
 * chooses the folder, ⌘↵ starts it, and Esc cancels, except while starting, which can't be undone. The dialog stays
 * open, saying why, when it can't start.
 */
export function NewAgentDialog({ onStarted, onClose }: NewAgentDialogProps) {
  const folderId = useId();
  const configId = useId();
  const messageId = useId();
  const problemId = useId();
  const notify = useToasts();
  const [choices, setChoices] = useState<AgentConfigChoice[] | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [configDir, setConfigDir] = useState('');
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    getMboardApi()
      .getAgentStartChoices()
      .then(({ configDirs }) => {
        if (!isCurrent) return;
        setChoices(configDirs);
        setConfigDir((current) => current || (configDirs[0]?.path ?? ''));
      })
      .catch((error: unknown) => {
        if (isCurrent) setProblem(error instanceof Error ? error.message : String(error));
      });
    return () => {
      isCurrent = false;
    };
  }, []);

  async function chooseFolder(): Promise<void> {
    try {
      const picked = await getMboardApi().pickAgentFolder();
      if (picked === null) return;
      setFolder(picked);
      setProblem(null);
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    }
  }

  async function start(): Promise<void> {
    if (isStarting) return;
    if (folder === null || message.trim() === '') {
      setProblem(folder === null ? 'Choose a folder for the agent first.' : 'Write a first message for the agent.');
      return;
    }
    setIsStarting(true);
    setProblem(null);
    try {
      const result = await getMboardApi().startAgent({ folder, configDir, message });
      onStarted(
        result.kind === 'started' ? result.key : null,
        result.kind === 'started' ? null : NEW_AGENT_NOTICES[result.kind],
      );
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      setIsStarting(false);
    }
  }

  const hasNoConfig = choices !== null && choices.length === 0;
  return (
    <Modal label="New agent" onClose={() => (isStarting ? undefined : onClose())}>
      <div className={styles.form}>
        <h2 className={styles.heading}>New agent</h2>
        <p className={styles.description}>
          Starts Claude Code in a new Herdr tab in the folder, and sends it your first message.
        </p>
        <div className={fields.field} role="group" aria-labelledby={`${folderId}-label`} aria-describedby={folderId}>
          <span id={`${folderId}-label`} className={fields.label}>
            Folder
          </span>
          <div className={styles.folderRow}>
            <span id={folderId} className={styles.folder} title={folder ?? undefined}>
              {folder ?? 'No folder chosen'}
            </span>
            <Button
              {...{ [AUTOFOCUS_ATTRIBUTE]: '' }}
              shortcut="chooseFolder"
              disabled={isStarting}
              onClick={() => void chooseFolder()}
            >
              Choose folder…
            </Button>
          </div>
        </div>
        <div className={fields.field}>
          <label htmlFor={configId} className={fields.label}>
            Claude config
          </label>
          <select
            id={configId}
            value={configDir}
            disabled={isStarting || choices === null || hasNoConfig}
            aria-describedby={hasNoConfig ? `${configId}-none` : undefined}
            onChange={(event) => setConfigDir(event.target.value)}
          >
            {(choices ?? []).map((choice) => (
              <option key={choice.path} value={choice.path}>
                {choice.label}
              </option>
            ))}
          </select>
          {hasNoConfig && (
            <p id={`${configId}-none`} className={fields.error}>
              mboard found no Claude config folder, such as ~/.claude, to start Claude under.
            </p>
          )}
        </div>
        <div className={fields.field}>
          <label htmlFor={messageId} className={fields.label}>
            First message
          </label>
          <textarea
            id={messageId}
            value={message}
            maxLength={MAX_CHAT_MESSAGE_LENGTH}
            aria-required="true"
            aria-invalid={problem !== null && message.trim() === '' ? true : undefined}
            aria-describedby={problem !== null ? problemId : undefined}
            readOnly={isStarting}
            placeholder="What should Claude start on?"
            onChange={(event) => setMessage(event.target.value)}
          />
        </div>
        {problem !== null && (
          <p id={problemId} role="alert" className={fields.error}>
            {problem}
          </p>
        )}
        <div className={styles.actions}>
          <span role="status" className={styles.status}>
            {isStarting ? 'Starting Claude…' : ''}
          </span>
          <Button shortcut="cancel" disabled={isStarting} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            shortcut="confirm"
            disabled={isStarting || hasNoConfig}
            onClick={() => void start()}
          >
            Start
          </Button>
        </div>
      </div>
    </Modal>
  );
}
