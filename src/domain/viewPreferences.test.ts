import { describe, expect, it } from 'vitest';
import { MAX_VIEW_PREFERENCE_LENGTH, isViewPreferenceKey, sanitiseViewPreferences } from './viewPreferences';

describe('sanitiseViewPreferences', () => {
  it('keeps the known keys whose values can be kept, and drops anything else', () => {
    expect(
      sanitiseViewPreferences({
        'mboard.agentsLayout': 'cards',
        'mboard.agentChatWidth': '480',
        'mboard.unknown': 'x',
        'mboard.boardLayout': 42,
        'mboard.agentsTasksColumn': 'a\nb',
        'mboard.agentsWalkingSpeed': 'x'.repeat(MAX_VIEW_PREFERENCE_LENGTH + 1),
      }),
    ).toEqual({ 'mboard.agentsLayout': 'cards', 'mboard.agentChatWidth': '480' });
  });

  it('reads anything that is not an object as none kept', () => {
    expect(sanitiseViewPreferences(null)).toEqual({});
    expect(sanitiseViewPreferences(['cards'])).toEqual({});
  });

  it('knows only its own keys', () => {
    expect(isViewPreferenceKey('mboard.boardLayout')).toBe(true);
    expect(isViewPreferenceKey('mboard.other')).toBe(false);
  });
});
