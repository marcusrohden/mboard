import { useId, useState } from 'react';
import type { ProfileId, ProfileSummary } from '../../shared/contract';
import { ProfileNameDialog } from '../profiles/ProfileNameDialog';
import { useProfiles } from '../profiles/ProfilesProvider';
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

function deleteMessage(profile: ProfileSummary, isActive: boolean, next: ProfileSummary | undefined): string {
  const switching = isActive && next !== undefined ? ` mboard switches to ${next.name} first.` : '';
  return `Its board folder and task files stay where they are, and its saved prompts move to the Trash.${switching}`;
}

function nextActiveAfterDeleting(profiles: readonly ProfileSummary[], id: ProfileId): ProfileSummary | undefined {
  const index = profiles.findIndex((profile) => profile.id === id);
  const others = profiles.filter((profile) => profile.id !== id);
  return others[Math.min(index, others.length - 1)];
}

/**
 * Settings › Profiles (ADR 0019): every profile with its board folder, one of them picked, and **New profile…**,
 * **Rename…** and **Delete…** for the picked one. It starts on the active profile. The last profile can't be
 * deleted, and deleting one never touches its board folder.
 */
export function ProfilesSection({ onNewProfile }: ProfilesSectionProps) {
  const { list, openNewProfile } = useProfiles();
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

  async function rename(name: string): Promise<boolean> {
    if (picked === null) return false;
    return (await run((api) => api.renameProfile(picked.id, name))).ok;
  }

  async function remove(): Promise<void> {
    setIsConfirmingDelete(false);
    if (picked === null) return;
    const result = await run((api) => api.deleteProfile(picked.id));
    if (result.ok) setPickedId(null);
  }

  return (
    <>
      <SettingsSection
        title="Profiles"
        note={`Each profile has its own board folder, age colours, agent settings and saved prompts. Switch profile with its name at the top of the board, or with ${PROFILE_SHORTCUTS_HINT}.`}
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
                  <code className={styles.path}>{profile.boardPath ?? 'No board folder yet'}</code>
                </span>
              </label>
            );
          })}
        </div>
        <SettingsRow label={picked === null ? 'No profile picked' : picked.name}>
          <Button
            shortcut="newProfile"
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
            disabled={picked === null || profiles.length < 2}
            title={profiles.length < 2 ? 'Keep at least one profile.' : undefined}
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
          message={deleteMessage(picked, isPickedActive, nextActiveAfterDeleting(profiles, picked.id))}
          confirmLabel="Delete profile"
          onConfirm={() => void remove()}
          onCancel={() => setIsConfirmingDelete(false)}
        />
      )}
    </>
  );
}
