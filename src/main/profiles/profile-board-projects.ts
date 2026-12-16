import { profileProjectNames, projectSuggestions, type Profile, type ProfileProjects } from '../../domain';
import { READ_CONCURRENCY } from '../board/task-file-index';
import { loadTaskFile } from '../board/task-file-loader';
import { mapWithConcurrency } from '../fs/map-with-concurrency';
import { listTaskLocations } from '../board/task-files';
import { resolveTaskPath } from '../board/task-location';
import type { ProfileProjectsReader, ProfileStore } from '../ports';

/**
 * The projects named by the tasks on the board in `boardPath`, live and archived, most recently updated first, as the
 * open board suggests them, reading as many files at once as the open board does. Task files that can't be read are
 * skipped.
 *
 * @throws Error when the board's task folders can't be listed.
 */
export async function readBoardProjects(boardPath: string): Promise<string[]> {
  const locations = await listTaskLocations(boardPath);
  const loaded = await mapWithConcurrency(locations, READ_CONCURRENCY, (location) =>
    loadTaskFile(resolveTaskPath(boardPath, location), location.fileName),
  );
  return projectSuggestions(loaded.flatMap((file) => (file.kind === 'task' ? [file.document] : [])));
}

/** What reading other profiles' projects needs from the rest of main. */
export interface ProfileBoardProjectsOptions {
  store: Pick<ProfileStore, 'load'>;
  readBoardProjects?: (boardPath: string) => Promise<string[]>;
}

/**
 * Reads the projects of every profile but the active one for New agent (ADR 0062): those on its board, read from its
 * board folder each time, with those it keeps a home for. A profile without a board folder, or whose board can't be
 * read, lists only the projects it keeps a home for.
 */
export class ProfileBoardProjects implements ProfileProjectsReader {
  readonly #store: Pick<ProfileStore, 'load'>;
  readonly #readBoardProjects: (boardPath: string) => Promise<string[]>;

  constructor(options: ProfileBoardProjectsOptions) {
    this.#store = options.store;
    this.#readBoardProjects = options.readBoardProjects ?? readBoardProjects;
  }

  async list(): Promise<ProfileProjects[]> {
    const library = await this.#store.load();
    const others = library.profiles.filter((profile) => profile.id !== library.activeId);
    return Promise.all(
      others.map(async (profile) => ({
        profileId: profile.id,
        projects: profileProjectNames(await this.#boardProjectsOf(profile), profile.agentStart.projects),
      })),
    );
  }

  async #boardProjectsOf(profile: Profile): Promise<string[]> {
    if (profile.boardPath === null) return [];
    try {
      return await this.#readBoardProjects(profile.boardPath);
    } catch (error) {
      console.error(`mboard could not read the projects on ${profile.name}'s board:`, error);
      return [];
    }
  }
}
