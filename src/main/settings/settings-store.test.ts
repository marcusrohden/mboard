import { chmod, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGE_THRESHOLDS, DEFAULT_AGENT_PROMPT, DEFAULT_AGENT_SETTINGS } from '../../domain';
import { createTemporaryFolder, listFilesRecursively, removeTemporaryFolder } from '../test-support/temporary-folder';
import { FileAppSettingsStore, SETTINGS_FILE_NAME, SettingsStoreMessage, sanitiseAppSettings } from './settings-store';

const LEGACY_SETTINGS = {
  boardPath: '/Users/me/Vault/Board',
  openAtLogin: false,
  ageThresholds: { nudgeFrom: 3, stallingFrom: 5, staleFrom: 10 },
  agent: { terminal: 'Terminal', command: 'claude-personal', prompt: 'My own prompt', columns: ['Done'] },
  windowBounds: { x: 10, y: 20, width: 900, height: 700 },
};

const isRunningAsRoot = process.getuid?.() === 0;

describe('FileAppSettingsStore', () => {
  let userData: string;
  let settingsPath: string;

  beforeEach(async () => {
    userData = await createTemporaryFolder('mboard-settings-');
    settingsPath = path.join(userData, SETTINGS_FILE_NAME);
  });

  afterEach(async () => {
    await removeTemporaryFolder(userData);
  });

  it('reads the defaults when there is no settings file', async () => {
    expect(await new FileAppSettingsStore(userData).read()).toEqual({ openAtLogin: true });
  });

  it.each([
    ['invalid JSON', '{ openAtLogin: '],
    ['an array', '[1, 2]'],
    ['a string', '"hello"'],
    ['null', 'null'],
  ])('reads the defaults when the file holds %s', async (_description, content) => {
    await writeFile(settingsPath, content);
    expect(await new FileAppSettingsStore(userData).read()).toEqual({ openAtLogin: true });
  });

  it('keeps valid fields and defaults only the invalid ones', () => {
    expect(sanitiseAppSettings({ openAtLogin: 'yes', windowBounds: { x: 1 } })).toEqual({ openAtLogin: true });
    expect(sanitiseAppSettings({ openAtLogin: false, windowBounds: { x: 1, y: 2, width: 0, height: 4 } })).toEqual({
      openAtLogin: false,
    });
  });

  it('keeps the agents’ system prompt shared by every profile, and drops it when blank or set to none', async () => {
    const store = new FileAppSettingsStore(userData);
    await store.update({ agentSystemPrompt: 'Use pnpm.\nNever push.' });
    expect((await store.read()).agentSystemPrompt).toBe('Use pnpm.\nNever push.');
    await store.update({ agentSystemPrompt: null });
    expect(await store.read()).toEqual({ openAtLogin: true });
    expect(sanitiseAppSettings({ openAtLogin: true, agentSystemPrompt: '   ' })).toEqual({ openAtLogin: true });
  });

  it('merges an update into the stored settings and writes them atomically', async () => {
    const store = new FileAppSettingsStore(userData);
    await store.update({ openAtLogin: false });
    const updated = await store.update({ windowBounds: { x: 10, y: 20, width: 900, height: 700 } });

    const expected = { openAtLogin: false, windowBounds: { x: 10, y: 20, width: 900, height: 700 } };
    expect(updated).toEqual(expected);
    expect(JSON.parse(await readFile(settingsPath, 'utf8'))).toEqual(expected);
    expect(await new FileAppSettingsStore(userData).read()).toEqual(expected);
    expect(await listFilesRecursively(userData)).toEqual([SETTINGS_FILE_NAME]);
  });

  it('does not lose either of two concurrent updates', async () => {
    const store = new FileAppSettingsStore(userData);
    await Promise.all([
      store.update({ windowBounds: { x: 1, y: 2, width: 3, height: 4 } }),
      store.update({ openAtLogin: false }),
    ]);
    expect(await store.read()).toEqual({ openAtLogin: false, windowBounds: { x: 1, y: 2, width: 3, height: 4 } });
  });

  it('creates the user-data folder when it is missing', async () => {
    const store = new FileAppSettingsStore(path.join(userData, 'nested', 'user-data'));
    await store.update({ openAtLogin: false });
    expect(await store.read()).toEqual({ openAtLogin: false });
  });

  it('reads the board an earlier mboard kept, for the first profile', async () => {
    await writeFile(settingsPath, JSON.stringify(LEGACY_SETTINGS));
    expect(await new FileAppSettingsStore(userData).legacyBoardSettings()).toEqual({
      boardPath: LEGACY_SETTINGS.boardPath,
      ageThresholds: LEGACY_SETTINGS.ageThresholds,
      agent: { columns: ['Done'] },
      agentStart: { folder: null, configDir: null, workspaces: null, projects: {}, defaultWorkspaceId: null },
    });
  });

  it('reads default board settings when there were none', async () => {
    expect(await new FileAppSettingsStore(userData).legacyBoardSettings()).toEqual({
      boardPath: null,
      ageThresholds: DEFAULT_AGE_THRESHOLDS,
      agent: DEFAULT_AGENT_SETTINGS,
      agentStart: { folder: null, configDir: null, workspaces: null, projects: {}, defaultWorkspaceId: null },
    });
  });

  it('writes the board an earlier mboard kept back untouched, so a downgrade still finds it', async () => {
    await writeFile(settingsPath, JSON.stringify(LEGACY_SETTINGS));
    await new FileAppSettingsStore(userData).update({ openAtLogin: true });
    expect(JSON.parse(await readFile(settingsPath, 'utf8'))).toEqual({ ...LEGACY_SETTINGS, openAtLogin: true });
  });

  it.skipIf(isRunningAsRoot)(
    'never writes over a settings file it cannot read, nor makes a profile from it',
    async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const text = JSON.stringify(LEGACY_SETTINGS);
      await writeFile(settingsPath, text);
      await chmod(settingsPath, 0o000);
      const store = new FileAppSettingsStore(userData);

      try {
        await expect(store.read()).resolves.toEqual({ openAtLogin: true });
        await expect(store.legacyBoardSettings()).rejects.toThrow(SettingsStoreMessage.notRead);
        await expect(store.update({ openAtLogin: true })).rejects.toThrow(SettingsStoreMessage.notRead);
      } finally {
        await chmod(settingsPath, 0o644);
      }
      expect(await readFile(settingsPath, 'utf8')).toBe(text);
    },
  );

  it('reads the agent prompt an earlier version kept, falling back to the default prompt', async () => {
    const store = new FileAppSettingsStore(userData);
    await expect(store.legacyAgentPrompt()).resolves.toBe(DEFAULT_AGENT_PROMPT);
    await writeFile(settingsPath, JSON.stringify({ agent: { command: 'claude', prompt: 'My own prompt' } }));
    await expect(store.legacyAgentPrompt()).resolves.toBe('My own prompt');
    await writeFile(settingsPath, '{ broken');
    await expect(store.legacyAgentPrompt()).resolves.toBe(DEFAULT_AGENT_PROMPT);
  });
});
