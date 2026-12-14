import { useId } from 'react';
import { WALKING_SPEED_RANGE, useWalkingSpeed, walkingSpeedText } from '../agent-city/walking-speed';
import styles from './SettingsDialog.module.css';
import { SettingsRow, SettingsSection } from './SettingsSection';

/**
 * How the Agents view's city and HQ move: how fast the agents walk and fly there, for every profile. A change shows in
 * the scene at once.
 */
export function AgentsSceneSection() {
  const { speed, setSpeed } = useWalkingSpeed();
  const sliderId = useId();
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
    </SettingsSection>
  );
}
