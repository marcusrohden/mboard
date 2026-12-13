import type { CityTheme } from '../city-theme';
import { PASTEL_NIGHT_THEME } from './pastel-night';

export { CYBERPUNK_THEME } from './cyberpunk';
export { PASTEL_NIGHT_THEME } from './pastel-night';

/** The theme the city is drawn in. Changing the look is changing this one line, or adding a setting that picks it. */
export const ACTIVE_CITY_THEME: CityTheme = PASTEL_NIGHT_THEME;
