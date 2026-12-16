import { useCallback, useEffect, useRef, useState } from 'react';
import { projectHomeOf, projectSuggestions, type AgentStartChoices } from '../../domain';
import type { MboardApi } from '../../shared/contract';
import { getMboardApi } from '../mboard-api';
import { useRunCommand } from '../state/use-run-command';
import { Button } from '../ui/Button';
import styles from './SettingsDialog.module.css';
import { SettingsRow, SettingsSection } from './SettingsSection';

/**
 * Where each project's agents start (ADR 0051): for each project on the board, and each one kept before, its folder,
 * chosen with the system's folder picker, which main keeps. New agents tagged with a project start in its folder,
 * under the profile's Claude config (ADR 0061).
 */
export function ProjectHomesSection() {
  const run = useRunCommand();
  const [choices, setChoices] = useState<AgentStartChoices | null>(null);
  const [boardProjects, setBoardProjects] = useState<string[]>([]);
  const latestRead = useRef(0);

  useEffect(() => {
    let isCurrent = true;
    void run((api) => Promise.all([api.getAgentStartChoices(), api.getSnapshot()])).then((result) => {
      if (!isCurrent || !result.ok) return;
      const [loaded, snapshot] = result.value;
      setChoices(loaded);
      setBoardProjects(projectSuggestions(snapshot.tasks));
    });
    const stopFollowing = getMboardApi().onAgentStartChoices(() => {
      const thisRead = (latestRead.current += 1);
      void run((api) => api.getAgentStartChoices()).then((reread) => {
        if (isCurrent && thisRead === latestRead.current && reread.ok) setChoices(reread.value);
      });
    });
    return () => {
      isCurrent = false;
      stopFollowing();
    };
  }, [run]);

  const apply = useCallback(
    async (change: (api: MboardApi) => Promise<AgentStartChoices>): Promise<boolean> => {
      const thisChange = (latestRead.current += 1);
      const result = await run(change);
      if (result.ok && thisChange === latestRead.current) setChoices(result.value);
      return result.ok;
    },
    [run],
  );

  if (choices === null) {
    return (
      <SettingsSection title="Project folders">
        <p className={styles.note}>Loading…</p>
      </SettingsSection>
    );
  }

  const keptProjects = Object.keys(choices.projects).filter(
    (kept) => !boardProjects.some((project) => project.toLowerCase() === kept.toLowerCase()),
  );
  const projects = [...boardProjects, ...keptProjects].sort((a, b) => a.localeCompare(b));
  return (
    <SettingsSection title="Project folders">
      <SettingsRow
        label="Project folders"
        description="A new agent tagged with a project starts in its folder, under this profile's Claude config. Forget clears the folder."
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
                    onClick={() => void apply((api) => api.chooseProjectFolder(project, null))}
                  >
                    Choose folder…
                  </Button>
                  {home !== null && (
                    <Button
                      variant="quiet"
                      aria-label={`Forget where ${project}'s agents start`}
                      onClick={() => void apply((api) => api.forgetProjectHome(project))}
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
