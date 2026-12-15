import { useEffect, useId, useState } from 'react';
import type { AgentStartChoices } from '../../domain';
import { getMboardApi } from '../mboard-api';
import { ShortcutHint, shortcutAttributes, useShortcut } from '../shortcuts/shortcuts';
import { useRunCommand } from '../state/use-run-command';
import { Button } from '../ui/Button';
import styles from './SettingsDialog.module.css';
import { SettingsRow, SettingsSection } from './SettingsSection';

/**
 * The active profile's defaults for new agents: the folder agents without a project start in (ADR 0030), such as the
 * person's projects folder, chosen with the system's folder picker, which main keeps, and cleared to make new agents
 * ask for a folder; and the default workspace (ADR 0057), that of every project without one of its own, and the one
 * agents without a project and Open agent's run under, kept as soon as it is picked, or stepped through with ⌥⌘W.
 */
export function NewAgentsSection() {
  const run = useRunCommand();
  const workspaceId = useId();
  const [choices, setChoices] = useState<AgentStartChoices | null>(null);

  useEffect(() => {
    let isCurrent = true;
    let reads = 0;
    const read = (): void => {
      reads += 1;
      const thisRead = reads;
      void run((api) => api.getAgentStartChoices()).then((result) => {
        if (isCurrent && thisRead === reads && result.ok) setChoices(result.value);
      });
    };
    const stopFollowing = getMboardApi().onAgentStartChoices(read);
    read();
    return () => {
      isCurrent = false;
      stopFollowing();
    };
  }, [run]);

  async function choose(): Promise<void> {
    const result = await run((api) => api.chooseAgentStartFolder());
    if (result.ok) setChoices((current) => (current === null ? current : { ...current, folder: result.value }));
  }

  async function clear(): Promise<void> {
    const result = await run((api) => api.clearAgentStartFolder());
    if (result.ok) setChoices((current) => (current === null ? current : { ...current, folder: null }));
  }

  async function pickWorkspace(id: string | null): Promise<void> {
    const result = await run((api) => api.setDefaultWorkspace(id));
    if (result.ok) setChoices(result.value);
  }

  useShortcut(
    'nextDefaultWorkspace',
    () => {
      if (choices === null) return;
      const ids = [null, ...choices.workspaces.map((workspace) => workspace.id)];
      void pickWorkspace(ids[(ids.indexOf(choices.defaultWorkspaceId) + 1) % ids.length] ?? null);
    },
    choices !== null,
  );

  const folder = choices?.folder;
  return (
    <SettingsSection title="New agents">
      <SettingsRow
        label="Default folder"
        description={
          <>
            New agents without a project start here.{' '}
            <code className={styles.path}>
              {choices === null ? 'Loading…' : (folder ?? 'None: each new agent asks for a folder')}
            </code>
          </>
        }
        layout="stacked"
      >
        <Button shortcut="chooseAgentFolder" disabled={choices === null} onClick={() => void choose()}>
          Choose folder…
        </Button>
        {folder != null && (
          <Button shortcut="clearAgentFolder" onClick={() => void clear()}>
            Clear
          </Button>
        )}
      </SettingsRow>
      <SettingsRow
        label="Default workspace"
        labelFor={workspaceId}
        description="Projects without a workspace of their own are in this one. Agents without a project, and Open agent's, run under its Claude config."
      >
        <select
          id={workspaceId}
          className={styles.select}
          value={choices?.defaultWorkspaceId ?? ''}
          disabled={choices === null}
          {...shortcutAttributes('nextDefaultWorkspace')}
          onChange={(event) => void pickWorkspace(event.target.value || null)}
        >
          <option value="">None</option>
          {(choices?.workspaces ?? []).map((workspace) => (
            <option key={workspace.id} value={workspace.id}>
              {workspace.name}
            </option>
          ))}
        </select>
        <ShortcutHint id="nextDefaultWorkspace" />
      </SettingsRow>
    </SettingsSection>
  );
}
