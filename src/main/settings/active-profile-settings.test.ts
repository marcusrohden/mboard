import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_AGE_THRESHOLDS, DEFAULT_AGENT_SETTINGS } from '../../domain';
import { PROFILES_FILE_NAME } from '../profiles/profile-store';
import { createProfileSettings } from '../test-support/profile-settings';
import { createTemporaryFolder, removeTemporaryFolder } from '../test-support/temporary-folder';
import { SETTINGS_FILE_NAME } from './settings-store';

const THRESHOLDS = { nudgeFrom: 3, stallingFrom: 5, staleFrom: 10 };
const AGENT = { columns: ['Done' as const] };

describe('ActiveProfileSettings', () => {
  let userData: string;

  beforeEach(async () => {
    userData = await createTemporaryFolder('mboard-active-profile-');
  });

  afterEach(async () => {
    await removeTemporaryFolder(userData);
  });

  async function readJson(fileName: string): Promise<Record<string, unknown>> {
    return JSON.parse(await readFile(path.join(userData, fileName), 'utf8'));
  }

  it('reads an earlier mboard’s settings.json exactly as it did', async () => {
    const legacy = {
      boardPath: '/Vault/Board',
      openAtLogin: false,
      ageThresholds: THRESHOLDS,
      agent: AGENT,
      windowBounds: { x: 1, y: 2, width: 3, height: 4 },
    };
    await writeFile(path.join(userData, SETTINGS_FILE_NAME), JSON.stringify(legacy));
    expect(await createProfileSettings(userData).settings.read()).toEqual({
      ...legacy,
      agentStart: { folder: null, configDir: null, workspaces: null, projects: {}, defaultWorkspaceId: null },
    });
  });

  it('writes the board settings to the active profile, and the shared ones to settings.json', async () => {
    const { settings, profiles } = createProfileSettings(userData);

    const updated = await settings.update({
      boardPath: '/Vault/Work',
      ageThresholds: THRESHOLDS,
      agent: AGENT,
      openAtLogin: false,
      windowBounds: { x: 1, y: 2, width: 3, height: 4 },
    });

    expect(updated).toEqual({
      boardPath: '/Vault/Work',
      ageThresholds: THRESHOLDS,
      agent: AGENT,
      agentStart: { folder: null, configDir: null, workspaces: null, projects: {}, defaultWorkspaceId: null },
      openAtLogin: false,
      windowBounds: { x: 1, y: 2, width: 3, height: 4 },
    });
    expect(await readJson(SETTINGS_FILE_NAME)).toEqual({
      openAtLogin: false,
      windowBounds: { x: 1, y: 2, width: 3, height: 4 },
    });
    expect((await profiles.load()).profiles[0]).toMatchObject({
      boardPath: '/Vault/Work',
      ageThresholds: THRESHOLDS,
      agent: AGENT,
    });
  });

  it('follows the active profile, sharing open at login and the window bounds', async () => {
    const { settings, profiles } = createProfileSettings(userData);
    await settings.update({ boardPath: '/Vault/Work', ageThresholds: THRESHOLDS, openAtLogin: false });

    await profiles.create('Personal');

    expect(await settings.read()).toEqual({
      boardPath: null,
      ageThresholds: DEFAULT_AGE_THRESHOLDS,
      agent: DEFAULT_AGENT_SETTINGS,
      agentStart: { folder: null, configDir: null, workspaces: null, projects: {}, defaultWorkspaceId: null },
      openAtLogin: false,
    });
    await settings.update({ boardPath: '/Vault/Personal' });
    const saved = (await readJson(PROFILES_FILE_NAME)) as { profiles: Array<{ boardPath: string }> };
    expect(saved.profiles.map((profile) => profile.boardPath)).toEqual(['/Vault/Work', '/Vault/Personal']);
  });

  it('leaves profiles.json alone for a window move', async () => {
    const { settings } = createProfileSettings(userData);
    await settings.read();
    const before = await readFile(path.join(userData, PROFILES_FILE_NAME), 'utf8');
    await settings.update({ windowBounds: { x: 5, y: 6, width: 700, height: 500 } });
    expect(await readFile(path.join(userData, PROFILES_FILE_NAME), 'utf8')).toBe(before);
  });
});
