import { useCallback, useState } from 'react';

/** Where the renderer's local storage keeps the chat drawer's width, shared by every profile. */
export const CHAT_WIDTH_STORAGE_KEY = 'mboard.agentChatWidth';

/** The drawer's width before the person sets one, as other drawers are, in pixels. */
export const DEFAULT_CHAT_WIDTH = 400;
export const MIN_CHAT_WIDTH = 320;
export const MAX_CHAT_WIDTH = 1_200;

/** The share of the window the drawer may take at most, in percent, so the Agents view beside it stays usable. */
export const MAX_CHAT_WINDOW_PERCENT = 70;

/** The widest the drawer may be in a window `windowWidth` pixels wide, never under its narrowest. */
export function maxChatWidth(windowWidth: number): number {
  return Math.max(MIN_CHAT_WIDTH, Math.min(MAX_CHAT_WIDTH, Math.floor((windowWidth * MAX_CHAT_WINDOW_PERCENT) / 100)));
}

/** `width` rounded to whole pixels and kept between the narrowest and the widest the window allows. */
export function clampChatWidth(width: number, windowWidth: number): number {
  return Math.min(maxChatWidth(windowWidth), Math.max(MIN_CHAT_WIDTH, Math.round(width)));
}

/** Reads a remembered width, falling back to the default for anything that isn't a width the drawer can take. */
export function parseChatWidth(stored: string | null): number {
  if (stored === null || !/^\d+$/.test(stored)) return DEFAULT_CHAT_WIDTH;
  const width = Number(stored);
  return width >= MIN_CHAT_WIDTH && width <= MAX_CHAT_WIDTH ? width : DEFAULT_CHAT_WIDTH;
}

function readRememberedWidth(): number {
  try {
    return parseChatWidth(window.localStorage.getItem(CHAT_WIDTH_STORAGE_KEY));
  } catch (error) {
    console.error('mboard could not read the chat width it remembered:', error);
    return DEFAULT_CHAT_WIDTH;
  }
}

function rememberWidth(width: number): void {
  try {
    window.localStorage.setItem(CHAT_WIDTH_STORAGE_KEY, String(width));
  } catch (error) {
    console.error('mboard could not remember the chat width:', error);
  }
}

/** The chat drawer's width and how to change it. */
export interface ChatWidth {
  width: number;
  /** Shows `width` now, clamped to what the window allows, without remembering it, as while dragging. */
  preview: (width: number) => void;
  /** Shows `width`, clamped, and remembers it across launches. */
  commit: (width: number) => void;
}

/**
 * The chat drawer's width, remembered across launches in local storage, as the Agents view's layout is. A drag
 * previews each step and remembers only where it ends. Storage that can't be read or written costs only the memory.
 */
export function useChatWidth(): ChatWidth {
  const [width, setWidth] = useState(readRememberedWidth);
  const preview = useCallback((next: number) => setWidth(clampChatWidth(next, window.innerWidth)), []);
  const commit = useCallback((next: number) => {
    const clamped = clampChatWidth(next, window.innerWidth);
    setWidth(clamped);
    rememberWidth(clamped);
  }, []);
  return { width, preview, commit };
}
