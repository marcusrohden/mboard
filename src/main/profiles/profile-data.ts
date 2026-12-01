import { stat } from 'node:fs/promises';
import path from 'node:path';
import { LEGACY_PROFILE_ID, type ProfileId } from '../../domain';
import { AGENT_PROMPTS_FILE_NAME } from '../agent/agent-prompt-store';
import { isNotFound } from '../fs/fs-errors';
import type { Trash } from '../ports';

/** The folder in user data that holds a folder of its own for each profile made after the first. */
export const PROFILES_FOLDER_NAME = 'profiles';

/**
 * The folder holding a profile's own files, its saved prompts. The profile made from an earlier mboard's board
 * keeps them where they always were, at the root of the user-data folder; every other profile has
 * `profiles/<id>/`.
 */
export function profileDataFolder(userDataPath: string, id: ProfileId): string {
  return id === LEGACY_PROFILE_ID ? userDataPath : path.join(userDataPath, PROFILES_FOLDER_NAME, id);
}

async function exists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch (error) {
    if (isNotFound(error)) return false;
    throw error;
  }
}

/**
 * Moves a deleted profile's own files to the Trash, so they can still be recovered: its `profiles/<id>/` folder,
 * or, for the first profile, only its `agent-prompts.json`, never the user-data folder itself. Nothing in the
 * profile's board folder is touched.
 */
export async function trashProfileData(userDataPath: string, id: ProfileId, trash: Trash): Promise<void> {
  const target =
    id === LEGACY_PROFILE_ID ? path.join(userDataPath, AGENT_PROMPTS_FILE_NAME) : profileDataFolder(userDataPath, id);
  if (await exists(target)) await trash.trash(target);
}
