import { describe, expect, it } from 'vitest';
import { fittedScale } from './use-fitted-scale';

describe('fittedScale', () => {
  it('picks the largest whole multiple that fits both the width and the height', () => {
    expect(fittedScale(1500, 2000)).toBe(3);
    expect(fittedScale(1500, 600)).toBe(2);
    expect(fittedScale(1000, 300)).toBe(1);
  });

  it('never goes below the city’s own size when the width allows it', () => {
    expect(fittedScale(960, 100)).toBe(1);
  });

  it('shrinks to the width in a narrow space', () => {
    expect(fittedScale(240, 1000)).toBe(0.5);
    expect(fittedScale(0, 1000)).toBe(0);
  });
});
