import { useCallback, useState, useSyncExternalStore } from 'react';
import type { ViewPreferenceKey } from '../../domain';
import { viewPreferences } from '../view-preferences/view-preferences';

/** The view preference that keeps the chat drawer's width, shared by every profile (ADR 0050). */
export const CHAT_WIDTH_STORAGE_KEY = 'mboard.agentChatWidth' satisfies ViewPreferenceKey;

/** The drawer's width before the person sets one, as other drawers are, in pixels. */
export const DEFAULT_CHAT_WIDTH = 400;
/** The narrowest the drawer goes, in pixels, however small the window. */
export const MIN_CHAT_WIDTH = 320;
/** The widest the drawer goes, in pixels, however big the window. */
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
  return parseChatWidth(viewPreferences.getItem(CHAT_WIDTH_STORAGE_KEY));
}

function rememberWidth(width: number): void {
  viewPreferences.setItem(CHAT_WIDTH_STORAGE_KEY, String(width));
}

function subscribeToWindowWidth(onChange: () => void): () => void {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}

function windowWidth(): number {
  return window.innerWidth;
}

/** The chat drawer's width and how to change it. */
export interface ChatWidth {
  /** The width the drawer shows: the person's, kept within what the window allows now. */
  width: number;
  /** The widest the window allows now. */
  maxWidth: number;
  /** Shows `width` now, clamped to what the window allows, without remembering it, as while dragging. */
  preview: (width: number) => void;
  /** Shows `width`, clamped, and remembers it across launches. */
  commit: (width: number) => void;
}

/**
 * The chat drawer's width, remembered across launches in mboard's view preferences, as the Agents view's layout is
 * (ADR 0050). A drag previews each step and remembers only where it ends. The person's width is kept as they set it,
 * and shown within what the window allows, so a window made smaller and then bigger again gets it back.
 */
export function useChatWidth(): ChatWidth {
  const [chosen, setChosen] = useState(readRememberedWidth);
  const currentWindowWidth = useSyncExternalStore(subscribeToWindowWidth, windowWidth);
  const preview = useCallback((next: number) => setChosen(clampChatWidth(next, window.innerWidth)), []);
  const commit = useCallback((next: number) => {
    const clamped = clampChatWidth(next, window.innerWidth);
    setChosen(clamped);
    rememberWidth(clamped);
  }, []);
  return {
    width: clampChatWidth(chosen, currentWindowWidth),
    maxWidth: maxChatWidth(currentWindowWidth),
    preview,
    commit,
  };
}
