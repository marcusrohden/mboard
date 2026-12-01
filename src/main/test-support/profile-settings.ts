import { profileBoardFolderOwners } from '../profiles/board-folder-owners';
import { FileProfileStore } from '../profiles/profile-store';
import { ActiveProfileSettings } from '../settings/active-profile-settings';
import { FileAppSettingsStore } from '../settings/settings-store';
import type { BoardFolderOwners } from '../setup/board-setup-service';
import type { Clock } from '../ports';

/** The real settings stores over one user-data folder, wired as main wires them. */
export interface ProfileSettingsKit {
  appSettings: FileAppSettingsStore;
  profiles: FileProfileStore;
  settings: ActiveProfileSettings;
  boardFolderOwners: BoardFolderOwners;
}

const STILL_CLOCK: Clock = { now: () => new Date(2026, 10, 16, 9, 30, 0) };

/**
 * Builds `settings.json`, `profiles.json` and the active profile's view of them in `userDataPath`. Profiles made
 * after the first get the ids `profile-1`, `profile-2` and so on.
 */
export function createProfileSettings(userDataPath: string, clock: Clock = STILL_CLOCK): ProfileSettingsKit {
  let ids = 0;
  const appSettings = new FileAppSettingsStore(userDataPath);
  const profiles = new FileProfileStore({
    userDataPath,
    clock,
    legacyBoardSettings: () => appSettings.legacyBoardSettings(),
    newId: () => `profile-${(ids += 1)}`,
  });
  return {
    appSettings,
    profiles,
    settings: new ActiveProfileSettings(appSettings, profiles),
    boardFolderOwners: profileBoardFolderOwners(profiles),
  };
}
