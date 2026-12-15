import type { CSSProperties } from 'react';
import type { CityStage } from '../../domain';
import { CITY_STAGE_WORDS } from '../agent-city/city-text';
import { ACTIVE_CITY_THEME } from '../agent-city/themes';
import { CARD_STAGE_ORDER } from './stage-groups';
import styles from './StageSummary.module.css';

/** A stage's colour, as its district in the city shows it, for a style's `--stage-colour`. */
export function stageColourStyle(stage: CityStage): CSSProperties {
  return { '--stage-colour': ACTIVE_CITY_THEME.districts[stage].neon } as CSSProperties;
}

/** A stage in words with a capital, such as `Waiting on you`. */
export function stageTitle(stage: CityStage): string {
  const words = CITY_STAGE_WORDS[stage];
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * What the agents are doing, at a glance: a bar with a stretch in each stage's colour as long as its share of the
 * agents, then each stage's name and how many agents are in it, faded when none are.
 */
export function StageSummary({ counts }: { counts: ReadonlyMap<CityStage, number> }) {
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  return (
    <div className={styles.summary}>
      {total > 0 && (
        <div className={styles.bar} aria-hidden="true">
          {CARD_STAGE_ORDER.filter((stage) => (counts.get(stage) ?? 0) > 0).map((stage) => (
            <span
              key={stage}
              className={styles.segment}
              style={{ ...stageColourStyle(stage), flexGrow: counts.get(stage) ?? 0 }}
            />
          ))}
        </div>
      )}
      <ul className={styles.legend} aria-label="Agents by stage">
        {CARD_STAGE_ORDER.map((stage) => {
          const count = counts.get(stage) ?? 0;
          return (
            <li key={stage} className={styles.entry} data-empty={count === 0} style={stageColourStyle(stage)}>
              <span className={styles.swatch} aria-hidden="true" />
              {stageTitle(stage)}
              <span className={styles.count}>{count}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
