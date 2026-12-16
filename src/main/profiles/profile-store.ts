import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename } from 'node:fs/promises';
import path from 'node:path';
import {
  activateProfile,
  addProfile,
  formatLocalDateTime,
  removeProfile,
  renameProfile,
  sanitiseProfileLibrary,
  startProfileLibrary,
  updateActiveProfile,
  updateProfileAgentStart,
  activeProfile,
  findProfile,
  ProfileMessage,
  type AgentStartChange,
  type BoardSettings,
  type ProfileId,
  type ProfileLibrary,
} from '../../domain';
import { AtomicFileWriter } from '../fs/atomic-file-writer';
import { isNotFound } from '../fs/fs-errors';
import { SerialQueue } from '../fs/serial-queue';
import type { Clock, ProfileStore } from '../ports';

export const PROFILES_FILE_NAME = 'profiles.json';

export const ProfileStoreMessage = {
  notRead: "mboard couldn't read your profiles.",
  notSaved: "mboard couldn't save your profiles.",
} as const;

/** What the profile store needs from the rest of main. */
export interface ProfileStoreOptions {
  userDataPath: string;
  clock: Clock;
  /** The board an earlier mboard kept in `settings.json`, which the first profile is made from. */
  legacyBoardSettings(): Promise<BoardSettings>;
  /** Makes the id of a new profile. A random UUID unless a test sets it. */
  newId?: () => ProfileId;
}

/** The name an unreadable profiles file is moved to, so a new one never overwrites it. */
export function unreadableProfilesFileName(now: Date): string {
  return `profiles.unreadable-${formatLocalDateTime(now).replace(/:/g, '-')}.json`;
}

function parseLibrary(text: string): ProfileLibrary | null {
  try {
    return sanitiseProfileLibrary(JSON.parse(text));
  } catch {
    return null;
  }
}

/**
 * Keeps the profiles in `profiles.json` inside the user-data folder (ADR 0019). Reads always go to disk, and
 * changes are serialised read-modify-writes, written atomically. The first read, with no file yet, makes one
 * profile from the board `settings.json` kept, so an earlier mboard's board opens as it did. A file that can't be
 * made sense of is moved aside, never overwritten.
 */
export class FileProfileStore implements ProfileStore {
  private readonly filePath: string;
  private readonly changes = new SerialQueue();
  private readonly writer = new AtomicFileWriter();
  private readonly newId: () => ProfileId;

  constructor(private readonly options: ProfileStoreOptions) {
    this.filePath = path.join(options.userDataPath, PROFILES_FILE_NAME);
    this.newId = options.newId ?? (() => randomUUID());
  }

  load(): Promise<ProfileLibrary> {
    return this.changes.run(() => this.readOrStart());
  }

  create(name: string): Promise<ProfileLibrary> {
    return this.change((library) => addProfile(library, this.newId(), name));
  }

  rename(id: ProfileId, name: string): Promise<ProfileLibrary> {
    return this.change((library) => renameProfile(library, id, name));
  }

  remove(id: ProfileId): Promise<ProfileLibrary> {
    return this.change((library) => removeProfile(library, id));
  }

  activate(id: ProfileId): Promise<ProfileLibrary> {
    return this.change((library) => activateProfile(library, id));
  }

  updateActive(patch: Partial<BoardSettings>): Promise<ProfileLibrary> {
    return this.change((library) => updateActiveProfile(library, patch));
  }

  updateAgentStart(id: ProfileId | null, change: AgentStartChange): Promise<ProfileLibrary> {
    return this.change((library) => {
      const profile = id === null ? activeProfile(library) : findProfile(library, id);
      if (profile === null) throw new Error(ProfileMessage.missing);
      const patch = change(profile.agentStart);
      return patch === null ? library : updateProfileAgentStart(library, profile.id, patch);
    });
  }

  /** Applies `apply` to the profiles as saved, and writes the result unless it is the same library. */
  private change(apply: (library: ProfileLibrary) => ProfileLibrary): Promise<ProfileLibrary> {
    return this.changes.run(async () => {
      const current = await this.readOrStart();
      const next = apply(current);
      if (next !== current) await this.write(next);
      return next;
    });
  }

  private async readOrStart(): Promise<ProfileLibrary> {
    const text = await this.readText();
    if (text !== null) {
      const library = parseLibrary(text);
      if (library !== null) return library;
      await this.setAsideUnreadable();
    }
    const started = startProfileLibrary(await this.options.legacyBoardSettings());
    await this.write(started);
    return started;
  }

  private async readText(): Promise<string | null> {
    try {
      return await readFile(this.filePath, 'utf8');
    } catch (error) {
      if (isNotFound(error)) return null;
      console.error('mboard could not read its profiles:', error);
      throw new Error(ProfileStoreMessage.notRead);
    }
  }

  private async setAsideUnreadable(): Promise<void> {
    const asideName = unreadableProfilesFileName(this.options.clock.now());
    try {
      await rename(this.filePath, path.join(this.options.userDataPath, asideName));
      console.error(`mboard could not make sense of ${PROFILES_FILE_NAME}, so it moved it to ${asideName}.`);
    } catch (error) {
      console.error(`mboard could not move the unreadable ${PROFILES_FILE_NAME} aside:`, error);
      throw new Error(ProfileStoreMessage.notRead);
    }
  }

  private async write(library: ProfileLibrary): Promise<void> {
    try {
      await mkdir(this.options.userDataPath, { recursive: true });
      await this.writer.write(this.filePath, `${JSON.stringify(library, null, 2)}\n`);
    } catch (error) {
      console.error('mboard could not save its profiles:', error);
      throw new Error(ProfileStoreMessage.notSaved);
    }
  }
}
