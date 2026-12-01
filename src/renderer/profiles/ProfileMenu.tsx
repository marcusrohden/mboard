import { useEffect, useId, useRef, useState } from 'react';
import type { ProfileId } from '../../shared/contract';
import { profileShortcut } from '../shortcuts/keymap';
import { ShortcutHint, shortcutAttributes, useShortcut } from '../shortcuts/shortcuts';
import { Button } from '../ui/Button';
import { CheckIcon } from '../ui/CheckIcon';
import styles from './ProfileMenu.module.css';
import { useProfiles } from './ProfilesProvider';

interface ProfileMenuProps {
  /** The name to show while the profiles load. */
  fallbackName: string;
  /** Why switching profile is off for now, such as an open task, or `null` when it is on. */
  blockedReason?: string | null;
  className?: string;
}

/**
 * The active profile's name as a button that opens the list of profiles beneath it (ADR 0019): each with a tick
 * on the active one and its ⌃⌘1–9 shortcut, then **New profile…**. ⌃⌘0 opens it too, moving focus to it. Choosing
 * a profile switches to it. The list closes on Esc, on a click outside it, or when focus leaves it.
 */
export function ProfileMenu({ fallbackName, blockedReason = null, className }: ProfileMenuProps) {
  const { list, active, switchTo, openNewProfile } = useProfiles();
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const isBlocked = blockedReason !== null;

  useShortcut(
    'openProfileMenu',
    () => {
      rootRef.current?.querySelector('button')?.focus();
      setIsOpen((open) => !open);
    },
    !isBlocked,
  );

  useEffect(() => {
    if (isBlocked) setIsOpen(false);
  }, [isBlocked]);

  useEffect(() => {
    if (!isOpen) return undefined;
    function closeOnOutsidePointer(event: PointerEvent): void {
      if (rootRef.current !== null && event.target instanceof Node && !rootRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer);
    return () => document.removeEventListener('pointerdown', closeOnOutsidePointer);
  }, [isOpen]);

  function choose(id: ProfileId): void {
    setIsOpen(false);
    if (id !== list?.activeId) switchTo(id);
  }

  function startNewProfile(): void {
    setIsOpen(false);
    openNewProfile();
  }

  const name = active?.name ?? fallbackName;
  const title = isBlocked ? blockedReason : (active?.boardPath ?? 'No board folder yet');

  return (
    <div
      ref={rootRef}
      className={[styles.root, className].filter(Boolean).join(' ')}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && isOpen) {
          event.stopPropagation();
          setIsOpen(false);
          rootRef.current?.querySelector('button')?.focus();
        }
      }}
      onBlur={(event) => {
        if (isOpen && !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
          setIsOpen(false);
        }
      }}
    >
      <Button
        variant="quiet"
        className={styles.trigger}
        aria-haspopup="true"
        aria-expanded={isOpen}
        aria-controls={isOpen ? panelId : undefined}
        title={title}
        disabled={isBlocked}
        shortcutHint="openProfileMenu"
        onClick={() => setIsOpen((open) => !open)}
      >
        {name}
        <span aria-hidden="true" className={styles.chevron}>
          ▾
        </span>
      </Button>
      {isOpen && (
        <div id={panelId} role="group" aria-label="Profiles" className={styles.panel}>
          {(list?.profiles ?? []).map((profile, index) => {
            const isActive = profile.id === list?.activeId;
            const shortcut = profileShortcut(index + 1) ?? undefined;
            return (
              <button
                key={profile.id}
                type="button"
                className={styles.item}
                aria-current={isActive || undefined}
                title={profile.boardPath ?? 'No board folder yet'}
                {...shortcutAttributes(shortcut)}
                onClick={() => choose(profile.id)}
              >
                <span className={styles.tick}>{isActive && <CheckIcon />}</span>
                <span className={styles.itemName}>{profile.name}</span>
                {shortcut !== undefined && <ShortcutHint id={shortcut} />}
              </button>
            );
          })}
          <div role="separator" className={styles.separator} />
          <button type="button" className={styles.item} {...shortcutAttributes('newProfile')} onClick={startNewProfile}>
            <span className={styles.tick} />
            <span className={styles.itemName}>New profile…</span>
            <ShortcutHint id="newProfile" />
          </button>
        </div>
      )}
    </div>
  );
}
