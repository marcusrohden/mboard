import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ProfileId, ProfileList, ProfileSummary } from '../../shared/contract';
import { getMboardApi } from '../mboard-api';
import { useLoadedAndPushed } from '../state/use-loaded-and-pushed';
import { useRunCommand } from '../state/use-run-command';
import { ProfileNameDialog } from './ProfileNameDialog';

/** The profiles, the active one, and the ways to switch profile or make a new one. */
export interface ProfilesControls {
  /** Every profile and the active one, or `null` while they load. */
  list: ProfileList | null;
  /** The active profile, or `null` while the profiles load. */
  active: ProfileSummary | null;
  /**
   * Whether `id` is the active profile right now, even during the render that is replacing a view of another
   * profile, so that view knows not to save its unsaved edits to this one.
   */
  isActive(id: ProfileId): boolean;
  /** Switches to a profile, opening its board. A failure shows as a toast. */
  switchTo(id: ProfileId): void;
  /** Opens the New profile dialog. Creating the profile switches to it. */
  openNewProfile(): void;
}

const ProfilesContext = createContext<ProfilesControls | null>(null);

/**
 * Loads the profiles and follows every change main pushes (ADR 0019), and hosts the New profile dialog for the
 * whole app, so a profile can be made from the header, the setup screens and Settings alike.
 */
export function ProfilesProvider({ children }: { children: ReactNode }) {
  const api = getMboardApi();
  const list = useLoadedAndPushed(api.getProfiles, api.onProfiles);
  const run = useRunCommand();
  const [isNewProfileOpen, setIsNewProfileOpen] = useState(false);
  const activeId = useRef<ProfileId | null>(null);
  activeId.current = list?.activeId ?? null;

  const isActive = useCallback((id: ProfileId): boolean => activeId.current === id, []);

  const switchTo = useCallback(
    (id: ProfileId): void => {
      void run((bridge) => bridge.switchProfile(id));
    },
    [run],
  );
  const openNewProfile = useCallback((): void => setIsNewProfileOpen(true), []);

  async function create(name: string): Promise<boolean> {
    return (await run((bridge) => bridge.createProfile(name))).ok;
  }

  const controls = useMemo<ProfilesControls>(
    () => ({
      list,
      active: list?.profiles.find((profile) => profile.id === list.activeId) ?? null,
      isActive,
      switchTo,
      openNewProfile,
    }),
    [list, isActive, switchTo, openNewProfile],
  );

  return (
    <ProfilesContext.Provider value={controls}>
      {children}
      {isNewProfileOpen && (
        <ProfileNameDialog
          title="New profile"
          description="A profile has its own board folder, age colours, agent settings and saved prompts. You choose its board folder next."
          confirmLabel="Create"
          profiles={list?.profiles ?? []}
          profileId={null}
          initialName=""
          onSave={create}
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
