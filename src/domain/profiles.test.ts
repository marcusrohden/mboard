import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_SETTINGS } from './agent';
import {
  DEFAULT_PROFILE_NAME,
  LEGACY_PROFILE_ID,
  ProfileMessage,
  activateProfile,
  activeProfile,
  addProfile,
  agentProfilesOf,
  otherProfileWithBoard,
  profileNameProblem,
  removeProfile,
  renameProfile,
  sanitiseBoardSettings,
  sanitiseProfileLibrary,
  startProfileLibrary,
  summariseProfiles,
  updateActiveProfile,
  updateProfileAgentStart,
  type BoardSettings,
  type ProfileLibrary,
} from './profiles';
import { DEFAULT_AGE_THRESHOLDS } from './staleness';

const WORK_SETTINGS: BoardSettings = {
  boardPath: '/Users/me/Vault/Work board',
  ageThresholds: { nudgeFrom: 3, stallingFrom: 5, staleFrom: 8 },
  agent: { columns: ['In progress', 'Done'] },
  agentStart: {
    folder: '/Users/me/Work',
    claudeConfigDir: '/Users/me/.claude-work',
    projects: {},
  },
};

function library(): ProfileLibrary {
  const started = startProfileLibrary(WORK_SETTINGS);
  return addProfile(started, 'personal', 'Personal');
}

function names(profiles: ProfileLibrary): string[] {
  return profiles.profiles.map((profile) => profile.name);
}

describe('startProfileLibrary', () => {
  it('keeps the one board and its settings as the active profile, named after the board folder', () => {
    expect(startProfileLibrary(WORK_SETTINGS)).toEqual({
      profiles: [{ id: LEGACY_PROFILE_ID, name: 'Work board', ...WORK_SETTINGS }],
      activeId: LEGACY_PROFILE_ID,
    });
  });

  it('names the profile Default when there is no board folder yet', () => {
    const started = startProfileLibrary({ ...WORK_SETTINGS, boardPath: null });
    expect(activeProfile(started).name).toBe(DEFAULT_PROFILE_NAME);
  });

  it('shortens a long board folder name to fit', () => {
    const started = startProfileLibrary({ ...WORK_SETTINGS, boardPath: `/Vault/${'b'.repeat(60)}/` });
    expect(activeProfile(started).name).toBe('b'.repeat(40));
  });
});

describe('profileNameProblem', () => {
  it.each<[string, string, string | null, string | RegExp | null]>([
    ['an empty name', '   ', null, ProfileMessage.emptyName],
    ['a very long name', 'n'.repeat(41), null, ProfileMessage.longName],
    ['a name another profile has, ignoring case', ' personal ', null, /already a profile called “Personal”/],
    ['the profile keeping its own name', 'PERSONAL', 'personal', null],
    ['a new name', 'Side project', null, null],
  ])('%s', (_label, name, id, expected) => {
    const problem = profileNameProblem(name, library(), id);
    if (expected === null) expect(problem).toBeNull();
    else if (typeof expected === 'string') expect(problem).toBe(expected);
    else expect(problem).toMatch(expected);
  });
});

describe('addProfile', () => {
  it('adds the profile last, with no board folder and default settings, and makes it active', () => {
    const added = library();
    expect(names(added)).toEqual(['Work board', 'Personal']);
    expect(added.activeId).toBe('personal');
    expect(activeProfile(added)).toEqual({
      id: 'personal',
      name: 'Personal',
      boardPath: null,
      ageThresholds: DEFAULT_AGE_THRESHOLDS,
      agent: DEFAULT_AGENT_SETTINGS,
      agentStart: { folder: null, claudeConfigDir: null, projects: {} },
    });
  });

  it('tidies the name, and refuses one already taken', () => {
    expect(activeProfile(addProfile(library(), 'side', '  Side \n project ')).name).toBe('Side project');
    expect(() => addProfile(library(), 'again', 'work BOARD')).toThrow(/already a profile/);
  });
});

describe('renameProfile', () => {
  it('renames only that profile', () => {
    expect(names(renameProfile(library(), LEGACY_PROFILE_ID, 'Work'))).toEqual(['Work', 'Personal']);
  });

  it('refuses a missing profile or a taken name', () => {
    expect(() => renameProfile(library(), 'gone', 'Work')).toThrow(ProfileMessage.missing);
    expect(() => renameProfile(library(), 'personal', 'Work board')).toThrow(/already a profile/);
  });
});

describe('removeProfile', () => {
  it('keeps the active profile when another is deleted', () => {
    const active = activateProfile(library(), LEGACY_PROFILE_ID);
    const removed = removeProfile(active, 'personal');
    expect(names(removed)).toEqual(['Work board']);
    expect(removed.activeId).toBe(LEGACY_PROFILE_ID);
  });

  it('makes the next profile active when the active one is deleted, or the one before when it was last', () => {
    const three = addProfile(library(), 'side', 'Side');
    expect(removeProfile(activateProfile(three, 'personal'), 'personal').activeId).toBe('side');
    expect(removeProfile(three, 'side').activeId).toBe('personal');
  });

  it('refuses to delete the last profile or a missing one', () => {
    expect(() => removeProfile(startProfileLibrary(WORK_SETTINGS), LEGACY_PROFILE_ID)).toThrow(
      ProfileMessage.lastProfile,
    );
    expect(() => removeProfile(library(), 'gone')).toThrow(ProfileMessage.missing);
  });
});

describe('activateProfile', () => {
  it('makes another profile active, and refuses a missing one', () => {
    expect(activateProfile(library(), LEGACY_PROFILE_ID).activeId).toBe(LEGACY_PROFILE_ID);
    expect(() => activateProfile(library(), 'gone')).toThrow(ProfileMessage.missing);
  });
});

describe('updateActiveProfile', () => {
  it('changes only the active profile', () => {
    const updated = updateActiveProfile(library(), { boardPath: '/Vault/Personal' });
    expect(updated.profiles.map((profile) => profile.boardPath)).toEqual([WORK_SETTINGS.boardPath, '/Vault/Personal']);
  });
});

describe('updateProfileAgentStart', () => {
  it('changes the agent start settings of the profile named, or the active one for none, keeping the rest', () => {
    const home = { BSA: { folder: '/Users/me/BSA' } };
    const byId = updateProfileAgentStart(library(), LEGACY_PROFILE_ID, { projects: home });
    expect(byId.profiles[0]?.agentStart).toEqual({ ...WORK_SETTINGS.agentStart, projects: home });
    expect(byId.activeId).toBe('personal');
    const active = updateProfileAgentStart(library(), null, { folder: '/Users/me/Home' });
    expect(active.profiles.map((profile) => profile.agentStart.folder)).toEqual(['/Users/me/Work', '/Users/me/Home']);
    expect(() => updateProfileAgentStart(library(), 'gone', { folder: null })).toThrow(ProfileMessage.missing);
  });
});

describe('otherProfileWithBoard', () => {
  it('finds another profile using the folder, but never the active one', () => {
    const profiles = library();
    expect(otherProfileWithBoard(profiles, WORK_SETTINGS.boardPath!)?.name).toBe('Work board');
    expect(otherProfileWithBoard(activateProfile(profiles, LEGACY_PROFILE_ID), WORK_SETTINGS.boardPath!)).toBeNull();
    expect(otherProfileWithBoard(profiles, '/Vault/Elsewhere')).toBeNull();
  });
});

describe('summariseProfiles', () => {
  it('lists each profile with its board folder, and the active one', () => {
    expect(summariseProfiles(library())).toEqual({
      profiles: [
        { id: LEGACY_PROFILE_ID, name: 'Work board', boardPath: WORK_SETTINGS.boardPath },
        { id: 'personal', name: 'Personal', boardPath: null },
      ],
      activeId: 'personal',
    });
  });
});

describe('sanitiseBoardSettings', () => {
  it('reads the board settings an earlier mboard kept in settings.json', () => {
    expect(sanitiseBoardSettings({ ...WORK_SETTINGS, openAtLogin: false })).toEqual(WORK_SETTINGS);
  });

  it('falls back on each unusable value on its own', () => {
    expect(sanitiseBoardSettings({ boardPath: 'relative/path', ageThresholds: WORK_SETTINGS.ageThresholds })).toEqual({
      boardPath: null,
      ageThresholds: WORK_SETTINGS.ageThresholds,
      agent: DEFAULT_AGENT_SETTINGS,
      agentStart: { folder: null, claudeConfigDir: null, projects: {} },
    });
    expect(sanitiseBoardSettings('nonsense')).toEqual({
      boardPath: null,
      ageThresholds: DEFAULT_AGE_THRESHOLDS,
      agent: DEFAULT_AGENT_SETTINGS,
      agentStart: { folder: null, claudeConfigDir: null, projects: {} },
    });
  });
});

describe('sanitiseProfileLibrary', () => {
  it('reads back what it was given', () => {
    const saved = library();
    expect(sanitiseProfileLibrary(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  });

  it('drops only profiles without a usable id, and names the nameless', () => {
    const raw = {
      profiles: [
        { id: 'bad id!', name: 'Lost' },
        { id: 'work', name: '   ', boardPath: '/Vault/Work' },
        { id: 'work', name: 'Duplicate' },
        { id: 'home', name: 7 },
      ],
      activeId: 'home',
    };
    const sanitised = sanitiseProfileLibrary(raw);
    expect(sanitised?.profiles.map(({ id, name, boardPath }) => ({ id, name, boardPath }))).toEqual([
      { id: 'work', name: 'Profile 1', boardPath: '/Vault/Work' },
      { id: 'home', name: 'Profile 2', boardPath: null },
    ]);
    expect(sanitised?.activeId).toBe('home');
  });

  it('falls back to the first profile for an unknown active one, and to null with no usable profile', () => {
    expect(sanitiseProfileLibrary({ profiles: [{ id: 'a', name: 'A' }], activeId: 'gone' })?.activeId).toBe('a');
    expect(sanitiseProfileLibrary({ profiles: [] })).toBeNull();
    expect(sanitiseProfileLibrary([])).toBeNull();
  });
});

describe('a profile’s Claude config', () => {
  const workspaces = [
    { id: 'workspace-april9', name: 'April9', configDir: '/Users/me/.claude-april9' },
    { id: 'workspace-personal', name: 'Personal', configDir: '/Users/me/.claude-personal' },
  ];
  const raw = {
    profiles: [
      { id: 'default', name: 'April9', agentStart: { configDir: '/Users/me/.claude-personal', workspaces } },
      {
        id: 'home',
        name: 'Personal',
        agentStart: {
          workspaces,
          projects: { MBoard: { folder: '/Users/me/mboard', workspaceId: 'workspace-personal' } },
        },
      },
    ],
    activeId: 'home',
  };

  it('comes from the workspace an earlier mboard kept under the profile’s name', () => {
    const library = sanitiseProfileLibrary(raw);
    expect(library?.profiles.map((profile) => profile.agentStart.claudeConfigDir)).toEqual([
      '/Users/me/.claude-april9',
      '/Users/me/.claude-personal',
    ]);
  });

  it('tags agents with every profile, its config and project homes', () => {
    const library = sanitiseProfileLibrary(raw);
    expect(library === null ? null : agentProfilesOf(library)).toEqual({
      profiles: [
        { id: 'default', name: 'April9', claudeConfigDir: '/Users/me/.claude-april9', projects: {} },
        {
          id: 'home',
          name: 'Personal',
          claudeConfigDir: '/Users/me/.claude-personal',
          projects: { MBoard: { folder: '/Users/me/mboard' } },
        },
      ],
      activeProfileId: 'home',
    });
  });
});
