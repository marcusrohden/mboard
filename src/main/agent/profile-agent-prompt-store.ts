import {
  DEFAULT_AGENT_PROMPT,
  LEGACY_PROFILE_ID,
  activeProfile,
  type AgentPromptDraft,
  type AgentPromptId,
  type AgentPromptLibrary,
  type ProfileId,
} from '../../domain';
import type { AgentPromptStore, Clock, ProfileStore } from '../ports';
import { profileDataFolder } from '../profiles/profile-data';
import { FileAgentPromptStore } from './agent-prompt-store';

/** What the profile-aware prompt store needs from the rest of main. */
export interface ProfileAgentPromptStoreOptions {
  userDataPath: string;
  clock: Clock;
  profiles: Pick<ProfileStore, 'load'>;
  /** The prompt `settings.json` kept before prompts had a file of their own, for the first profile only. */
  legacyPrompt(): Promise<string>;
  /** Makes the id of a new prompt. A random UUID unless a test sets it. */
  newId?: () => AgentPromptId;
}

/**
 * The saved prompts of whichever profile is active when each call is made (ADR 0019). Each profile keeps its own
 * `agent-prompts.json` in its own folder, through a `FileAgentPromptStore` of its own, so changes to one profile's
 * prompts still run one at a time. The first profile starts from the prompt `settings.json` kept; any other starts
 * with the default prompt.
 */
export class ProfileAgentPromptStore implements AgentPromptStore {
  private readonly stores = new Map<ProfileId, FileAgentPromptStore>();

  constructor(private readonly options: ProfileAgentPromptStoreOptions) {}

  async load(): Promise<AgentPromptLibrary> {
    return (await this.activeStore()).load();
  }

  async create(draft: AgentPromptDraft): Promise<AgentPromptLibrary> {
    return (await this.activeStore()).create(draft);
  }

  async save(id: AgentPromptId, draft: AgentPromptDraft): Promise<AgentPromptLibrary> {
    return (await this.activeStore()).save(id, draft);
  }

  async remove(id: AgentPromptId): Promise<AgentPromptLibrary> {
    return (await this.activeStore()).remove(id);
  }

  async select(id: AgentPromptId): Promise<AgentPromptLibrary> {
    return (await this.activeStore()).select(id);
  }

  async promptText(id: AgentPromptId): Promise<string> {
    return (await this.activeStore()).promptText(id);
  }

  /** Lets go of a deleted profile's store, so a profile made later never reuses it. */
  forget(id: ProfileId): void {
    this.stores.delete(id);
  }

  private async activeStore(): Promise<FileAgentPromptStore> {
    const { id } = activeProfile(await this.options.profiles.load());
    const existing = this.stores.get(id);
    if (existing !== undefined) return existing;
    const store = this.storeFor(id);
    this.stores.set(id, store);
    return store;
  }

  private storeFor(id: ProfileId): FileAgentPromptStore {
    const { userDataPath, clock, legacyPrompt, newId } = this.options;
    return new FileAgentPromptStore({
      directory: profileDataFolder(userDataPath, id),
      clock,
      legacyPrompt: id === LEGACY_PROFILE_ID ? legacyPrompt : async () => DEFAULT_AGENT_PROMPT,
      ...(newId !== undefined && { newId }),
    });
  }
}
