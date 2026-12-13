import type { CityStage } from '../../domain';

/** What an agent in each district is doing, in words: for the signs and for screen readers. */
export const CITY_STAGE_WORDS: Readonly<Record<CityStage, string>> = {
  research: 'researching',
  execute: 'executing',
  delegate: 'delegating',
  plan: 'planning',
  waiting: 'waiting on you',
  idle: 'idle',
};
