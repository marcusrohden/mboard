import { useEffect, useId, useRef, useState } from 'react';
import { COLUMNS, MAX_SYSTEM_PROMPT_LENGTH, agentSettingsProblem, type AgentSettings, type Status } from '../../domain';
import { useRunCommand } from '../state/use-run-command';
import fields from '../ui/fields.module.css';
import styles from './SettingsDialog.module.css';
import { SettingsRow, SettingsSection } from './SettingsSection';

/**
 * Settings for the agents mboard starts, in two groups. Agent: the system prompt every agent mboard starts is given,
 * shared by every profile (ADR 0057), kept when its box loses focus or when Settings closes, once, and put back when
 * it can't be kept; the box then shows it as main kept it. Tasks: the columns whose tasks follow **Open agent**'s prompt, each saved as soon as it is ticked;
 * the last ticked column can't be unticked. The prompts themselves are kept in the Open agent dialog.
 */
export function AgentSection() {
  const run = useRunCommand();
  const promptId = useId();
  const promptHintId = useId();
  const [settings, setSettings] = useState<AgentSettings | null>(null);
  const [savedPrompt, setSavedPrompt] = useState<string | null | undefined>(undefined);
  const [prompt, setPrompt] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const pending = useRef({ prompt, savedPrompt });
  pending.current = { prompt, savedPrompt };
  const sending = useRef<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    void run((api) => Promise.all([api.getAgentSettings(), api.getAgentSystemPrompt()])).then((result) => {
      if (!isMounted || !result.ok) return;
      const [loaded, systemPrompt] = result.value;
      setSettings(loaded);
      setSavedPrompt(systemPrompt);
      setPrompt(systemPrompt ?? '');
    });
    return () => {
      isMounted = false;
    };
  }, [run]);

  useEffect(
    () => () => {
      const latest = pending.current;
      if (latest.prompt === sending.current) return;
      if (latest.savedPrompt !== undefined && hasChanged(latest.prompt, latest.savedPrompt)) {
        void run((api) => api.setAgentSystemPrompt(latest.prompt));
      }
    },
    [run],
  );

  async function keepPrompt(): Promise<void> {
    if (savedPrompt === undefined || !hasChanged(prompt, savedPrompt)) return;
    sending.current = prompt;
    const result = await run((api) => api.setAgentSystemPrompt(prompt));
    sending.current = null;
    if (!result.ok) {
      setPrompt(savedPrompt ?? '');
      return;
    }
    setSavedPrompt(result.value);
    setPrompt((current) => (current === prompt ? (result.value ?? '') : current));
  }

  async function toggleColumn(column: Status, isIncluded: boolean): Promise<void> {
    if (settings === null) return;
    const next = {
      columns: COLUMNS.filter((each) => (each === column ? isIncluded : settings.columns.includes(each))),
    };
    const found = agentSettingsProblem(next);
    setProblem(found);
    if (found !== null) return;
    setSettings(next);
    const result = await run((api) => api.setAgentSettings(next));
    if (result.ok) setSettings(result.value);
  }

  if (settings === null) {
    return (
      <SettingsSection title="Agent">
        <SettingsRow label="Loading…" />
      </SettingsSection>
    );
  }

  return (
    <>
      <SettingsSection
        title="Agent"
        note="Every agent mboard starts runs through Herdr: from New agent, from a task, and from Open agent, which starts in the board folder. Each runs under the profile's Claude config, set below."
      >
        <SettingsRow
          label="System prompt"
          labelFor={promptId}
          description={
            <span id={promptHintId}>
              Added to Claude&apos;s system prompt for every agent mboard starts, in every profile. Kept when you leave
              the box. Agents already running keep the one they started with.
            </span>
          }
          layout="stacked"
        >
          <textarea
            id={promptId}
            className={styles.systemPrompt}
            value={prompt}
            maxLength={MAX_SYSTEM_PROMPT_LENGTH}
            rows={5}
            placeholder="None: agents start with Claude Code's own system prompt."
            aria-describedby={promptHintId}
            onChange={(event) => setPrompt(event.target.value)}
            onBlur={() => void keepPrompt()}
          />
        </SettingsRow>
      </SettingsSection>
      <SettingsSection
        title="Tasks"
        note={
          problem !== null ? (
            <p role="alert" className={fields.error}>
              {problem}
            </p>
          ) : (
            'Your prompts are saved in the Open agent dialog, which keeps a version of each prompt for every save.'
          )
        }
      >
        <SettingsRow
          label="Tasks from"
          description="Open agent's first message is the prompt, then the tasks in these columns, grouped by project."
          layout="stacked"
        >
          <div role="group" aria-label="Agent column options" className={styles.choices}>
            {COLUMNS.map((column) => {
              const isIncluded = settings.columns.includes(column);
              const isLast = isIncluded && settings.columns.length === 1;
              return (
                <label
                  key={column}
                  className={styles.choice}
                  title={isLast ? 'The agent needs at least one column.' : undefined}
                >
                  <input
                    type="checkbox"
                    className={styles.checkbox}
                    checked={isIncluded}
                    disabled={isLast}
                    onChange={(event) => void toggleColumn(column, event.target.checked)}
                  />
                  {column}
                </label>
              );
            })}
          </div>
        </SettingsRow>
      </SettingsSection>
    </>
  );
}

/** Whether `text` as typed would keep something other than `saved`; blank text keeps none. */
function hasChanged(text: string, saved: string | null): boolean {
  return (text.trim() === '' ? null : text) !== saved;
}
