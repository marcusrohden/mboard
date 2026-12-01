import { summariseProfiles, type ProfileId, type ProfileLibrary, type ProfileList } from '../../domain';
import { SerialQueue } from '../fs/serial-queue';
import type { BoardSetupService, ProfileStore, Profiles } from '../ports';

type Listener = (profiles: ProfileList) => void;

/** What the profile service needs from the rest of main. */
export interface ProfileServiceOptions {
  store: ProfileStore;
  setup: Pick<BoardSetupService, 'reload'>;
  /**
   * Brings what main keeps in memory in line with the newly active profile, telling the renderer: the age colours
   * and the agent settings it has, and a reminder banner that only the other board's tasks were in.
   */
  followActiveProfile(): Promise<void>;
  /** Moves a deleted profile's own files, its saved prompts, to the Trash. */
  removeProfileData(id: ProfileId): Promise<void>;
}

/**
 * Lists, switches, creates, renames and deletes profiles (ADR 0019). Its operations run one at a time. Every
 * change of active profile runs inside board setup's own queue, so the new profile's board opens straight after,
 * and nothing else setup does can come between. Listeners hear the profiles after every change.
 */
export class ProfileService implements Profiles {
  private readonly queue = new SerialQueue();
  private readonly listeners = new Set<Listener>();

  constructor(private readonly options: ProfileServiceOptions) {}

  async list(): Promise<ProfileList> {
    return summariseProfiles(await this.options.store.load());
  }

  switchTo(id: ProfileId): Promise<ProfileList> {
    return this.queue.run(async () => {
      if ((await this.options.store.load()).activeId === id) return this.list();
      await this.changeActiveProfile(() => this.options.store.activate(id));
      return this.announce();
    });
  }

  create(name: string): Promise<ProfileList> {
    return this.queue.run(async () => {
      await this.changeActiveProfile(() => this.options.store.create(name));
      return this.announce();
    });
  }

  rename(id: ProfileId, name: string): Promise<ProfileList> {
    return this.queue.run(async () => {
      await this.options.store.rename(id, name);
      return this.announce();
    });
  }

  remove(id: ProfileId): Promise<ProfileList> {
    return this.queue.run(async () => {
      if ((await this.options.store.load()).activeId === id) {
        await this.changeActiveProfile(() => this.options.store.remove(id));
      } else {
        await this.options.store.remove(id);
      }
      await this.removeProfileData(id);
      return this.announce();
    });
  }

  /**
   * Tells listeners the profiles again, after something else changed them, such as choosing the active profile's
   * board folder.
   */
  async refresh(): Promise<ProfileList> {
    return this.announce();
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private async changeActiveProfile(change: () => Promise<ProfileLibrary>): Promise<void> {
    await this.options.setup.reload(async () => {
      await change();
      await this.followActiveProfile();
    });
  }

  private async followActiveProfile(): Promise<void> {
    try {
      await this.options.followActiveProfile();
    } catch (error) {
      console.error("mboard could not load the new profile's age colours and agent settings:", error);
    }
  }

  private async removeProfileData(id: ProfileId): Promise<void> {
    try {
      await this.options.removeProfileData(id);
    } catch (error) {
      console.error("mboard could not move a deleted profile's saved prompts to the Trash:", error);
    }
  }

  private async announce(): Promise<ProfileList> {
    const profiles = await this.list();
    for (const listener of Array.from(this.listeners)) {
      try {
        listener(profiles);
      } catch (error) {
        console.error('A profiles listener failed:', error);
      }
    }
    return profiles;
  }
}
