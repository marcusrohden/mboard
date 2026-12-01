import { useId, useState } from 'react';
import { profileNameProblem } from '../../domain';
import type { ProfileId, ProfileSummary } from '../../shared/contract';
import { Button } from '../ui/Button';
import fields from '../ui/fields.module.css';
import { AUTOFOCUS_ATTRIBUTE, Modal } from '../ui/Modal';
import styles from './ProfileNameDialog.module.css';

interface ProfileNameDialogProps {
  title: string;
  description?: string;
  confirmLabel: string;
  /** Every profile, whose names the new one must not repeat. */
  profiles: readonly ProfileSummary[];
  /** The profile being renamed, or `null` for a new one. */
  profileId: ProfileId | null;
  initialName: string;
  /** Saves the name and resolves with whether it was saved. The dialog closes only when it was. */
  onSave: (name: string) => Promise<boolean>;
  onClose: () => void;
}

/**
 * Asks for a profile's name, to make a new profile or rename one. A name that is empty, too long or already
 * another profile's, ignoring case, is explained under the field and not sent. ⌘↵ or Enter saves, and ⌘. or Esc
 * cancels. The dialog stays open when saving fails.
 */
export function ProfileNameDialog({
  title,
  description,
  confirmLabel,
  profiles,
  profileId,
  initialName,
  onSave,
  onClose,
}: ProfileNameDialogProps) {
  const nameId = useId();
  const [name, setName] = useState(initialName);
  const [problem, setProblem] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  async function save(): Promise<void> {
    if (isSaving) return;
    const found = profileNameProblem(name, { profiles }, profileId);
    setProblem(found);
    if (found !== null) return;
    setIsSaving(true);
    const isSaved = await onSave(name);
    setIsSaving(false);
    if (isSaved) onClose();
  }

  return (
    <Modal label={title} onClose={onClose}>
      <div className={styles.form}>
        <h2 className={styles.heading}>{title}</h2>
        {description !== undefined && <p className={styles.description}>{description}</p>}
        <div className={fields.field}>
          <label htmlFor={nameId} className={fields.label}>
            Name
          </label>
          <input
            id={nameId}
            type="text"
            value={name}
            aria-required="true"
            aria-invalid={problem !== null || undefined}
            aria-describedby={problem !== null ? `${nameId}-error` : undefined}
            {...{ [AUTOFOCUS_ATTRIBUTE]: '' }}
            onChange={(event) => {
              setName(event.target.value);
              setProblem(null);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) {
                event.preventDefault();
                void save();
              }
            }}
          />
          {problem !== null && (
            <p id={`${nameId}-error`} role="alert" className={fields.error}>
              {problem}
            </p>
          )}
        </div>
        <div className={styles.actions}>
          <Button shortcut="cancel" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={isSaving} shortcut="confirm" onClick={() => void save()}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
