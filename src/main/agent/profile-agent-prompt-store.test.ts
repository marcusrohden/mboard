import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_PROMPT, latestVersion, type AgentPromptLibrary } from '../../domain';
import { FakeClock } from '../platform/testing/fakes';
import { PROFILES_FOLDER_NAME } from '../profiles/profile-data';
import { createProfileSettings, type ProfileSettingsKit } from '../test-support/profile-settings';
import { createTemporaryFolder, listFilesRecursively, removeTemporaryFolder } from '../test-support/temporary-folder';
import { AGENT_PROMPTS_FILE_NAME } from './agent-prompt-store';
import { ProfileAgentPromptStore } from './profile-agent-prompt-store';

const EARLIER_LIBRARY = `${JSON.stringify(
  {
    prompts: [
      {
        id: 'timesheet',
        versions: [{ number: 1, name: 'Timesheet', text: 'List my work.', savedAt: '2026-11-20T09:00:00' }],
      },
    ],
    selectedId: 'timesheet',
  },
  null,
  2,
)}\n`;

function texts(library: AgentPromptLibrary): string[] {
  return library.prompts.map((prompt) => latestVersion(prompt).text);
}

describe('ProfileAgentPromptStore', () => {
  let userData: string;
  let kit: ProfileSettingsKit;
  let ids: number;

  function store(): ProfileAgentPromptStore {
    return new ProfileAgentPromptStore({
      userDataPath: userData,
      clock: new FakeClock('2026-11-23T09:30:00'),
      profiles: kit.profiles,
      legacyPrompt: () => kit.appSettings.legacyAgentPrompt(),
      newId: () => `prompt-${(ids += 1)}`,
    });
  }

  beforeEach(async () => {
    userData = await createTemporaryFolder('mboard-profile-prompts-');
    kit = createProfileSettings(userData);
    ids = 0;
  });

  afterEach(async () => {
    await removeTemporaryFolder(userData);
  });

  it("keeps the first profile's prompts where an earlier mboard saved them, untouched", async () => {
    const promptsPath = path.join(userData, AGENT_PROMPTS_FILE_NAME);
    await writeFile(promptsPath, EARLIER_LIBRARY);

    expect(texts(await store().load())).toEqual(['List my work.']);
    expect(await readFile(promptsPath, 'utf8')).toBe(EARLIER_LIBRARY);
  });

  it('gives each later profile prompts of its own, starting from the default prompt', async () => {
    await writeFile(path.join(userData, AGENT_PROMPTS_FILE_NAME), EARLIER_LIBRARY);
    const prompts = store();
    await kit.profiles.create('Personal');

    const personal = await prompts.create({ name: 'Standup', text: 'Summarise yesterday.' });

    expect(texts(personal)).toEqual([DEFAULT_AGENT_PROMPT, 'Summarise yesterday.']);
    expect(await listFilesRecursively(userData)).toContain(
      `${PROFILES_FOLDER_NAME}/profile-1/${AGENT_PROMPTS_FILE_NAME}`,
    );
    await kit.profiles.activate('default');
    expect(texts(await prompts.load())).toEqual(['List my work.']);
    expect(await readFile(path.join(userData, AGENT_PROMPTS_FILE_NAME), 'utf8')).toBe(EARLIER_LIBRARY);
  });

  it('starts the first profile from the prompt settings.json kept, before prompts had a file', async () => {
    await writeFile(
      path.join(userData, 'settings.json'),
      JSON.stringify({ agent: { command: 'claude', prompt: 'My own prompt' } }),
    );
    expect(texts(await store().load())).toEqual(['My own prompt']);
  });

  it("reads the active profile's prompt text when the agent opens", async () => {
    const prompts = store();
    await prompts.load();
    await kit.profiles.create('Personal');
    const personal = await prompts.create({ name: 'Standup', text: 'Summarise yesterday.' });

    await expect(prompts.promptText(personal.selectedId)).resolves.toBe('Summarise yesterday.');
    await kit.profiles.activate('default');
    await expect(prompts.promptText(personal.selectedId)).rejects.toThrow(/no longer exists/);
  });
});
