import { useId, useState } from 'react';
import { ProfileMessage, profileAfterRemoving } from '../../domain';
import type { ProfileId, ProfileSummary } from '../../shared/contract';
import { ProfileNameDialog } from '../profiles/ProfileNameDialog';
import { NO_BOARD_FOLDER_YET, useProfiles } from '../profiles/ProfilesProvider';
import { PROFILE_SHORTCUTS_HINT } from '../shortcuts/keymap';
import { useRunCommand } from '../state/use-run-command';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import styles from './SettingsDialog.module.css';
import { SettingsRow, SettingsSection } from './SettingsSection';

interface ProfilesSectionProps {
  /**
   * Closes Settings as **New profile…** is pressed, before the profile exists, so an edit still being typed is
   * saved to the profile it belongs to, and the new profile's setup screen shows once it is made.
   */
  onNewProfile: () => void;
}

/** Why the picked profile can't be deleted, in plain words, or `''` when none is picked, or `null` when it can be. */
function whyNotDelete(picked: ProfileSummary | null, count: number, switchBlockedReason: string | null): string | null {
  if (picked === null) return '';
  if (count < 2) return ProfileMessage.lastProfile;
  return switchBlockedReason;
}

function deleteMessage(profile: ProfileSummary, isActive: boolean, next: ProfileSummary | undefined): string {
  const switching = isActive && next !== undefined ? ` mboard switches to ${next.name} first.` : '';
  return `Its board folder and task files stay where they are, and its saved prompts move to the Trash.${switching}`;
}

/**
 * Settings › Profiles (ADR 0019): every profile with its board folder, one of them picked, and **New profile…**,
 * **Rename…** and **Delete…** for the picked one. It starts on the active profile. The last profile can't be
 * deleted, and deleting one never touches its board folder. While switching is off, so are **New profile…** and
 * deleting the active profile, which both switch.
 */
export function ProfilesSection({ onNewProfile }: ProfilesSectionProps) {
  const { list, switchBlockedReason, openNewProfile, remove: removeProfile } = useProfiles();
  const run = useRunCommand();
  const groupName = useId();
  const [pickedId, setPickedId] = useState<ProfileId | null>(null);
  const [isRenaming, setIsRenaming] = useState(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const profiles = list?.profiles ?? [];
  const picked =
    profiles.find((profile) => profile.id === pickedId) ??
    profiles.find((profile) => profile.id === list?.activeId) ??
    null;
  const isPickedActive = picked !== null && picked.id === list?.activeId;
  const deleteBlockedReason = whyNotDelete(picked, profiles.length, isPickedActive ? switchBlockedReason : null);

  async function rename(name: string): Promise<boolean> {
    if (picked === null) return false;
    return (await run((api) => api.renameProfile(picked.id, name))).ok;
  }

  async function remove(): Promise<void> {
    setIsConfirmingDelete(false);
    if (picked === null) return;
    if (await removeProfile(picked.id)) setPickedId(null);
  }

  return (
    <>
      <SettingsSection
        title="Profiles"
        note={
          'Each profile has its own board folder, age colours, agent settings and saved prompts. ' +
          `Switch profile with its name at the top of the board, or with ${PROFILE_SHORTCUTS_HINT}.`
        }
      >
        <div role="radiogroup" aria-label="Profiles" className={styles.profileList}>
          {profiles.map((profile) => {
            const isActive = profile.id === list?.activeId;
            return (
              <label key={profile.id} className={styles.profileRow}>
                <input
                  type="radio"
                  name={groupName}
                  checked={profile.id === picked?.id}
                  onChange={() => setPickedId(profile.id)}
                />
                <span className={styles.profileText}>
                  <span className={styles.profileName}>
                    {profile.name}
                    {isActive && <span className={styles.profileBadge}>Active</span>}
                  </span>
                  <code className={styles.path}>{profile.boardPath ?? NO_BOARD_FOLDER_YET}</code>
                </span>
              </label>
            );
          })}
        </div>
        <SettingsRow label={picked === null ? 'No profile picked' : picked.name}>
          <Button
            shortcut="newProfile"
            disabled={switchBlockedReason !== null}
            title={switchBlockedReason ?? undefined}
            onClick={() => {
              onNewProfile();
              openNewProfile();
            }}
          >
            New profile…
          </Button>
          <Button shortcut="renameProfile" disabled={picked === null} onClick={() => setIsRenaming(true)}>
            Rename…
          </Button>
          <Button
            shortcut="deleteProfile"
            disabled={deleteBlockedReason !== null}
            title={deleteBlockedReason || undefined}
            onClick={() => setIsConfirmingDelete(true)}
          >
            Delete…
          </Button>
        </SettingsRow>
      </SettingsSection>
      {isRenaming && picked !== null && (
        <ProfileNameDialog
          title="Rename profile"
          confirmLabel="Rename"
          profiles={profiles}
          profileId={picked.id}
          initialName={picked.name}
          onSave={rename}
          onClose={() => setIsRenaming(false)}
        />
      )}
      {isConfirmingDelete && picked !== null && (
        <ConfirmDialog
          title={`Delete the profile ${picked.name}?`}
          message={deleteMessage(picked, isPickedActive, profileAfterRemoving(profiles, picked.id))}
          confirmLabel="Delete profile"
          onConfirm={() => void remove()}
          onCancel={() => setIsConfirmingDelete(false)}
        />
      )}
    </>
  );
}
