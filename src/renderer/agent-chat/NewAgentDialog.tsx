import { useEffect, useId, useState } from 'react';
import { MAX_CHAT_MESSAGE_LENGTH } from '../../domain';
import type { AgentConfigChoice, AgentStartResult } from '../../shared/contract';
import { getMboardApi } from '../mboard-api';
import { Button } from '../ui/Button';
import fields from '../ui/fields.module.css';
import { AUTOFOCUS_ATTRIBUTE, Modal } from '../ui/Modal';
import styles from './NewAgentDialog.module.css';

/** What the person is told when a start ends without a chat to open. */
export const NEW_AGENT_NOTICES: Readonly<Record<Exclude<AgentStartResult['kind'], 'started'>, string>> = {
  sent: 'Claude has your first message. Open its chat from the Agents view once it shows there.',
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
 * Claude config folders mboard reads, and the first message, which Herdr needs before it knows the session. ⌘↵
 * starts it, and Esc cancels. The dialog stays open, saying why, when it can't start.
 */
export function NewAgentDialog({ onStarted, onClose }: NewAgentDialogProps) {
  const configId = useId();
  const messageId = useId();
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
    const picked = await getMboardApi()
      .pickAgentFolder()
      .catch(() => null);
    if (picked !== null) {
      setFolder(picked);
      setProblem(null);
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

  return (
    <Modal label="New agent" onClose={onClose}>
      <div className={styles.form}>
        <h2 className={styles.heading}>New agent</h2>
        <p className={styles.description}>
          Starts Claude Code in a new Herdr tab in the folder, and sends it your first message.
        </p>
        <div className={fields.field}>
          <span className={fields.label}>Folder</span>
          <div className={styles.folderRow}>
            <span className={styles.folder} title={folder ?? undefined}>
              {folder ?? 'No folder chosen'}
            </span>
            <Button {...{ [AUTOFOCUS_ATTRIBUTE]: '' }} onClick={() => void chooseFolder()}>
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
            disabled={choices === null || choices.length === 0}
            onChange={(event) => setConfigDir(event.target.value)}
          >
            {(choices ?? []).map((choice) => (
              <option key={choice.path} value={choice.path}>
                {choice.label}
              </option>
            ))}
          </select>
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
            placeholder="What should Claude start on?"
            onChange={(event) => setMessage(event.target.value)}
          />
        </div>
        {problem !== null && (
          <p role="alert" className={fields.error}>
            {problem}
          </p>
        )}
        <div className={styles.actions}>
          {isStarting && (
            <span role="status" className={styles.status}>
              Starting Claude…
            </span>
          )}
          <Button shortcut="cancel" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" shortcut="confirm" disabled={isStarting} onClick={() => void start()}>
            Start
          </Button>
        </div>
      </div>
    </Modal>
  );
}
