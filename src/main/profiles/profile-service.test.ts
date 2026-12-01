import { existsSync } from 'node:fs';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEGACY_PROFILE_ID, ProfileMessage, type AgeThresholds, type ProfileList } from '../../domain';
import type { AppState } from '../../shared/contract';
import { AGENT_PROMPTS_FILE_NAME } from '../agent/agent-prompt-store';
import { FileBoardService } from '../board/board-service';
import { StoredAgeThresholds } from '../settings/age-thresholds-setting';
import { FileBoardSetupService } from '../setup/board-setup-service';
import { FakeClock, taskFileText, writeBoardFile } from '../test-support/board-test-kit';
import { inertFolderWatch } from '../test-support/folder-watching';
import { createProfileSettings, type ProfileSettingsKit } from '../test-support/profile-settings';
import { createTemporaryFolder, listFilesRecursively, removeTemporaryFolder } from '../test-support/temporary-folder';
import { FolderTrash } from '../trash/folder-trash';
import { PROFILES_FOLDER_NAME, profileDataFolder, trashProfileData } from './profile-data';
import { ProfileService } from './profile-service';

const WORK_THRESHOLDS: AgeThresholds = { nudgeFrom: 3, stallingFrom: 5, staleFrom: 10 };

describe('ProfileService', () => {
  let root: string;
  let userData: string;
  let trashFolder: string;
  let workBoard: string;
  let kit: ProfileSettingsKit;
  let board: FileBoardService;
  let setup: FileBoardSetupService;
  let ageThresholds: StoredAgeThresholds;
  let profiles: ProfileService;
  let followed: number;

  async function folder(...segments: string[]): Promise<string> {
    const folderPath = path.join(...segments);
    await mkdir(folderPath, { recursive: true });
    return folderPath;
  }

  beforeEach(async () => {
    root = await createTemporaryFolder('mboard-profile-service-');
    userData = await folder(root, 'user-data');
    trashFolder = path.join(root, 'Trash');
    workBoard = await folder(root, 'Vault', 'Work');
    await folder(root, 'Vault', '.obsidian');
    await writeBoardFile(workBoard, 'tasks/Fix login.md', taskFileText({ title: 'Fix login', status: 'To do' }));
    await writeFile(
      path.join(userData, 'settings.json'),
      JSON.stringify({ boardPath: workBoard, ageThresholds: WORK_THRESHOLDS, openAtLogin: false }),
    );
    kit = createProfileSettings(userData);
    const trash = new FolderTrash(trashFolder);
    board = new FileBoardService({
      clock: new FakeClock(new Date(2026, 10, 16, 9, 30, 0)),
      trash,
      watchFolder: inertFolderWatch,
    });
    setup = new FileBoardSetupService({
      settings: kit.settings,
      board,
      boardFolderOwners: kit.boardFolderOwners,
    });
    ageThresholds = new StoredAgeThresholds(kit.settings);
    followed = 0;
    profiles = new ProfileService({
      store: kit.profiles,
      setup,
      followActiveProfile: async () => {
        followed += 1;
        await ageThresholds.load();
      },
      removeProfileData: (id) => trashProfileData(userData, id, trash),
    });
    await ageThresholds.load();
    await setup.start();
  });

  afterEach(async () => {
    await board.close();
    await removeTemporaryFolder(root);
  });

  it('opens the board an earlier mboard kept, as the one profile, named after its folder', async () => {
    expect(await profiles.list()).toEqual({
      profiles: [{ id: LEGACY_PROFILE_ID, name: 'Work', boardPath: workBoard }],
      activeId: LEGACY_PROFILE_ID,
    });
    expect(await setup.getAppState()).toMatchObject({ kind: 'ready', boardPath: workBoard });
    expect(board.snapshot().tasks.map((task) => task.title)).toEqual(['Fix login']);
    expect(ageThresholds.get()).toEqual(WORK_THRESHOLDS);
  });

  it("creates a profile and switches to it, so its board folder can be chosen, leaving the other board's files alone", async () => {
    const heard: ProfileList[] = [];
    const states: AppState[] = [];
    profiles.onChange((list) => heard.push(list));
    setup.onStateChange((state) => states.push(state));
    const before = await listFilesRecursively(workBoard);

    const list = await profiles.create('Personal');

    expect(list.activeId).toBe('profile-1');
    expect(list.profiles.map((profile) => profile.name)).toEqual(['Work', 'Personal']);
    expect(heard).toEqual([list]);
    expect(states).toEqual([{ kind: 'needsSetup' }]);
    expect(board.snapshot().tasks).toEqual([]);
    expect(followed).toBe(1);
    expect(ageThresholds.get()).toEqual({ nudgeFrom: 2, stallingFrom: 4, staleFrom: 6 });
    expect(await listFilesRecursively(workBoard)).toEqual(before);
  });

  it('switches back and forth between profiles, bringing each board and its age colours', async () => {
    await profiles.create('Personal');
    const personalBoard = await folder(root, 'Vault', 'Personal');
    await setup.choose(personalBoard);

    await profiles.switchTo(LEGACY_PROFILE_ID);
    expect(await setup.getAppState()).toMatchObject({ kind: 'ready', boardPath: workBoard });
    expect(board.snapshot().tasks.map((task) => task.title)).toEqual(['Fix login']);
    expect(ageThresholds.get()).toEqual(WORK_THRESHOLDS);

    await profiles.switchTo('profile-1');
    expect(await setup.getAppState()).toMatchObject({ kind: 'ready', boardPath: personalBoard });
    expect(board.snapshot().tasks).toEqual([]);
  });

  it('does nothing when switching to the active profile', async () => {
    const heard: ProfileList[] = [];
    profiles.onChange((list) => heard.push(list));

    await profiles.switchTo(LEGACY_PROFILE_ID);

    expect(heard).toEqual([]);
    expect(followed).toBe(0);
  });

  it('refuses to switch to a profile that is gone, keeping the board open', async () => {
    await expect(profiles.switchTo('gone')).rejects.toThrow(ProfileMessage.missing);
    expect(await setup.getAppState()).toMatchObject({ kind: 'ready', boardPath: workBoard });
  });

  it('renames a profile and tells listeners', async () => {
    const heard: ProfileList[] = [];
    profiles.onChange((list) => heard.push(list));

    const list = await profiles.rename(LEGACY_PROFILE_ID, 'Client work');

    expect(list.profiles[0]?.name).toBe('Client work');
    expect(heard).toEqual([list]);
    await expect(profiles.rename(LEGACY_PROFILE_ID, '')).rejects.toThrow(ProfileMessage.emptyName);
  });

  it('deletes the active profile by switching to another first, moving only its prompts to the Trash', async () => {
    await writeFile(path.join(userData, AGENT_PROMPTS_FILE_NAME), '{}');
    await profiles.create('Personal');
    await profiles.switchTo(LEGACY_PROFILE_ID);

    const list = await profiles.remove(LEGACY_PROFILE_ID);

    expect(list).toEqual({ profiles: [{ id: 'profile-1', name: 'Personal', boardPath: null }], activeId: 'profile-1' });
    expect(await setup.getAppState()).toEqual({ kind: 'needsSetup' });
    expect(await readdir(trashFolder)).toEqual([AGENT_PROMPTS_FILE_NAME]);
    expect(await listFilesRecursively(workBoard)).toEqual(['tasks/Fix login.md']);
    expect(existsSync(userData)).toBe(true);
  });

  it('deletes another profile without switching, moving its own folder to the Trash', async () => {
    await profiles.create('Personal');
    const personalFolder = profileDataFolder(userData, 'profile-1');
    await folder(personalFolder);
    await writeFile(path.join(personalFolder, AGENT_PROMPTS_FILE_NAME), '{}');
    await profiles.switchTo(LEGACY_PROFILE_ID);
    followed = 0;

    const list = await profiles.remove('profile-1');

    expect(list.profiles.map((profile) => profile.id)).toEqual([LEGACY_PROFILE_ID]);
    expect(followed).toBe(0);
    expect(await setup.getAppState()).toMatchObject({ kind: 'ready', boardPath: workBoard });
    expect(await readdir(trashFolder)).toEqual(['profile-1']);
    expect(await readdir(path.join(userData, PROFILES_FOLDER_NAME))).toEqual([]);
  });

  it('tells listeners the profiles again on refresh, such as after the board folder changed', async () => {
    const heard: ProfileList[] = [];
    profiles.onChange((list) => heard.push(list));
    const moved = await folder(root, 'Vault', 'Moved');
    await setup.choose(moved);

    await profiles.refresh();

    expect(heard).toEqual([
      { profiles: [{ id: LEGACY_PROFILE_ID, name: 'Work', boardPath: moved }], activeId: LEGACY_PROFILE_ID },
    ]);
  });

  it('refuses to delete the last profile', async () => {
    await expect(profiles.remove(LEGACY_PROFILE_ID)).rejects.toThrow(ProfileMessage.lastProfile);
    expect(existsSync(trashFolder)).toBe(false);
  });

  it('still deletes the profile when its prompts cannot be moved to the Trash', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failing = new ProfileService({
      store: kit.profiles,
      setup,
      followActiveProfile: async () => undefined,
      removeProfileData: async () => {
        throw new Error('Trash is full');
      },
    });
    await failing.create('Personal');

    await expect(failing.remove('profile-1')).resolves.toMatchObject({ activeId: LEGACY_PROFILE_ID });
  });
});
