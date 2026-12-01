import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { MboardApi, ProfileId, ProfileList, ProfileSummary } from '../../shared/contract';
import { getMboardApi } from '../mboard-api';
import { useLoadedAndPushed } from '../state/use-loaded-and-pushed';
import { useRunCommand } from '../state/use-run-command';
import { ProfileNameDialog } from './ProfileNameDialog';

/** What the person sees for a profile that has no board folder yet. */
export const NO_BOARD_FOLDER_YET = 'No board folder yet';

const NEW_PROFILE_DESCRIPTION =
  'A profile has its own board folder, age colours, agent settings and saved prompts. ' +
  'You choose its board folder next.';

/** The profiles, the active one, and the ways to switch profile, make one or delete one. */
export interface ProfilesControls {
  /** Every profile and the active one, or `null` while they load. */
  list: ProfileList | null;
  /** The active profile, or `null` while the profiles load. */
  active: ProfileSummary | null;
  /** Whether there is more than one profile, so screens name the profile and offer the others. */
  hasMultipleProfiles: boolean;
  /** Whether a switch of profile is under way, so no command can reach the board being left. */
  isSwitching: boolean;
  /** Why switching profile is off for now, such as an open task, or `null` when it is on. */
  switchBlockedReason: string | null;
  /**
   * Whether `id` is the active profile right now, even during the render that is replacing a view of another
   * profile, so that view knows not to save its unsaved edits to this one.
   */
  isActive(id: ProfileId): boolean;
  /** Switches to a profile, opening its board. A failure shows as a toast. */
  switchTo(id: ProfileId): void;
  /** Opens the New profile dialog. Creating the profile switches to it. */
  openNewProfile(): void;
  /** Deletes a profile, switching to another first when it is the active one, and says whether it was deleted. */
  remove(id: ProfileId): Promise<boolean>;
  /** Turns switching off with `reason` until the returned function is called. */
  blockSwitching(reason: string): () => void;
}

const ProfilesContext = createContext<ProfilesControls | null>(null);

type ProfileCommand = (api: MboardApi) => Promise<ProfileList>;

/**
 * Loads the profiles and follows every change main pushes (ADR 0019), and hosts the New profile dialog for the
 * whole app, so a profile can be made from the header, the setup screens and Settings alike. While a command that
 * changes the active profile runs, `isSwitching` is on, so the board being left is taken off the screen before its
 * replacement opens.
 */
export function ProfilesProvider({ children }: { children: ReactNode }) {
  const api = getMboardApi();
  const list = useLoadedAndPushed(api.getProfiles, api.onProfiles);
  const run = useRunCommand();
  const [isNewProfileOpen, setIsNewProfileOpen] = useState(false);
  const [switches, setSwitches] = useState(0);
  const [blockers, setBlockers] = useState<readonly string[]>([]);
  const activeId = useRef<ProfileId | null>(null);
  activeId.current = list?.activeId ?? null;

  const isActive = useCallback((id: ProfileId): boolean => activeId.current === id, []);

  const runSwitch = useCallback(
    async (command: ProfileCommand): Promise<boolean> => {
      setSwitches((count) => count + 1);
      try {
        return (await run(command)).ok;
      } finally {
        setSwitches((count) => count - 1);
      }
    },
    [run],
  );

  const switchTo = useCallback(
    (id: ProfileId): void => {
      if (id !== activeId.current) void runSwitch((bridge) => bridge.switchProfile(id));
    },
    [runSwitch],
  );
  const remove = useCallback(
    async (id: ProfileId): Promise<boolean> => {
      if (id === activeId.current) return runSwitch((bridge) => bridge.deleteProfile(id));
      return (await run((bridge) => bridge.deleteProfile(id))).ok;
    },
    [run, runSwitch],
  );
  const openNewProfile = useCallback((): void => setIsNewProfileOpen(true), []);
  const blockSwitching = useCallback((reason: string): (() => void) => {
    setBlockers((current) => [...current, reason]);
    return () =>
      setBlockers((current) => {
        const index = current.indexOf(reason);
        return index === -1 ? current : [...current.slice(0, index), ...current.slice(index + 1)];
      });
  }, []);

  const controls = useMemo<ProfilesControls>(
    () => ({
      list,
      active: list?.profiles.find((profile) => profile.id === list.activeId) ?? null,
      hasMultipleProfiles: (list?.profiles.length ?? 0) > 1,
      isSwitching: switches > 0,
      switchBlockedReason: blockers[0] ?? null,
      isActive,
      switchTo,
      openNewProfile,
      remove,
      blockSwitching,
    }),
    [list, switches, blockers, isActive, switchTo, openNewProfile, remove, blockSwitching],
  );

  return (
    <ProfilesContext.Provider value={controls}>
      {children}
      {isNewProfileOpen && (
        <ProfileNameDialog
          title="New profile"
          description={NEW_PROFILE_DESCRIPTION}
          confirmLabel="Create"
          profiles={list?.profiles ?? []}
          profileId={null}
          initialName=""
          onSave={(name) => runSwitch((bridge) => bridge.createProfile(name))}
          onClose={() => setIsNewProfileOpen(false)}
        />
      )}
    </ProfilesContext.Provider>
  );
}

/**
 * Returns the profiles and their controls.
 *
 * @throws {Error} when used outside a `ProfilesProvider`.
 */
export function useProfiles(): ProfilesControls {
  const controls = useContext(ProfilesContext);
  if (controls === null) throw new Error('useProfiles must be used inside a ProfilesProvider.');
  return controls;
}

/**
 * Turns switching profile off, everywhere it can be started, while `reason` isn't `null`: for example while a task
 * or a dialog holds edits that belong to this board.
 */
export function useProfileSwitchBlock(reason: string | null): void {
  const { blockSwitching } = useProfiles();
  useEffect(() => (reason === null ? undefined : blockSwitching(reason)), [reason, blockSwitching]);
}
