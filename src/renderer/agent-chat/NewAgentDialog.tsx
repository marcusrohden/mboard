import { useEffect, useId, useState } from 'react';
import {
  MAX_CHAT_MESSAGE_LENGTH,
  canonicalProject,
  configDirLabelIn,
  isReadableConfig,
  offeredAgentMessage,
  projectHomeOf,
  type AgentStartChoices,
  type Task,
} from '../../domain';
import type { AgentStartResult, MboardApi } from '../../shared/contract';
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
    "Claude is running, but Herdr didn't take your first message. mboard brought its workspace up in Herdr: type it there.",
  waiting:
    'Claude is asking something in Herdr before it starts. Answer it there, and mboard sends your first message once Claude is ready.',
};

interface NewAgentDialogProps {
  /** The task the agent starts on, whose details fill the first message, or `null` for an agent on its own. */
  task: Task | null;
  /** The board's projects, to tag the agent with one (ADR 0052). */
  projects: readonly string[];
  /** Called once the agent has its first message: with its session's key, or `null` when there's no chat to open yet. */
  onStarted: (key: string | null, notice: string | null) => void;
  onClose: () => void;
}

/**
 * Starts a new Claude Code agent in its own Herdr workspace (ADR 0029, ADR 0030, ADR 0052) under the profile's Claude
 * config (ADR 0061), which it names, and which Settings sets. Tagged with one of the board's projects, the task's own
 * to begin with, it starts in that project's folder; a project without a folder yet gets one with the system's folder
 * picker, kept for next time. With no project, it starts in the profile's default folder or one chosen. The first
 * message, which Herdr needs before it knows the session, is empty, or the task's details for an agent on a task. ⌘O chooses the folder, ⌘↵
 * starts it, and Esc cancels, except while starting, which can't be undone. The dialog stays open, saying why, when
 * it can't start.
 */
export function NewAgentDialog({ task, projects, onStarted, onClose }: NewAgentDialogProps) {
  const projectId = useId();
  const folderId = useId();
  const configId = useId();
  const messageId = useId();
  const problemId = useId();
  const notify = useToasts();
  const [choices, setChoices] = useState<AgentStartChoices | null>(null);
  const [project, setProject] = useState<string | null>(() =>
    task === null ? null : canonicalProject(task.project, projects),
  );
  const [pickedFolder, setPickedFolder] = useState<string | null>(null);
  const [message, setMessage] = useState(() => offeredAgentMessage(task));
  const [problem, setProblem] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    getMboardApi()
      .getAgentStartChoices()
      .then((loaded) => {
        if (!isCurrent) return;
        setChoices((current) => current ?? loaded);
        setPickedFolder((current) => current ?? loaded.folder);
      })
      .catch((error: unknown) => {
        if (isCurrent) setProblem(error instanceof Error ? error.message : String(error));
      });
    return () => {
      isCurrent = false;
    };
  }, []);

  const home = project === null || choices === null ? null : projectHomeOf(choices.projects, project);
  const folder = project === null ? pickedFolder : (home?.folder ?? null);
  const configProblem = choices === null || isReadableConfig(choices) ? null : profileConfigProblem(choices);

  async function update(change: (api: MboardApi) => Promise<AgentStartChoices>): Promise<void> {
    try {
      setChoices(await change(getMboardApi()));
      setProblem(null);
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    }
  }

  /** Reads the choices again, as Settings may have changed a project's folder or the profile's Claude config meanwhile. */
  async function reloadChoices(): Promise<void> {
    try {
      setChoices(await getMboardApi().getAgentStartChoices());
    } catch (error) {
      console.error('mboard could not read the choices for new agents again:', error);
    }
  }

  async function chooseFolder(): Promise<void> {
    if (project !== null) {
      await update((api) => api.chooseProjectFolder(project));
      return;
    }
    try {
      const picked = await getMboardApi().pickAgentFolder();
      if (picked === null) return;
      setPickedFolder(picked);
      setProblem(null);
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    }
  }

  async function start(): Promise<void> {
    if (isStarting) return;
    if (configProblem !== null) {
      setProblem(configProblem);
      return;
    }
    if (folder === null || message.trim() === '') {
      setProblem(
        folder === null
          ? project === null
            ? 'Choose a folder for the agent first.'
            : `Choose the folder of ${project} first.`
          : 'Write a first message for the agent.',
      );
      return;
    }
    setIsStarting(true);
    setProblem(null);
    try {
      const result = await getMboardApi().startAgent({
        folder,
        message,
        taskTitle: task?.title ?? null,
        project,
      });
      onStarted(
        result.kind === 'started' ? result.key : null,
        result.kind === 'started' ? null : NEW_AGENT_NOTICES[result.kind],
      );
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      setIsStarting(false);
      void reloadChoices();
    }
  }

  return (
    <Modal label="New agent" onClose={() => (isStarting ? undefined : onClose())}>
      <div className={styles.form}>
        <h2 className={styles.heading}>New agent</h2>
        <p className={styles.description}>
          {task === null
            ? 'Starts Claude Code in a new Herdr workspace in the folder, and sends it your first message.'
            : `Starts Claude Code on “${task.title}” in a new Herdr workspace, and sends it your first message. The task moves to In progress.`}
        </p>
        <div className={fields.field}>
          <label htmlFor={projectId} className={fields.label}>
            Project
          </label>
          <select
            id={projectId}
            {...{ [AUTOFOCUS_ATTRIBUTE]: '' }}
            value={project ?? ''}
            disabled={isStarting}
            onChange={(event) => {
              setProject(event.target.value === '' ? null : event.target.value);
              setProblem(null);
            }}
          >
            <option value="">No project: the default folder or one you choose</option>
            {[...projects]
              .sort((a, b) => a.localeCompare(b))
              .map((each) => (
                <option key={each} value={each}>
                  {each}
                </option>
              ))}
          </select>
        </div>
        <div className={fields.field} role="group" aria-labelledby={`${folderId}-label`} aria-describedby={folderId}>
          <span id={`${folderId}-label`} className={fields.label}>
            Folder
          </span>
          <div className={styles.folderRow}>
            <span id={folderId} className={styles.folder} title={folder ?? undefined}>
              {folder ??
                (project === null
                  ? 'No folder chosen. Set a default folder in Settings, under Agent.'
                  : `${project} has no folder yet. Choose it once, and mboard keeps it.`)}
            </span>
            <Button shortcut="chooseFolder" disabled={isStarting} onClick={() => void chooseFolder()}>
              Choose folder…
            </Button>
          </div>
        </div>
        <div className={fields.field} role="group" aria-labelledby={`${configId}-label`} aria-describedby={configId}>
          <span id={`${configId}-label`} className={fields.label}>
            Claude config
          </span>
          <span id={configId} className={configProblem === null ? styles.folder : fields.error}>
            {choices === null
              ? 'Loading…'
              : (configProblem ?? configDirLabelIn(choices, choices.claudeConfigDir ?? ''))}
          </span>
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
            disabled={isStarting || configProblem !== null}
            onClick={() => void start()}
          >
            Start
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** Why the profile's agents can't start under its Claude config: none is chosen, or mboard no longer reads it. */
function profileConfigProblem(choices: AgentStartChoices): string {
  return choices.claudeConfigDir === null
    ? 'This profile has no Claude config yet. Choose one in Settings, under Agent.'
    : `mboard doesn't read ${configDirLabelIn(choices, choices.claudeConfigDir)}, this profile's Claude config, any more. Choose another in Settings, under Agent.`;
}
