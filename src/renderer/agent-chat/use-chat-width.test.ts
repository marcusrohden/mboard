import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CHAT_WIDTH,
  MAX_CHAT_WIDTH,
  MIN_CHAT_WIDTH,
  clampChatWidth,
  maxChatWidth,
  parseChatWidth,
} from './use-chat-width';

describe('parseChatWidth', () => {
  it('reads back a remembered width, and falls back to the default for anything else', () => {
    expect(parseChatWidth('560')).toBe(560);
    for (const stored of [null, '', '12.5', '-400', '200', '5000', 'wide', '"560"']) {
      expect(parseChatWidth(stored), String(stored)).toBe(DEFAULT_CHAT_WIDTH);
    }
  });
});

describe('clampChatWidth', () => {
  it('keeps the drawer between its narrowest and 70% of the window, in whole pixels', () => {
    expect(clampChatWidth(100, 1_400)).toBe(MIN_CHAT_WIDTH);
    expect(clampChatWidth(600.4, 1_400)).toBe(600);
    expect(clampChatWidth(1_100, 1_400)).toBe(980);
    expect(clampChatWidth(5_000, 4_000)).toBe(MAX_CHAT_WIDTH);
  });

  it('never goes under its narrowest, however small the window', () => {
    expect(maxChatWidth(300)).toBe(MIN_CHAT_WIDTH);
    expect(clampChatWidth(500, 300)).toBe(MIN_CHAT_WIDTH);
  });
});
