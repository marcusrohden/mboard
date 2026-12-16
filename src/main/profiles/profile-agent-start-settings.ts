import { activeProfile, findProfile, ProfileMessage, type AgentStartChange } from '../../domain';
import type { AgentStartSettingsStore } from '../agent-chat/agent-starter';
import type { ProfileStore } from '../ports';

/**
 * Each profile's agent start settings in `profiles.json` (ADR 0061, ADR 0062): the active profile's, or another's
 * when its id is given. An update works out its change from the settings inside the store's one read and write, so
 * it never lands on a profile switched to meanwhile, nor undoes a change made since it was asked for.
 */
export function profileAgentStartSettings(
  store: Pick<ProfileStore, 'load' | 'updateAgentStart'>,
): AgentStartSettingsStore {
  return {
    async read(profileId) {
      const library = await store.load();
      const profile = profileId === undefined ? activeProfile(library) : findProfile(library, profileId);
      if (profile === null) throw new Error(ProfileMessage.missing);
      return profile.agentStart;
    },
    async update(change: AgentStartChange, profileId?: string) {
      let isChanged = false;
      await store.updateAgentStart(profileId ?? null, (current) => {
        const patch = change(current);
        isChanged = patch !== null;
        return patch;
      });
      return isChanged;
    },
  };
}
