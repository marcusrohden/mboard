import { describe, expect, it, vi } from 'vitest';
import { MAX_VIEW_PREFERENCE_LENGTH } from '../../domain';
import { useDomEnvironment } from '../testing/dom-environment';
import { loadViewPreferences, viewPreferences } from './view-preferences';

useDomEnvironment();

const LAYOUT = 'mboard.agentsLayout';
const WIDTH = 'mboard.agentChatWidth';

function bridge(kept: Record<string, string> = {}) {
  return {
    getViewPreferences: vi.fn(async (): Promise<Record<string, string>> => ({ ...kept })),
    setViewPreference: vi.fn<(key: string, value: string) => Promise<void>>(async () => undefined),
  };
}

describe('loadViewPreferences', () => {
  it('starts from what main keeps, and loads only once however often it is asked', async () => {
    const api = bridge({ [LAYOUT]: 'hq' });
    await Promise.all([loadViewPreferences(api), loadViewPreferences(api)]);
    expect(api.getViewPreferences).toHaveBeenCalledOnce();
    expect(viewPreferences.getItem(LAYOUT)).toBe('hq');
  });

  it('shows a preference it couldn’t move, and leaves it in local storage for the next launch, moving the others', async () => {
    window.localStorage.setItem(LAYOUT, 'cards');
    window.localStorage.setItem(WIDTH, '480');
    const api = bridge();
    api.setViewPreference.mockImplementation(async (key: string) => {
      if (key === LAYOUT) throw new Error('disk full');
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await loadViewPreferences(api);
    expect(viewPreferences.getItem(LAYOUT)).toBe('cards');
    expect(window.localStorage.getItem(LAYOUT)).toBe('cards');
    expect(window.localStorage.getItem(WIDTH)).toBeNull();
    viewPreferences.setItem(LAYOUT, 'cards');
    expect(api.setViewPreference).not.toHaveBeenCalledWith(LAYOUT, 'city');
  });

  it('starts from what local storage still holds when main can’t be read, and leaves it there', async () => {
    window.localStorage.setItem(LAYOUT, 'hq');
    const api = bridge();
    api.getViewPreferences.mockRejectedValue(new Error('unreadable'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await loadViewPreferences(api);
    expect(viewPreferences.getItem(LAYOUT)).toBe('hq');
    expect(window.localStorage.getItem(LAYOUT)).toBe('hq');
  });

  it('clears a value from local storage that main could never keep', async () => {
    window.localStorage.setItem(LAYOUT, 'x'.repeat(MAX_VIEW_PREFERENCE_LENGTH + 1));
    const api = bridge();
    await loadViewPreferences(api);
    expect(window.localStorage.getItem(LAYOUT)).toBeNull();
    expect(api.setViewPreference).not.toHaveBeenCalled();
  });

  it('keeps a change shown when main can’t keep it, and says so', async () => {
    const api = bridge();
    await loadViewPreferences(api);
    api.setViewPreference.mockRejectedValue(new Error('disk full'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    viewPreferences.setItem(WIDTH, '600');
    await vi.waitFor(() => expect(logged).toHaveBeenCalled());
    expect(viewPreferences.getItem(WIDTH)).toBe('600');
  });
});
