import type { AppState } from '../../shared/contract';
import { ProfileMenu } from '../profiles/ProfileMenu';
import { useProfiles } from '../profiles/ProfilesProvider';
import { useProfileShortcuts } from '../profiles/use-profile-shortcuts';
import { FolderPicker } from './FolderPicker';
import styles from './Screens.module.css';

interface SetupScreenProps {
  onState: (state: AppState) => void;
}

/**
 * First run, and a new profile: explains what the board folder is and lets the person choose one. With more than
 * one profile, it names the profile the folder is for and offers the profile list, so another profile is a click
 * or ⌃⌘1–9 away.
 */
export function SetupScreen({ onState }: SetupScreenProps) {
  const { list, active } = useProfiles();
  useProfileShortcuts();
  const hasOtherProfiles = (list?.profiles.length ?? 0) > 1;
  const heading =
    hasOtherProfiles && active !== null ? `Choose a board folder for ${active.name}` : 'Choose your board folder';

  return (
    <main className={styles.screen}>
      {hasOtherProfiles && <ProfileMenu fallbackName="" className={styles.profileMenu} />}
      <h1 className={styles.heading}>{heading}</h1>
      <p className={styles.explanation}>
        mboard keeps every task as a markdown file in a folder of your choice. Pick an empty folder, or an existing
        mboard board, ideally inside your Obsidian vault so that you can read and edit the tasks there too.
      </p>
      <FolderPicker onAccepted={onState} />
    </main>
  );
}
