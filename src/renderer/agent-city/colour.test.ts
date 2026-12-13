import { describe, expect, it } from 'vitest';
import { agentHue, rotateHue } from './colour';

describe('rotateHue', () => {
  it('turns red to green and blue, and leaves greys as they are', () => {
    expect(rotateHue('#ff0000', 120)).toBe('#00ff00');
    expect(rotateHue('#ff0000', 240)).toBe('#0000ff');
    expect(rotateHue('#808080', 90)).toBe('#808080');
  });
});

describe('agentHue', () => {
  const hues = ['#ff2e88', '#00f0ff', '#ffe600'];

  it('uses the theme’s own hues first, then new ones, never repeating one', () => {
    const colours = Array.from({ length: 12 }, (_, index) => agentHue(hues, index));
    expect(colours.slice(0, 3)).toEqual(hues);
    expect(new Set(colours).size).toBe(12);
  });

  it('has no colour for a theme without hues', () => {
    expect(agentHue([], 0)).toBeUndefined();
  });
});
