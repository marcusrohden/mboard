import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AGE_THRESHOLDS,
  DEFAULT_AGENT_SETTINGS,
  DEFAULT_AGENT_START_SETTINGS,
  ProfileMessage,
  updateProfileAgentStart,
  activeProfile,
  findProfile,
  type AgentStartChange,
  type Profile,
  type ProfileLibrary,
} from '../../domain';
import { profileAgentStartSettings } from './profile-agent-start-settings';

function profile(id: string, claudeConfigDir: string): Profile {
  return {
    id,
    name: id,
    boardPath: null,
    ageThresholds: DEFAULT_AGE_THRESHOLDS,
    agent: DEFAULT_AGENT_SETTINGS,
    agentStart: { ...DEFAULT_AGENT_START_SETTINGS, claudeConfigDir },
  };
}

/** A profile store kept in memory, applying each agent start change the way the file store does. */
function memoryStore() {
  let library: ProfileLibrary = {
    profiles: [profile('april9', '/Users/me/.claude-april9'), profile('personal', '/Users/me/.claude-personal')],
    activeId: 'personal',
  };
  return {
    load: async () => library,
    updateAgentStart: async (id: string | null, change: AgentStartChange) => {
      const found = id === null ? activeProfile(library) : findProfile(library, id);
      if (found === null) throw new Error(ProfileMessage.missing);
      const patch = change(found.agentStart);
      if (patch !== null) library = updateProfileAgentStart(library, found.id, patch);
      return library;
    },
  };
}

describe('profileAgentStartSettings', () => {
  it('reads the active profile’s settings, or another’s by id', async () => {
    const settings = profileAgentStartSettings(memoryStore());
    expect((await settings.read()).claudeConfigDir).toBe('/Users/me/.claude-personal');
    expect((await settings.read('april9')).claudeConfigDir).toBe('/Users/me/.claude-april9');
    await expect(settings.read('gone')).rejects.toThrow(ProfileMessage.missing);
  });

  it('changes the active profile’s settings, or another’s by id, saying whether anything changed', async () => {
    const store = memoryStore();
    const settings = profileAgentStartSettings(store);
    await expect(settings.update(() => ({ folder: '/Users/me/Projects' }))).resolves.toBe(true);
    await expect(settings.update(() => ({ folder: '/Users/me/April9' }), 'april9')).resolves.toBe(true);
    await expect(settings.update(() => null, 'april9')).resolves.toBe(false);
    await expect(settings.update(() => ({ folder: null }), 'gone')).rejects.toThrow(ProfileMessage.missing);
    const [april9, personal] = (await store.load()).profiles;
    expect(april9?.agentStart.folder).toBe('/Users/me/April9');
    expect(personal?.agentStart.folder).toBe('/Users/me/Projects');
  });
});
