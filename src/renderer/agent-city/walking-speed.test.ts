import { describe, expect, it } from 'vitest';
import { DEFAULT_WALKING_SPEED, WALKING_SPEED_RANGE, parseWalkingSpeed, walkingSpeedText } from './walking-speed';

describe('parseWalkingSpeed', () => {
  it('reads a remembered speed', () => {
    expect(parseWalkingSpeed('1.5')).toBe(1.5);
    expect(parseWalkingSpeed('0.25')).toBe(0.25);
  });

  it('falls back to the usual speed for nothing, or anything that is not a number', () => {
    expect(parseWalkingSpeed(null)).toBe(DEFAULT_WALKING_SPEED);
    expect(parseWalkingSpeed('')).toBe(DEFAULT_WALKING_SPEED);
    expect(parseWalkingSpeed('fast')).toBe(DEFAULT_WALKING_SPEED);
    expect(parseWalkingSpeed('Infinity')).toBe(DEFAULT_WALKING_SPEED);
  });

  it('keeps a speed inside the range, on a step', () => {
    expect(parseWalkingSpeed('0')).toBe(WALKING_SPEED_RANGE.min);
    expect(parseWalkingSpeed('-2')).toBe(WALKING_SPEED_RANGE.min);
    expect(parseWalkingSpeed('40')).toBe(WALKING_SPEED_RANGE.max);
    expect(parseWalkingSpeed('1.3')).toBe(1.25);
  });
});

describe('walkingSpeedText', () => {
  it('reads as a multiple of the usual speed', () => {
    expect(walkingSpeedText(1)).toBe('1×');
    expect(walkingSpeedText(0.75)).toBe('0.75×');
  });
});
