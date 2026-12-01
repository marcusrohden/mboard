import { profileShortcut, type ShortcutId } from '../shortcuts/keymap';
import { useShortcuts } from '../shortcuts/shortcuts';
import { useProfiles } from './ProfilesProvider';

/**
 * ⌃⌘1 to ⌃⌘9 switch to the first nine profiles, in their order, and ⌃⌘N makes a new one, while `enabled` and no
 * dialog is open. A screen turns them off while switching would lose its place, such as with a task open.
 */
export function useProfileShortcuts(enabled = true): void {
  const { list, switchTo, openNewProfile } = useProfiles();
  const profiles = list?.profiles ?? [];
  const switches = profiles.flatMap((profile, index) => {
    const shortcut = profileShortcut(index + 1);
    if (shortcut === null) return [];
    const run = (): void => {
      if (profile.id !== list?.activeId) switchTo(profile.id);
    };
    return [[shortcut, run] as const];
  });
  const newProfile: readonly [ShortcutId, () => void] = ['newProfile', () => openNewProfile()];
  useShortcuts([...switches, newProfile], enabled);
}
