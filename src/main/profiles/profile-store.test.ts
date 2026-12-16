import { chmod, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_AGE_THRESHOLDS,
  DEFAULT_AGENT_SETTINGS,
  DEFAULT_AGENT_START_SETTINGS,
  LEGACY_PROFILE_ID,
  ProfileMessage,
  activeProfile,
  type ProfileLibrary,
} from '../../domain';
import { SETTINGS_FILE_NAME, SettingsStoreMessage } from '../settings/settings-store';
import { createProfileSettings } from '../test-support/profile-settings';
import { createTemporaryFolder, removeTemporaryFolder } from '../test-support/temporary-folder';
import { FileProfileStore, PROFILES_FILE_NAME, ProfileStoreMessage, unreadableProfilesFileName } from './profile-store';

const NOW = new Date(2026, 10, 16, 9, 30, 0);
const LEGACY_SETTINGS = {
  boardPath: '/Users/me/Vault/Work board',
  openAtLogin: false,
  ageThresholds: { nudgeFrom: 3, stallingFrom: 5, staleFrom: 10 },
  agent: { terminal: 'Terminal', command: 'claude-work', prompt: 'My own prompt', columns: ['In progress', 'Done'] },
};

const isRunningAsRoot = process.getuid?.() === 0;

describe('FileProfileStore', () => {
  let userData: string;

  beforeEach(async () => {
    userData = await createTemporaryFolder('mboard-profiles-');
  });

  afterEach(async () => {
    await removeTemporaryFolder(userData);
  });

  async function savedFile(): Promise<ProfileLibrary> {
    return JSON.parse(await readFile(path.join(userData, PROFILES_FILE_NAME), 'utf8'));
  }

  it('makes the first profile from the board an earlier mboard kept, losing none of it, and saves it', async () => {
    const settingsText = JSON.stringify(LEGACY_SETTINGS);
    await writeFile(path.join(userData, SETTINGS_FILE_NAME), settingsText);
    const { profiles } = createProfileSettings(userData);

    const library = await profiles.load();

    expect(library).toEqual({
      profiles: [
        {
          id: LEGACY_PROFILE_ID,
          name: 'Work board',
          boardPath: LEGACY_SETTINGS.boardPath,
          ageThresholds: LEGACY_SETTINGS.ageThresholds,
          agent: { columns: ['In progress', 'Done'] },
          agentStart: { folder: null, claudeConfigDir: null, projects: {} },
        },
      ],
      activeId: LEGACY_PROFILE_ID,
    });
    expect(await savedFile()).toEqual(library);
    expect(await readFile(path.join(userData, SETTINGS_FILE_NAME), 'utf8')).toBe(settingsText);
  });

  it('starts with one Default profile, without a board, on a first launch', async () => {
    const library = await createProfileSettings(userData).profiles.load();
    expect(activeProfile(library)).toEqual({
      id: LEGACY_PROFILE_ID,
      name: 'Default',
      boardPath: null,
      ageThresholds: DEFAULT_AGE_THRESHOLDS,
      agent: DEFAULT_AGENT_SETTINGS,
      agentStart: { folder: null, claudeConfigDir: null, projects: {} },
    });
  });

  it('reads the saved profiles from then on, whatever settings.json says', async () => {
    const { profiles } = createProfileSettings(userData);
    const started = await profiles.load();
    await writeFile(path.join(userData, SETTINGS_FILE_NAME), JSON.stringify({ boardPath: '/Elsewhere' }));
    await expect(createProfileSettings(userData).profiles.load()).resolves.toEqual(started);
  });

  it('creates, renames, activates and deletes profiles, and reads them back', async () => {
    const { profiles } = createProfileSettings(userData);
    await profiles.load();

    const created = await profiles.create('  Personal ');
    expect(created.activeId).toBe('profile-1');
    expect(activeProfile(created).name).toBe('Personal');
    await profiles.updateActive({ boardPath: '/Vault/Personal' });
    await profiles.rename(LEGACY_PROFILE_ID, 'Work');
    await profiles.activate(LEGACY_PROFILE_ID);
    const afterDelete = await profiles.remove('profile-1');

    expect(afterDelete).toEqual(await savedFile());
    expect(afterDelete.profiles.map((profile) => profile.name)).toEqual(['Work']);
    expect(afterDelete.activeId).toBe(LEGACY_PROFILE_ID);
    await expect(profiles.remove(LEGACY_PROFILE_ID)).rejects.toThrow(ProfileMessage.lastProfile);
  });

  it('changes the agent start settings of any profile, the active one for none, keeping the rest', async () => {
    const { profiles } = createProfileSettings(userData);
    await profiles.load();
    await profiles.create('Personal');
    await profiles.updateAgentStart(null, () => ({ claudeConfigDir: '/Users/me/.claude-personal' }));
    await profiles.updateAgentStart(LEGACY_PROFILE_ID, ({ projects }) => ({
      projects: { ...projects, BSA: { folder: '/Users/me/BSA' } },
    }));

    const [legacy, personal] = (await savedFile()).profiles;
    expect(personal?.agentStart).toEqual({
      ...DEFAULT_AGENT_START_SETTINGS,
      claudeConfigDir: '/Users/me/.claude-personal',
    });
    expect(legacy?.agentStart.projects).toEqual({ BSA: { folder: '/Users/me/BSA' } });
    expect((await savedFile()).activeId).toBe('profile-1');
    await expect(profiles.updateAgentStart('gone', () => ({ folder: null }))).rejects.toThrow(ProfileMessage.missing);
  });

  it('works out each agent start change from the settings as saved then, so changes made together all land', async () => {
    const { profiles } = createProfileSettings(userData);
    await profiles.load();
    await Promise.all(
      ['A', 'B', 'C'].map((project) =>
        profiles.updateAgentStart(null, ({ projects }) => ({
          projects: { ...projects, [project]: { folder: `/Users/me/${project}` } },
        })),
      ),
    );
    expect(Object.keys((await savedFile()).profiles[0]?.agentStart.projects ?? {})).toEqual(['A', 'B', 'C']);
  });

  it.skipIf(isRunningAsRoot)('writes nothing for an agent start change that changes nothing', async () => {
    const { profiles } = createProfileSettings(userData);
    await profiles.load();
    await chmod(userData, 0o500);
    try {
      await expect(profiles.updateAgentStart(null, () => null)).resolves.toBeTruthy();
    } finally {
      await chmod(userData, 0o700);
    }
  });

  it('refuses what it cannot do, without writing', async () => {
    const { profiles } = createProfileSettings(userData);
    const started = await profiles.load();

    await expect(profiles.create('default')).rejects.toThrow(/already a profile called “Default”/);
    await expect(profiles.rename('gone', 'X')).rejects.toThrow(ProfileMessage.missing);
    await expect(profiles.activate('gone')).rejects.toThrow(ProfileMessage.missing);
    expect(await savedFile()).toEqual(started);
  });

  it('runs changes one at a time, so none is lost', async () => {
    const { profiles } = createProfileSettings(userData);
    await Promise.all(['A', 'B', 'C', 'D'].map((name) => profiles.create(name)));
    expect((await savedFile()).profiles).toHaveLength(5);
  });

  it('moves a file it cannot make sense of aside, and starts again from settings.json', async () => {
    await writeFile(path.join(userData, SETTINGS_FILE_NAME), JSON.stringify(LEGACY_SETTINGS));
    await writeFile(path.join(userData, PROFILES_FILE_NAME), '{ "profiles": [ broken');

    const library = await createProfileSettings(userData).profiles.load();

    expect(activeProfile(library).boardPath).toBe(LEGACY_SETTINGS.boardPath);
    const asideName = unreadableProfilesFileName(NOW);
    expect(await readdir(userData)).toContain(asideName);
    expect(await readFile(path.join(userData, asideName), 'utf8')).toBe('{ "profiles": [ broken');
  });

  it.skipIf(isRunningAsRoot)(
    'makes no profile while settings.json cannot be read, so a later launch still finds the board',
    async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const settingsPath = path.join(userData, SETTINGS_FILE_NAME);
      await writeFile(settingsPath, JSON.stringify(LEGACY_SETTINGS));
      await chmod(settingsPath, 0o000);

      try {
        await expect(createProfileSettings(userData).profiles.load()).rejects.toThrow(SettingsStoreMessage.notRead);
      } finally {
        await chmod(settingsPath, 0o644);
      }
      expect(await readdir(userData)).toEqual([SETTINGS_FILE_NAME]);
      const library = await createProfileSettings(userData).profiles.load();
      expect(activeProfile(library).boardPath).toBe(LEGACY_SETTINGS.boardPath);
    },
  );

  it.skipIf(isRunningAsRoot)('leaves settings.json as it was when the first profile cannot be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const settingsPath = path.join(userData, SETTINGS_FILE_NAME);
    const settingsText = JSON.stringify(LEGACY_SETTINGS);
    await writeFile(settingsPath, settingsText);
    await chmod(userData, 0o555);

    try {
      await expect(createProfileSettings(userData).profiles.load()).rejects.toThrow(ProfileStoreMessage.notSaved);
    } finally {
      await chmod(userData, 0o755);
    }
    expect(await readdir(userData)).toEqual([SETTINGS_FILE_NAME]);
    expect(await readFile(settingsPath, 'utf8')).toBe(settingsText);
  });

  it('says so in plain words when the profiles cannot be saved', async () => {
    await writeFile(path.join(userData, SETTINGS_FILE_NAME), '{}');
    const profiles = new FileProfileStore({
      userDataPath: path.join(userData, SETTINGS_FILE_NAME, 'not-a-folder'),
      clock: { now: () => NOW },
      legacyBoardSettings: async () => ({
        boardPath: null,
        ageThresholds: DEFAULT_AGE_THRESHOLDS,
        agent: DEFAULT_AGENT_SETTINGS,
        agentStart: DEFAULT_AGENT_START_SETTINGS,
      }),
    });

    await expect(profiles.load()).rejects.toThrow(ProfileStoreMessage.notSaved);
  });
});
