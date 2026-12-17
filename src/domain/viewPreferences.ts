/**
 * How the person last left mboard's views, such as the board's layout or the chat drawer's width, kept in a JSON
 * file in mboard's app folder and shared by every profile (ADR 0050). Each is kept as text, as the view that owns it
 * writes it, and read back by that view, which falls back to its default for anything it doesn't know.
 */

import { hasControlCharacters } from './agentChat';

/** Every view preference mboard keeps, by the key its view reads and writes it under. */
export const VIEW_PREFERENCE_KEYS = [
  'mboard.boardLayout',
  'mboard.agentsLayout',
  'mboard.agentsTasksColumn',
  'mboard.agentsWalkingSpeed',
  'mboard.agentChatWidth',
  'mboard.agentsProfileFilter',
  'mboard.agentsInactiveAfter',
  'mboard.agentsInactiveOpen',
] as const;

export type ViewPreferenceKey = (typeof VIEW_PREFERENCE_KEYS)[number];

/** The view preferences kept, by key. A key missing has no preference kept. */
export type ViewPreferences = Partial<Record<ViewPreferenceKey, string>>;

/** The longest a view preference may be, in characters, as ADR 0053 raised it; kept so no view preference kept since is dropped. */
export const MAX_VIEW_PREFERENCE_LENGTH = 16_000;

/** Whether `key` names one of the view preferences mboard keeps. */
export function isViewPreferenceKey(key: unknown): key is ViewPreferenceKey {
  return VIEW_PREFERENCE_KEYS.includes(key as ViewPreferenceKey);
}

/** Whether `value` can be kept as a view preference: one line of text no longer than the limit, without control characters. */
export function isViewPreferenceValue(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_VIEW_PREFERENCE_LENGTH &&
    !hasControlCharacters(value) &&
    !/[\n\t]/.test(value)
  );
}

/** Reads kept view preferences, keeping each known key whose value can be kept and dropping anything else. */
export function sanitiseViewPreferences(raw: unknown): ViewPreferences {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const source = raw as Record<string, unknown>;
  const kept: ViewPreferences = {};
  for (const key of VIEW_PREFERENCE_KEYS) {
    const value = source[key];
    if (isViewPreferenceValue(value)) kept[key] = value;
  }
  return kept;
}
