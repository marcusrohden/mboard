import { describe, expect, it } from 'vitest';
import {
  CONTEXT_WARNING_SHARE,
  LARGE_CONTEXT_WINDOW,
  SMALL_CONTEXT_WINDOW,
  contextShare,
  contextWindowOf,
  isContextHigh,
} from './agentContext';

describe('contextWindowOf', () => {
  it.each([
    ['claude-opus-5-5', LARGE_CONTEXT_WINDOW],
    ['claude-sonnet-5-5', LARGE_CONTEXT_WINDOW],
    ['claude-haiku-5-5', LARGE_CONTEXT_WINDOW],
    ['claude-fable-5-2', LARGE_CONTEXT_WINDOW],
    ['claude-opus-4-6', LARGE_CONTEXT_WINDOW],
    ['claude-opus-4-8', LARGE_CONTEXT_WINDOW],
    ['claude-sonnet-4-6', LARGE_CONTEXT_WINDOW],
    ['claude-haiku-4-5', SMALL_CONTEXT_WINDOW],
    ['claude-haiku-4-5-20251001', SMALL_CONTEXT_WINDOW],
    ['claude-opus-4-5', SMALL_CONTEXT_WINDOW],
    ['claude-opus-4-1', SMALL_CONTEXT_WINDOW],
    ['claude-sonnet-4-5', SMALL_CONTEXT_WINDOW],
    ['claude-sonnet-4-5[1m]', LARGE_CONTEXT_WINDOW],
    ['claude-3-7-sonnet', SMALL_CONTEXT_WINDOW],
    ['claude-someday-9', LARGE_CONTEXT_WINDOW],
    ['claude-opus-4-20250514', SMALL_CONTEXT_WINDOW],
    ['claude-sonnet-4-20250514', SMALL_CONTEXT_WINDOW],
    ['claude-opus-4-5-20251101', SMALL_CONTEXT_WINDOW],
    ['claude-opus-4@20250514', SMALL_CONTEXT_WINDOW],
    ['claude-opus-4-1@20250805', SMALL_CONTEXT_WINDOW],
    ['us.anthropic.claude-sonnet-4-5-20250929-v1:0', SMALL_CONTEXT_WINDOW],
    ['anthropic.claude-opus-5-5', LARGE_CONTEXT_WINDOW],
    ['claude-opus-4-10', LARGE_CONTEXT_WINDOW],
    ['claude-3-5-haiku-20241022', SMALL_CONTEXT_WINDOW],
  ])('gives %s a window of %i', (model, window) => {
    expect(contextWindowOf(model, 1000)).toBe(window);
  });

  it('counts any session past 200k tokens as 1M, whatever its model', () => {
    expect(contextWindowOf('claude-sonnet-4-5', 250_000)).toBe(LARGE_CONTEXT_WINDOW);
  });
});

describe('contextShare and isContextHigh', () => {
  it('is unknown before the first reply', () => {
    expect(contextShare({ contextTokens: null, model: null })).toBeNull();
    expect(isContextHigh({ contextTokens: null, model: null })).toBe(false);
  });

  it(`flags a session past ${CONTEXT_WARNING_SHARE * 100}% of its window`, () => {
    expect(contextShare({ contextTokens: 250_000, model: 'claude-opus-5-5' })).toBe(0.25);
    expect(isContextHigh({ contextTokens: 250_000, model: 'claude-opus-5-5' })).toBe(false);
    expect(isContextHigh({ contextTokens: 310_000, model: 'claude-opus-5-5' })).toBe(true);
    expect(isContextHigh({ contextTokens: 61_000, model: 'claude-haiku-4-5' })).toBe(true);
  });

  it('flags by the percentage shown, so 30% is never flagged and 31% always is', () => {
    expect(isContextHigh({ contextTokens: 304_000, model: 'claude-opus-5-5' })).toBe(false);
    expect(isContextHigh({ contextTokens: 306_000, model: 'claude-opus-5-5' })).toBe(true);
  });

  it('never goes past full', () => {
    expect(contextShare({ contextTokens: 2_000_000, model: 'claude-opus-5-5' })).toBe(1);
  });
});
