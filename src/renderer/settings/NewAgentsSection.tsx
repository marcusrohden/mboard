import { useEffect, useId, useState } from 'react';
import { isReadableConfig, type AgentStartChoices } from '../../domain';
import { getMboardApi } from '../mboard-api';
import { ShortcutHint, shortcutAttributes, useShortcut } from '../shortcuts/shortcuts';
import { useRunCommand } from '../state/use-run-command';
import { Button } from '../ui/Button';
import styles from './SettingsDialog.module.css';
import { SettingsRow, SettingsSection } from './SettingsSection';

/**
 * The active profile's settings for new agents: the Claude config folder every one of its agents runs under (ADR 0061),
 * kept as soon as it is picked, or stepped through with ⌥⌘C, and shown as not found when mboard no longer reads it;
 * and the folder agents without a project start in (ADR 0030), such as the person's projects folder, chosen with the
 * system's folder picker, which main keeps, and cleared to make new agents ask for a folder.
 */
export function NewAgentsSection() {
  const run = useRunCommand();
  const configId = useId();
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

  async function pickConfig(configDir: string): Promise<void> {
    const result = await run((api) => api.setProfileClaudeConfig(configDir));
    if (result.ok) setChoices(result.value);
  }

  useShortcut(
    'nextClaudeConfig',
    () => {
      if (choices === null || choices.configDirs.length === 0) return;
      const paths = choices.configDirs.map((dir) => dir.path);
      const next = paths[(paths.indexOf(choices.claudeConfigDir ?? '') + 1) % paths.length];
      if (next !== undefined) void pickConfig(next);
    },
    choices !== null,
  );

  const folder = choices?.folder;
  return (
    <SettingsSection title="New agents">
      <SettingsRow
        label="Claude config"
        labelFor={configId}
        description="Every agent of this profile runs under this Claude config folder: from New agent, from a task, and Open agent's."
      >
        <select
          id={configId}
          className={styles.select}
          value={choices?.claudeConfigDir ?? ''}
          disabled={choices === null}
          {...shortcutAttributes('nextClaudeConfig')}
          onChange={(event) => void pickConfig(event.target.value)}
        >
          {(choices === null || choices.claudeConfigDir === null) && <option value="">Choose one</option>}
          {choices !== null && choices.claudeConfigDir !== null && !isReadableConfig(choices) && (
            <option value={choices.claudeConfigDir}>{`${choices.claudeConfigDir} (not found)`}</option>
          )}
          {(choices?.configDirs ?? []).map((choice) => (
            <option key={choice.path} value={choice.path}>
              {choice.label}
            </option>
          ))}
        </select>
        <ShortcutHint id="nextClaudeConfig" />
      </SettingsRow>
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
    </SettingsSection>
  );
}
