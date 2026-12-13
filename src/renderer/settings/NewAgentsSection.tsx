import { useEffect, useState } from 'react';
import { useRunCommand } from '../state/use-run-command';
import { Button } from '../ui/Button';
import styles from './SettingsDialog.module.css';
import { SettingsRow, SettingsSection } from './SettingsSection';

/**
 * The active profile's default folder for new agents (ADR 0030), such as the person's projects folder: chosen with
 * the system's folder picker, which main keeps, and cleared to make new agents ask for a folder. New agents start
 * there and are first asked which project in it to work on.
 */
export function NewAgentsSection() {
  const run = useRunCommand();
  const [folder, setFolder] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    let isCurrent = true;
    void run((api) => api.getAgentStartChoices()).then((result) => {
      if (isCurrent && result.ok) setFolder(result.value.folder);
    });
    return () => {
      isCurrent = false;
    };
  }, [run]);

  async function choose(): Promise<void> {
    const result = await run((api) => api.chooseAgentStartFolder());
    if (result.ok) setFolder(result.value);
  }

  async function clear(): Promise<void> {
    const result = await run((api) => api.clearAgentStartFolder());
    if (result.ok) setFolder(null);
  }

  return (
    <SettingsSection title="New agents">
      <SettingsRow
        label="Default folder"
        description={
          <>
            New agents start here and are first asked which project folder to work on.{' '}
            <code className={styles.path}>
              {folder === undefined ? 'Loading…' : (folder ?? 'None: each new agent asks for a folder')}
            </code>
          </>
        }
        layout="stacked"
      >
        <Button shortcut="chooseAgentFolder" disabled={folder === undefined} onClick={() => void choose()}>
          Choose folder…
        </Button>
        {folder != null && (
          <Button shortcut="clearAgentFolder" onClick={() => void clear()}>
            Clear
          </Button>
        )}
      </SettingsRow>
    </SettingsSection>
  );
}
