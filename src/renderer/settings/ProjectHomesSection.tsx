import { useCallback, useEffect, useRef, useState } from 'react';
import {
  MAX_CHAT_MESSAGE_LENGTH,
  MAX_WORKSPACES,
  MAX_WORKSPACE_NAME_LENGTH,
  projectHomeOf,
  projectSuggestions,
  type AgentConfigChoice,
  type AgentStartChoices,
  type AgentWorkspaceDraft,
} from '../../domain';
import type { MboardApi } from '../../shared/contract';
import { useRunCommand } from '../state/use-run-command';
import { Button } from '../ui/Button';
import styles from './SettingsDialog.module.css';
import { SettingsRow, SettingsSection } from './SettingsSection';

/**
 * Where each project's agents start (ADR 0051): the workspaces, each a name and the Claude config folder its agents
 * run under, such as Personal or April9; and for each project on the board, and each one kept before, its folder,
 * chosen with the system's folder picker, which main keeps, its workspace and its first message (ADR 0055). New agents
 * tagged with a project start in its folder under its workspace's config, offered its first message.
 */
export function ProjectHomesSection() {
  const run = useRunCommand();
  const [choices, setChoices] = useState<AgentStartChoices | null>(null);
  const [boardProjects, setBoardProjects] = useState<string[]>([]);

  useEffect(() => {
    let isCurrent = true;
    void run((api) => Promise.all([api.getAgentStartChoices(), api.getSnapshot()])).then((result) => {
      if (!isCurrent || !result.ok) return;
      const [loaded, snapshot] = result.value;
      setChoices(loaded);
      setBoardProjects(projectSuggestions(snapshot.tasks));
    });
    return () => {
      isCurrent = false;
    };
  }, [run]);

  const apply = useCallback(
    async (change: (api: MboardApi) => Promise<AgentStartChoices>): Promise<boolean> => {
      const result = await run(change);
      if (result.ok) setChoices(result.value);
      return result.ok;
    },
    [run],
  );

  if (choices === null) {
    return (
      <SettingsSection title="Projects and workspaces">
        <p className={styles.note}>Loading…</p>
      </SettingsSection>
    );
  }

  const keptProjects = Object.keys(choices.projects).filter(
    (kept) => !boardProjects.some((project) => project.toLowerCase() === kept.toLowerCase()),
  );
  const projects = [...boardProjects, ...keptProjects].sort((a, b) => a.localeCompare(b));
  const drafts = choices.workspaces.map(({ id, name, configDir }): AgentWorkspaceDraft => ({ id, name, configDir }));
  const configLabel = (configDir: string): string =>
    choices.configDirs.find((choice) => choice.path === configDir)?.label ?? `${configDir} (not found)`;
  const saveWorkspaces = (next: AgentWorkspaceDraft[]): Promise<boolean> =>
    apply((api) => api.saveAgentWorkspaces(next));
  const freeName = (): string => {
    const taken = new Set(drafts.map((draft) => draft.name.toLowerCase()));
    let count = drafts.length + 1;
    while (taken.has(`workspace ${count}`)) count += 1;
    return `Workspace ${count}`;
  };

  return (
    <SettingsSection title="Projects and workspaces">
      <SettingsRow
        label="Workspaces"
        description="Each workspace's agents run under its Claude config folder, such as ~/.claude-personal. Changes are kept as you make them."
        layout="stacked"
      >
        {drafts.length === 0 ? (
          <p className={styles.note}>No workspaces. Add one for each Claude config your projects use.</p>
        ) : (
          <ul className={styles.homeList} aria-label="Workspaces">
            {drafts.map((draft, index) => (
              <WorkspaceRow
                key={draft.id}
                draft={draft}
                configDirs={choices.configDirs}
                configLabel={configLabel}
                onSave={(changed) => saveWorkspaces(drafts.map((each, at) => (at === index ? changed : each)))}
                onRemove={() => void saveWorkspaces(drafts.filter((_, at) => at !== index))}
              />
            ))}
          </ul>
        )}
        <div className={styles.homeActions}>
          <Button
            shortcut="addWorkspace"
            disabled={choices.configDirs.length === 0 || drafts.length >= MAX_WORKSPACES}
            onClick={() =>
              void saveWorkspaces([
                ...drafts,
                { id: null, name: freeName(), configDir: choices.configDirs[0]?.path ?? '' },
              ])
            }
          >
            Add workspace
          </Button>
        </div>
      </SettingsRow>
      <SettingsRow
        label="Project folders"
        description="A new agent tagged with a project starts in its folder, under its workspace's Claude config, and is offered its first message. Forget clears all three."
        layout="stacked"
      >
        {projects.length === 0 ? (
          <p className={styles.note}>No projects on this board yet.</p>
        ) : (
          <ul className={styles.homeList} aria-label="Project folders">
            {projects.map((project) => {
              const home = projectHomeOf(choices.projects, project);
              return (
                <li key={project} className={styles.homeRow}>
                  <span className={styles.homeName}>{project}</span>
                  <code className={styles.path} title={home?.folder ?? undefined}>
                    {home?.folder ?? 'No folder yet'}
                  </code>
                  <Button
                    aria-label={`Choose folder… for ${project}`}
                    onClick={() => void apply((api) => api.chooseProjectFolder(project))}
                  >
                    Choose folder…
                  </Button>
                  <select
                    aria-label={`Workspace of ${project}`}
                    value={home?.workspaceId ?? ''}
                    onChange={(event) =>
                      void apply((api) => api.setProjectWorkspace(project, event.target.value || null))
                    }
                  >
                    <option value="">No workspace</option>
                    {choices.workspaces.map((workspace) => (
                      <option key={workspace.id} value={workspace.id}>
                        {`${workspace.name} (${configLabel(workspace.configDir)})`}
                      </option>
                    ))}
                  </select>
                  {home !== null && (
                    <Button
                      variant="quiet"
                      aria-label={`Forget where ${project}'s agents start`}
                      onClick={() => void apply((api) => api.forgetProjectHome(project))}
                    >
                      Forget
                    </Button>
                  )}
                  <FirstMessageBox
                    project={project}
                    saved={home?.firstMessage ?? null}
                    onSave={(message) => apply((api) => api.setProjectFirstMessage(project, message))}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </SettingsRow>
    </SettingsSection>
  );
}

/**
 * One workspace: its name, kept when the box loses focus, on Enter, or when Settings closes with it changed, and put
 * back when it can't be kept; its Claude config folder, kept as it is chosen, including one mboard no longer reads,
 * shown as not found; and Remove.
 */
function WorkspaceRow({
  draft,
  configDirs,
  configLabel,
  onSave,
  onRemove,
}: {
  draft: AgentWorkspaceDraft;
  configDirs: readonly AgentConfigChoice[];
  configLabel: (configDir: string) => string;
  onSave: (changed: AgentWorkspaceDraft) => Promise<boolean>;
  onRemove: () => void;
}) {
  const [name, setName] = useState(draft.name);
  const pending = useRef({ name, draft, onSave });
  pending.current = { name, draft, onSave };
  useEffect(() => setName(draft.name), [draft.name]);
  useEffect(
    () => () => {
      const latest = pending.current;
      if (latest.name.trim() !== latest.draft.name) void latest.onSave({ ...latest.draft, name: latest.name });
    },
    [],
  );

  async function keepName(): Promise<void> {
    if (name.trim() === draft.name) return;
    if (!(await onSave({ ...draft, name }))) setName(draft.name);
  }

  const isKnown = configDirs.some((choice) => choice.path === draft.configDir);
  return (
    <li className={styles.homeRow}>
      <input
        className={styles.homeName}
        aria-label={`Name of the workspace ${draft.name}`}
        value={name}
        maxLength={MAX_WORKSPACE_NAME_LENGTH}
        onChange={(event) => setName(event.target.value)}
        onBlur={() => void keepName()}
        onKeyDown={(event) => {
          if (event.key === 'Enter') void keepName();
        }}
      />
      <select
        aria-label={`Claude config folder of ${draft.name}`}
        value={draft.configDir}
        onChange={(event) => void onSave({ ...draft, configDir: event.target.value })}
      >
        {!isKnown && <option value={draft.configDir}>{configLabel(draft.configDir)}</option>}
        {configDirs.map((choice) => (
          <option key={choice.path} value={choice.path}>
            {choice.label}
          </option>
        ))}
      </select>
      <Button variant="quiet" aria-label={`Remove the workspace ${draft.name}`} onClick={onRemove}>
        Remove
      </Button>
    </li>
  );
}

/**
 * A project's first message (ADR 0055): kept when the box loses focus, or when Settings closes with it changed, and put
 * back when it can't be kept. A blank one keeps none, so New agent offers an empty message.
 */
function FirstMessageBox({
  project,
  saved,
  onSave,
}: {
  project: string;
  saved: string | null;
  onSave: (message: string | null) => Promise<boolean>;
}) {
  const [text, setText] = useState(saved ?? '');
  const sending = useRef<string | null>(null);
  const pending = useRef({ text, saved, onSave });
  pending.current = { text, saved, onSave };
  useEffect(() => setText(saved ?? ''), [saved]);
  useEffect(
    () => () => {
      const latest = pending.current;
      if (latest.text !== sending.current && hasChanged(latest.text, latest.saved)) void latest.onSave(latest.text);
    },
    [],
  );

  async function keep(): Promise<void> {
    if (!hasChanged(text, saved)) return;
    sending.current = text;
    const isKept = await onSave(text);
    sending.current = null;
    if (!isKept) setText(saved ?? '');
  }

  return (
    <textarea
      className={styles.homeMessage}
      aria-label={`First message for ${project}`}
      placeholder="First message for its new agents. Empty until you write one."
      value={text}
      maxLength={MAX_CHAT_MESSAGE_LENGTH}
      rows={2}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => void keep()}
    />
  );
}

/** Whether `text` as typed would keep something other than `saved`; blank text keeps none. */
function hasChanged(text: string, saved: string | null): boolean {
  return (text.trim() === '' ? null : text) !== saved;
}
