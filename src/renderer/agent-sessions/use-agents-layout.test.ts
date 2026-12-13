import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENTS_LAYOUT, parseAgentsLayout } from './use-agents-layout';

describe('parseAgentsLayout', () => {
  it('starts with the city', () => {
    expect(parseAgentsLayout(null)).toBe('city');
    expect(DEFAULT_AGENTS_LAYOUT).toBe('city');
  });

  it('reads back a remembered layout, and falls back to the city for anything else', () => {
    expect(parseAgentsLayout('cards')).toBe('cards');
    expect(parseAgentsLayout('city')).toBe('city');
    expect(parseAgentsLayout('hq')).toBe('hq');
    for (const stored of ['', 'grid', '"cards"', '{}']) expect(parseAgentsLayout(stored), stored).toBe('city');
  });
});
