import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileViewPreferencesStore, VIEW_PREFERENCES_FILE_NAME, ViewPreferencesMessage } from './view-preferences-store';

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'mboard-view-preferences-'));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe('FileViewPreferencesStore', () => {
  it('reads none kept before anything is set, and keeps each change with the others as JSON', async () => {
    const store = new FileViewPreferencesStore(folder);
    expect(await store.read()).toEqual({});
    await Promise.all([store.set('mboard.agentsLayout', 'cards'), store.set('mboard.agentChatWidth', '480')]);
    expect(await store.read()).toEqual({ 'mboard.agentsLayout': 'cards', 'mboard.agentChatWidth': '480' });
    const onDisk = JSON.parse(await readFile(path.join(folder, VIEW_PREFERENCES_FILE_NAME), 'utf8')) as unknown;
    expect(onDisk).toEqual({ 'mboard.agentsLayout': 'cards', 'mboard.agentChatWidth': '480' });
  });

  it('reads a file that is not JSON as none kept, and starts it afresh on the next change', async () => {
    await writeFile(path.join(folder, VIEW_PREFERENCES_FILE_NAME), 'not json');
    const store = new FileViewPreferencesStore(folder);
    expect(await store.read()).toEqual({});
    await store.set('mboard.agentsLayout', 'hq');
    expect(await store.read()).toEqual({ 'mboard.agentsLayout': 'hq' });
  });
});

describe('FileViewPreferencesStore, with a file it can’t read', () => {
  it('refuses a change rather than write over it', async () => {
    const filePath = path.join(folder, VIEW_PREFERENCES_FILE_NAME);
    await writeFile(filePath, '{"mboard.agentsLayout":"hq"}');
    await chmod(filePath, 0o000);
    const store = new FileViewPreferencesStore(folder);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await expect(store.set('mboard.agentsLayout', 'cards')).rejects.toThrow(ViewPreferencesMessage.notRead);
    } finally {
      await chmod(filePath, 0o600);
    }
    expect(await readFile(filePath, 'utf8')).toBe('{"mboard.agentsLayout":"hq"}');
  });
});
