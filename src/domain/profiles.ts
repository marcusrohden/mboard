import { DEFAULT_AGENT_SETTINGS, sanitiseAgentSettings, type AgentSettings } from './agent';
import {
  DEFAULT_AGENT_START_SETTINGS,
  sanitiseAgentStartSettings,
  type AgentProfile,
  type AgentStartSettings,
} from './agentStart';
import { isRecord } from './records';
import { DEFAULT_AGE_THRESHOLDS, sanitiseAgeThresholds, type AgeThresholds } from './staleness';

/** A profile's id, made by main when the profile is created. */
export type ProfileId = string;

/**
 * The settings that go with one board: its folder, its age colours, how **Open agent** starts the agent, and the
 * folder and Claude config new agents start with.
 */
export interface BoardSettings {
  boardPath: string | null;
  ageThresholds: AgeThresholds;
  agent: AgentSettings;
  agentStart: AgentStartSettings;
}

/**
 * A named profile: one board folder and the settings that go with it (ADR 0019). A profile without a board folder
 * yet shows the setup screen while it is active.
 */
export interface Profile extends BoardSettings {
  id: ProfileId;
  name: string;
}

/** Every profile, in the order they were created, at least one, and the active one, whose board is open. */
export interface ProfileLibrary {
  profiles: Profile[];
  activeId: ProfileId;
}

/** What the renderer is told about a profile: its id, its name and its board folder, if it has one yet. */
export interface ProfileSummary {
  id: ProfileId;
  name: string;
  boardPath: string | null;
}

/** The profiles as the renderer shows them, in order, and the active one. */
export interface ProfileList {
  profiles: ProfileSummary[];
  activeId: ProfileId;
}

/**
 * The id of the profile made from the settings an earlier mboard kept for its one board. It keeps its saved
 * prompts where they always were, at the root of the user-data folder.
 */
export const LEGACY_PROFILE_ID: ProfileId = 'default';

export const PROFILE_NAME_MAX_LENGTH = 40;

/** The name of a first profile whose board folder isn't known. */
export const DEFAULT_PROFILE_NAME = 'Default';

const PROFILE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export const ProfileMessage = {
  missing: 'That profile no longer exists. It may have been deleted.',
  lastProfile: 'Keep at least one profile, so mboard has a board to open.',
  emptyName: 'Give the profile a name.',
  longName: `A profile's name can be at most ${PROFILE_NAME_MAX_LENGTH} characters long.`,
} as const;

/** Whether `value` can be a profile's id. */
export function isProfileId(value: unknown): value is ProfileId {
  return typeof value === 'string' && PROFILE_ID.test(value);
}

/** A profile's name as it is saved: on one line, with single spaces, trimmed. */
export function normaliseProfileName(name: string): string {
  return name.replace(/\s+/g, ' ').trim();
}

function sameName(a: string, b: string): boolean {
  return a.localeCompare(b, undefined, { sensitivity: 'base' }) === 0;
}

/** The profiles whose names a new name must not repeat: a library, or the list the renderer shows. */
interface NamedProfiles {
  profiles: ReadonlyArray<Pick<Profile, 'id' | 'name'>>;
}

/**
 * The problem with giving a profile `name`, in plain words, or `null` when it can have it. `id` is the profile
 * being renamed, or `null` for a new one. Names are unique, ignoring case.
 */
export function profileNameProblem(name: string, library: NamedProfiles, id: ProfileId | null): string | null {
  const normalised = normaliseProfileName(name);
  if (normalised === '') return ProfileMessage.emptyName;
  if (normalised.length > PROFILE_NAME_MAX_LENGTH) return ProfileMessage.longName;
  const clash = library.profiles.find((profile) => profile.id !== id && sameName(profile.name, normalised));
  return clash === undefined ? null : `There's already a profile called “${clash.name}”.`;
}

/** The profile with `id`, or `null` when there is none. */
export function findProfile(library: ProfileLibrary, id: ProfileId): Profile | null {
  return library.profiles.find((profile) => profile.id === id) ?? null;
}

/**
 * The active profile.
 *
 * @throws Error when the library has no profiles, which a sanitised library never is.
 */
export function activeProfile(library: ProfileLibrary): Profile {
  const profile = findProfile(library, library.activeId) ?? library.profiles[0];
  if (profile === undefined) throw new Error('mboard has no profiles.');
  return profile;
}

function existing(library: ProfileLibrary, id: ProfileId): Profile {
  const profile = findProfile(library, id);
  if (profile === null) throw new Error(ProfileMessage.missing);
  return profile;
}

function assertNameable(name: string, library: ProfileLibrary, id: ProfileId | null): void {
  const problem = profileNameProblem(name, library, id);
  if (problem !== null) throw new Error(problem);
}

/** A name cut down to what a profile can have: one line, at most the longest a name can be, trimmed. */
function fittedName(name: string): string {
  return normaliseProfileName(name).slice(0, PROFILE_NAME_MAX_LENGTH).trim();
}

function folderName(boardPath: string | null): string {
  const name =
    boardPath
      ?.split('/')
      .filter((part) => part !== '')
      .at(-1) ?? '';
  return fittedName(name);
}

/**
 * The library an earlier mboard's one board becomes: a single active profile holding its board folder and
 * settings, named after the board folder, so the board looks as it did.
 */
export function startProfileLibrary(legacy: BoardSettings): ProfileLibrary {
  const name = folderName(legacy.boardPath) || DEFAULT_PROFILE_NAME;
  return { profiles: [{ id: LEGACY_PROFILE_ID, name, ...legacy }], activeId: LEGACY_PROFILE_ID };
}

/**
 * Adds a profile called `name`, with no board folder yet and the default age colours and agent settings, and
 * makes it the active one.
 *
 * @throws Error with a user-presentable message when the name can't be used.
 */
export function addProfile(library: ProfileLibrary, id: ProfileId, name: string): ProfileLibrary {
  assertNameable(name, library, null);
  const profile: Profile = {
    id,
    name: normaliseProfileName(name),
    boardPath: null,
    ageThresholds: { ...DEFAULT_AGE_THRESHOLDS },
    agent: { ...DEFAULT_AGENT_SETTINGS, columns: [...DEFAULT_AGENT_SETTINGS.columns] },
    agentStart: { ...DEFAULT_AGENT_START_SETTINGS },
  };
  return { profiles: [...library.profiles, profile], activeId: id };
}

/**
 * Renames a profile.
 *
 * @throws Error with a user-presentable message when the profile is gone or the name can't be used.
 */
export function renameProfile(library: ProfileLibrary, id: ProfileId, name: string): ProfileLibrary {
  existing(library, id);
  assertNameable(name, library, id);
  const renamed = normaliseProfileName(name);
  return {
    ...library,
    profiles: library.profiles.map((profile) => (profile.id === id ? { ...profile, name: renamed } : profile)),
  };
}

/**
 * The profile that becomes active when the active profile `id` is deleted: the one after it, or the one before
 * when it was last. `undefined` when it is the only one.
 */
export function profileAfterRemoving<Listed extends { id: ProfileId }>(
  profiles: readonly Listed[],
  id: ProfileId,
): Listed | undefined {
  const index = profiles.findIndex((profile) => profile.id === id);
  const others = profiles.filter((profile) => profile.id !== id);
  return others[Math.min(index, others.length - 1)];
}

/**
 * Deletes a profile. Deleting the active profile makes `profileAfterRemoving` active. Its board folder is never
 * touched.
 *
 * @throws Error with a user-presentable message when the profile is gone or is the only one left.
 */
export function removeProfile(library: ProfileLibrary, id: ProfileId): ProfileLibrary {
  existing(library, id);
  if (library.profiles.length === 1) throw new Error(ProfileMessage.lastProfile);
  const profiles = library.profiles.filter((profile) => profile.id !== id);
  const keepsActive = library.activeId !== id && findProfile(library, library.activeId) !== null;
  const activeId = keepsActive ? library.activeId : (profileAfterRemoving(library.profiles, id)?.id ?? '');
  return { profiles, activeId };
}

/**
 * Makes `id` the active profile.
 *
 * @throws Error with a user-presentable message when the profile is gone.
 */
export function activateProfile(library: ProfileLibrary, id: ProfileId): ProfileLibrary {
  existing(library, id);
  return { ...library, activeId: id };
}

/** Changes some of the active profile's board settings. */
export function updateActiveProfile(library: ProfileLibrary, patch: Partial<BoardSettings>): ProfileLibrary {
  const { id } = activeProfile(library);
  return {
    profiles: library.profiles.map((profile) => (profile.id === id ? { ...profile, ...patch } : profile)),
    activeId: id,
  };
}

/**
 * Changes some of the agent start settings of the profile `id`, or of the active one for `null` (ADR 0062).
 *
 * @throws Error with a user-presentable message when the profile is gone.
 */
export function updateProfileAgentStart(
  library: ProfileLibrary,
  profileId: ProfileId | null,
  patch: Partial<AgentStartSettings>,
): ProfileLibrary {
  const { id } = profileId === null ? activeProfile(library) : existing(library, profileId);
  return {
    ...library,
    profiles: library.profiles.map((profile) =>
      profile.id === id ? { ...profile, agentStart: { ...profile.agentStart, ...patch } } : profile,
    ),
  };
}

/** A profile other than the active one whose board folder is `boardPath`, or `null` when there is none. */
export function otherProfileWithBoard(library: ProfileLibrary, boardPath: string): Profile | null {
  const { id } = activeProfile(library);
  return library.profiles.find((profile) => profile.id !== id && profile.boardPath === boardPath) ?? null;
}

/**
 * Every profile as the Agents view tags agents with (ADR 0061) and New agent starts them for (ADR 0062), and the
 * active one's id.
 */
export function agentProfilesOf(library: ProfileLibrary): { profiles: AgentProfile[]; activeProfileId: ProfileId } {
  return {
    profiles: library.profiles.map(({ id, name, agentStart }) => ({
      id,
      name,
      claudeConfigDir: agentStart.claudeConfigDir,
      projects: agentStart.projects,
    })),
    activeProfileId: activeProfile(library).id,
  };
}

/** The profiles as the renderer shows them. */
export function summariseProfiles(library: ProfileLibrary): ProfileList {
  return {
    profiles: library.profiles.map(({ id, name, boardPath }) => ({ id, name, boardPath })),
    activeId: activeProfile(library).id,
  };
}

/** Whether `value` can be a board folder: an absolute path on one line. */
export function isBoardPath(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('/') && !/[\0\r\n]/.test(value);
}

/** Reads a saved board folder, or `null` when there is none or it isn't an absolute path. */
export function readBoardPath(value: unknown): string | null {
  return isBoardPath(value) ? value : null;
}

/**
 * Reads the board settings saved in `raw`. Each one that is missing or unusable falls back to its default on its
 * own, so one bad value never loses the others. The profile's `profileName` tells which of the workspaces an earlier
 * mboard kept gives it its Claude config folder (ADR 0061).
 */
export function sanitiseBoardSettings(raw: unknown, profileName: string | null = null): BoardSettings {
  const source = isRecord(raw) ? raw : {};
  return {
    boardPath: readBoardPath(source['boardPath']),
    ageThresholds: sanitiseAgeThresholds(source['ageThresholds']),
    agent: sanitiseAgentSettings(source['agent']),
    agentStart: sanitiseAgentStartSettings(source['agentStart'], profileName),
  };
}

function readName(raw: unknown, position: number): string {
  const name = typeof raw === 'string' ? fittedName(raw) : '';
  return name || `Profile ${position}`;
}

function readProfiles(raw: unknown): Profile[] {
  if (!Array.isArray(raw)) return [];
  const profiles = new Map<ProfileId, Profile>();
  for (const candidate of raw) {
    if (!isRecord(candidate) || !isProfileId(candidate['id']) || profiles.has(candidate['id'])) continue;
    const id = candidate['id'];
    const name = readName(candidate['name'], profiles.size + 1);
    profiles.set(id, { id, name, ...sanitiseBoardSettings(candidate, name) });
  }
  return [...profiles.values()];
}

/**
 * Turns whatever the profiles file held into a usable library, or `null` when it holds no usable profile. A
 * profile is dropped only when it has no usable id; any other unusable value falls back on its own. An unknown
 * active profile falls back to the first.
 */
export function sanitiseProfileLibrary(raw: unknown): ProfileLibrary | null {
  if (!isRecord(raw)) return null;
  const profiles = readProfiles(raw['profiles']);
  const first = profiles[0];
  if (first === undefined) return null;
  const activeId = profiles.some((profile) => profile.id === raw['activeId']) ? (raw['activeId'] as string) : first.id;
  return { profiles, activeId };
}
