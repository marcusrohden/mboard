import { useId } from 'react';
import { WALKING_SPEED_RANGE, useWalkingSpeed, walkingSpeedText } from '../agent-city/walking-speed';
import {
  INACTIVE_AFTER_CHOICES,
  inactiveAfterText,
  parseInactiveAfter,
  useInactiveAfter,
} from '../agent-sessions/inactive-after';
import { ShortcutHint, shortcutAttributes, useShortcut } from '../shortcuts/shortcuts';
import styles from './SettingsDialog.module.css';
import { SettingsRow, SettingsSection } from './SettingsSection';

/**
 * How the Agents view shows its agents, for every profile: how fast they walk and fly in the city and HQ, and how
 * long one stays idle before it is not active, at the pool (ADR 0067). A change shows at once.
 */
export function AgentsSceneSection() {
  const { speed, setSpeed } = useWalkingSpeed();
  const { choice: inactiveAfter, setChoice: setInactiveAfter } = useInactiveAfter();
  const sliderId = useId();
  const inactiveId = useId();
  useShortcut('nextInactiveAfter', () => {
    const next =
      INACTIVE_AFTER_CHOICES[(INACTIVE_AFTER_CHOICES.indexOf(inactiveAfter) + 1) % INACTIVE_AFTER_CHOICES.length];
    if (next !== undefined) setInactiveAfter(next);
  });
  const { min, max, step } = WALKING_SPEED_RANGE;
  return (
    <SettingsSection title="Agents view">
      <SettingsRow
        label="Walking speed"
        labelFor={sliderId}
        description="How fast agents walk and fly in the city and the HQ. 1× is the usual speed."
      >
        <input
          id={sliderId}
          type="range"
          className={styles.range}
          min={min}
          max={max}
          step={step}
          value={speed}
          aria-valuetext={walkingSpeedText(speed)}
          onChange={(event) => setSpeed(Number(event.target.value))}
        />
        <output htmlFor={sliderId} className={styles.rangeValue}>
          {walkingSpeedText(speed)}
        </output>
      </SettingsRow>
      <SettingsRow
        label="Not active after"
        labelFor={inactiveId}
        description="How long an agent stays idle before it goes to the pool, in the last group of Cards and by the pool in the city and the HQ."
      >
        <select
          id={inactiveId}
          className={styles.select}
          value={inactiveAfter}
          {...shortcutAttributes('nextInactiveAfter')}
          onChange={(event) => setInactiveAfter(parseInactiveAfter(event.target.value))}
        >
          {INACTIVE_AFTER_CHOICES.map((choice) => (
            <option key={choice} value={choice}>
              {inactiveAfterText(choice)}
            </option>
          ))}
        </select>
        <ShortcutHint id="nextInactiveAfter" />
      </SettingsRow>
    </SettingsSection>
  );
}
