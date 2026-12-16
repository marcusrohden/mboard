import { useEffect, useId, useState } from 'react';
import {
  MAX_CHAT_MESSAGE_LENGTH,
  agentProjectGroups,
  canonicalProject,
  configDirLabelIn,
  profileConfigProblem,
  offeredAgentMessage,
  projectHomeOf,
  type AgentProfile,
  type AgentStartChoices,
  type ProfileProjects,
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

/**
 * A project New agent can start on: its name, and the id of the profile it belongs to, or `null` for the active one
 * until the choices, which name it, are read.
 */
interface ProjectChoice {
  profileId: string | null;
  project: string;
}

/** The Project list's value for `choice`: its profile's id, empty before it is known, a colon, then its name. */
function projectChoiceValue(choice: ProjectChoice | null): string {
  return choice === null ? '' : `${choice.profileId ?? ''}:${choice.project}`;
}

/** The project a Project list value names. Profile ids hold no colon, so the first one ends the id. */
function readProjectChoice(value: string): ProjectChoice | null {
  const colon = value.indexOf(':');
  if (colon === -1) return null;
  const profileId = value.slice(0, colon);
  return { profileId: profileId === '' ? null : profileId, project: value.slice(colon + 1) };
}

/**
 * The profile the chosen project belongs to when it isn't the active one (ADR 0062), or `null` for the active one or
 * no project.
 */
function otherProfileOf(choice: ProjectChoice | null, choices: AgentStartChoices | null): AgentProfile | null {
  const profileId = choice?.profileId ?? null;
  if (profileId === null || choices === null || profileId === choices.activeProfileId) return null;
  return choices.profiles.find((profile) => profile.id === profileId) ?? null;
}

/**
 * `choice` as `choices` know it: on the active profile by its id once they name it, and none when its profile is no
 * longer listed, as after it was deleted.
 */
function choiceIn(choice: ProjectChoice | null, choices: AgentStartChoices): ProjectChoice | null {
  if (choice === null) return null;
  if (choice.profileId === null) return { ...choice, profileId: choices.activeProfileId };
  const isListed =
    choice.profileId === choices.activeProfileId || choices.profiles.some((profile) => profile.id === choice.profileId);
  return isListed ? choice : null;
}

/**
 * One profile's projects in the Project list, under its name unless they are the only ones and the active profile's.
 */
interface ProjectOptionGroup {
  /** The profile's id, or `null` for the active one until the choices are read. */
  profileId: string | null;
  name: string;
  projects: readonly string[];
  isActive: boolean;
}

interface NewAgentDialogProps {
  /** The task the agent starts on, whose details fill the first message, or `null` for an agent on its own. */
  task: Task | null;
  /** The open board's projects, to tag the agent with one (ADR 0052), listed with every other profile's (ADR 0062). */
  projects: readonly string[];
  /** Called once the agent has its first message: with its session's key, or `null` when there's no chat to open yet. */
  onStarted: (key: string | null, notice: string | null) => void;
  onClose: () => void;
}

/**
 * Starts a new Claude Code agent in its own Herdr workspace (ADR 0029, ADR 0030, ADR 0052) under its profile's Claude
 * config (ADR 0061), which it names, and which Settings sets. The Project list holds every profile's projects, under
 * a heading for each profile when there is more than one (ADR 0062). Tagged with one, the task's own to begin with, it
 * starts in that project's folder, under the Claude config of the project's profile; a project without a folder yet
 * gets one with the system's folder picker, kept in its profile for next time. With no project, it starts in the
 * active profile's default folder or one chosen. The first message, which Herdr needs before it knows the session, is
 * empty, or the task's details for an agent on a task. ⌘O chooses the folder, ⌘↵ starts it, and Esc cancels, except
 * while starting, which can't be undone. The dialog stays open, saying why, when it can't start.
 */
export function NewAgentDialog({ task, projects, onStarted, onClose }: NewAgentDialogProps) {
  const projectId = useId();
  const folderId = useId();
  const configId = useId();
  const messageId = useId();
  const problemId = useId();
  const notify = useToasts();
  const [choices, setChoices] = useState<AgentStartChoices | null>(null);
  const [otherProjects, setOtherProjects] = useState<readonly ProfileProjects[]>([]);
  const [selected, setSelected] = useState<ProjectChoice | null>(() => {
    const project = task === null ? null : canonicalProject(task.project, projects);
    return project === null ? null : { profileId: null, project };
  });
  const project = selected?.project ?? null;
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
        setSelected((current) => choiceIn(current, loaded));
        setPickedFolder((current) => current ?? loaded.folder);
      })
      .catch((error: unknown) => {
        if (isCurrent) setProblem(error instanceof Error ? error.message : String(error));
      });
    return () => {
      isCurrent = false;
    };
  }, []);

  useEffect(() => {
    let isCurrent = true;
    getMboardApi()
      .getProfileProjects()
      .then((loaded) => {
        if (isCurrent) setOtherProjects(loaded);
      })
      .catch((error: unknown) => console.error("mboard could not read the other profiles' projects:", error));
    return () => {
      isCurrent = false;
    };
  }, []);

  const otherProfile = otherProfileOf(selected, choices);
  const config =
    choices === null
      ? null
      : {
          claudeConfigDir: otherProfile === null ? choices.claudeConfigDir : otherProfile.claudeConfigDir,
          configDirs: choices.configDirs,
        };
  const homes = otherProfile === null ? choices?.projects : otherProfile.projects;
  const home = project === null || homes === undefined ? null : projectHomeOf(homes, project);
  const folder = project === null ? pickedFolder : (home?.folder ?? null);
  const configProblem =
    choices === null || config === null
      ? null
      : profileConfigProblem(config, (configDir) => configDirLabelIn(choices, configDir), otherProfile?.name ?? null);
  const configLabel =
    choices === null || config === null ? null : configDirLabelIn(choices, config.claudeConfigDir ?? '');
  const groups: ProjectOptionGroup[] =
    choices === null
      ? [{ profileId: null, name: '', projects: [...projects].sort((a, b) => a.localeCompare(b)), isActive: true }]
      : agentProjectGroups(projects, choices, otherProjects).map((group) => ({
          ...group,
          isActive: group.profileId === choices.activeProfileId,
        }));
  const hasHeadings = groups.length > 1 || groups.some((group) => !group.isActive);

  /** Keeps `next` as the choices, and drops the project chosen when its profile is no longer listed. */
  function takeChoices(next: AgentStartChoices): void {
    setChoices(next);
    setSelected((current) => choiceIn(current, next));
  }

  async function update(change: (api: MboardApi) => Promise<AgentStartChoices>): Promise<void> {
    try {
      takeChoices(await change(getMboardApi()));
      setProblem(null);
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    }
  }

  /** Reads the choices again, as Settings may have changed a project's folder or the profile's Claude config meanwhile. */
  async function reloadChoices(): Promise<void> {
    try {
      takeChoices(await getMboardApi().getAgentStartChoices());
    } catch (error) {
      console.error('mboard could not read the choices for new agents again:', error);
    }
  }

  async function chooseFolder(): Promise<void> {
    if (selected !== null) {
      await update((api) => api.chooseProjectFolder(selected.project, selected.profileId));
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
        profileId: selected?.profileId ?? null,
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
            value={projectChoiceValue(selected)}
            disabled={isStarting}
            onChange={(event) => {
              setSelected(readProjectChoice(event.target.value));
              setProblem(null);
            }}
          >
            <option value="">No project: the default folder or one you choose</option>
            {hasHeadings
              ? groups.map((group) => (
                  <optgroup key={group.profileId ?? ''} label={group.name}>
                    <ProjectOptions group={group} />
                  </optgroup>
                ))
              : groups.map((group) => <ProjectOptions key={group.profileId ?? ''} group={group} />)}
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
            {configLabel === null
              ? 'Loading…'
              : (configProblem ?? (otherProfile === null ? configLabel : `${configLabel} (${otherProfile.name})`))}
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

/** The options of one profile's projects. */
function ProjectOptions({ group }: { group: ProjectOptionGroup }) {
  return group.projects.map((each) => (
    <option key={each} value={projectChoiceValue({ profileId: group.profileId, project: each })}>
      {each}
    </option>
  ));
}
