import { useEffect, useState } from 'react';
import { projectHomeOf, projectSuggestions, type AgentStartChoices, type AgentWorkspaceDraft } from '../../domain';
import { useRunCommand, type CommandResult } from '../state/use-run-command';
import { Button } from '../ui/Button';
import styles from './SettingsDialog.module.css';
import { SettingsRow, SettingsSection } from './SettingsSection';

/**
 * Where each project's agents start (ADR 0051): the workspaces, each a name and the Claude config folder its agents
 * run under, such as Personal or April9; and for each project on the board, and each one kept before, its folder,
 * chosen with the system's folder picker, which main keeps, and its workspace. New agents tagged with a project start
 * in its folder under its workspace's config.
 */
export function ProjectHomesSection() {
  const run = useRunCommand();
  const [choices, setChoices] = useState<AgentStartChoices | null>(null);
  const [boardProjects, setBoardProjects] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<AgentWorkspaceDraft[] | null>(null);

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

  async function apply(change: Promise<CommandResult<AgentStartChoices>>): Promise<boolean> {
    const result = await change;
    if (result.ok) setChoices(result.value);
    return result.ok;
  }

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
  const editing = drafts ?? choices.workspaces.map(({ id, name, configDir }) => ({ id, name, configDir }));
  const configLabel = (configDir: string): string =>
    choices.configDirs.find((choice) => choice.path === configDir)?.label ?? configDir;

  async function saveWorkspaces(): Promise<void> {
    if (drafts === null) return;
    if (await apply(run((api) => api.saveAgentWorkspaces(drafts)))) setDrafts(null);
  }

  return (
    <SettingsSection title="Projects and workspaces">
      <SettingsRow
        label="Workspaces"
        description="Each workspace's agents run under its Claude config folder, such as ~/.claude-personal."
        layout="stacked"
      >
        <ul className={styles.homeList} aria-label="Workspaces">
          {editing.map((draft, index) => (
            <li key={draft.id ?? `new-${index}`} className={styles.homeRow}>
              <input
                className={styles.homeName}
                aria-label={`Name of workspace ${index + 1}`}
                value={draft.name}
                maxLength={40}
                onChange={(event) =>
                  setDrafts(editing.map((each, at) => (at === index ? { ...each, name: event.target.value } : each)))
                }
              />
              <select
                aria-label={`Claude config folder of ${draft.name || `workspace ${index + 1}`}`}
                value={draft.configDir}
                onChange={(event) =>
                  setDrafts(
                    editing.map((each, at) => (at === index ? { ...each, configDir: event.target.value } : each)),
                  )
                }
              >
                {choices.configDirs.map((choice) => (
                  <option key={choice.path} value={choice.path}>
                    {choice.label}
                  </option>
                ))}
              </select>
              <Button
                variant="quiet"
                aria-label={`Remove workspace ${draft.name || index + 1}`}
                onClick={() => setDrafts(editing.filter((_, at) => at !== index))}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
        <div className={styles.homeActions}>
          <Button
            shortcut="addWorkspace"
            disabled={choices.configDirs.length === 0}
            onClick={() =>
              setDrafts([...editing, { id: null, name: '', configDir: choices.configDirs[0]?.path ?? '' }])
            }
          >
            Add workspace
          </Button>
          {drafts !== null && (
            <>
              <Button variant="primary" shortcut="saveWorkspaces" onClick={() => void saveWorkspaces()}>
                Save workspaces
              </Button>
              <Button variant="quiet" onClick={() => setDrafts(null)}>
                Undo changes
              </Button>
            </>
          )}
        </div>
      </SettingsRow>
      <SettingsRow
        label="Project folders"
        description="A new agent tagged with a project starts in its folder, under its workspace's Claude config."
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
                    aria-label={`Choose the folder of ${project}`}
                    onClick={() => void apply(run((api) => api.chooseProjectFolder(project)))}
                  >
                    Choose folder…
                  </Button>
                  <select
                    aria-label={`Workspace of ${project}`}
                    value={home?.workspaceId ?? ''}
                    onChange={(event) =>
                      void apply(run((api) => api.setProjectWorkspace(project, event.target.value || null)))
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
                      onClick={() => void apply(run((api) => api.forgetProjectHome(project)))}
                    >
                      Forget
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </SettingsRow>
    </SettingsSection>
  );
}
