import { VIEW_PREFERENCE_KEYS, type ViewPreferenceKey, type ViewPreferences } from '../../domain';
import type { MboardApi } from '../../shared/contract';

/**
 * How the person last left mboard's views, as main keeps them in `view-preferences.json` in its app folder (ADR 0050),
 * held here once loaded so every view reads its own at once, as it first renders. A change shows at once and is
 * sent to main to keep; one main can't keep still holds until the app closes.
 */
class ViewPreferencesCache {
  private values: ViewPreferences = {};
  private api: Pick<MboardApi, 'setViewPreference'> | null = null;
  private readonly listeners = new Set<() => void>();

  /** The kept value of `key`, or `null` when none is kept. */
  getItem(key: ViewPreferenceKey): string | null {
    return this.values[key] ?? null;
  }

  /** Keeps `value` for `key`: at once here, and in main's file as soon as it can. */
  setItem(key: ViewPreferenceKey, value: string): void {
    if (this.values[key] === value) return;
    this.values = { ...this.values, [key]: value };
    for (const listener of this.listeners) listener();
    this.api?.setViewPreference(key, value).catch((error: unknown) => {
      console.error(`mboard could not keep the view preference ${key}:`, error);
    });
  }

  /** Calls `listener` after every change. Returns the function that stops it. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Starts from what main keeps, and sends later changes to `api`. */
  start(values: ViewPreferences, api: Pick<MboardApi, 'setViewPreference'>): void {
    this.values = { ...values };
    this.api = api;
  }

  /** Forgets everything held, for a test to start afresh. */
  reset(): void {
    this.values = {};
    this.api = null;
    this.listeners.clear();
  }
}

/** The view preferences every view reads and writes. */
export const viewPreferences = new ViewPreferencesCache();

/** What the renderer's local storage holds for `key`, or `null` when nothing, or when storage can't be read. */
function fromLocalStorage(key: ViewPreferenceKey): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Removes `key` from the renderer's local storage once main keeps it, so it is never read from there again. */
function forgetLocally(key: ViewPreferenceKey): void {
  try {
    window.localStorage.removeItem(key);
  } catch (error) {
    console.error(`mboard could not clear the view preference ${key} it kept before:`, error);
  }
}

/**
 * Loads the view preferences main keeps into `viewPreferences`. A preference an earlier mboard kept in the renderer's
 * local storage, and main doesn't keep yet, is moved to main once, then cleared from local storage. When main can't
 * be read, the views start from their defaults, and local storage is left as it is for the next launch.
 */
export async function loadViewPreferences(
  api: Pick<MboardApi, 'getViewPreferences' | 'setViewPreference'>,
): Promise<void> {
  let kept: ViewPreferences;
  try {
    kept = await api.getViewPreferences();
  } catch (error) {
    console.error('mboard could not read how you last left its views:', error);
    viewPreferences.start({}, api);
    return;
  }
  const values: ViewPreferences = { ...kept };
  for (const key of VIEW_PREFERENCE_KEYS) {
    const earlier = fromLocalStorage(key);
    if (earlier === null) continue;
    if (values[key] === undefined) {
      try {
        await api.setViewPreference(key, earlier);
        values[key] = earlier;
      } catch (error) {
        console.error(`mboard could not move the view preference ${key} to its app folder:`, error);
        continue;
      }
    }
    forgetLocally(key);
  }
  viewPreferences.start(values, api);
}
