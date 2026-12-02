import { useCallback, useEffect, useState } from 'react';
import { COLUMNS, type Status } from '../../domain';

/** How the board shows its columns: all five side by side, or one at a time in the single column view. */
export type BoardLayout = 'allColumns' | 'singleColumn';

export interface BoardLayoutState {
  layout: BoardLayout;
  /** The column the single column view shows. Kept while all columns are shown, for the next time. */
  shownColumn: Status;
}

export interface BoardLayoutControls extends BoardLayoutState {
  toggleLayout(): void;
  showColumn(status: Status): void;
}

/** Where the renderer's local storage keeps the board layout, shared by every profile (ADR 0020). */
export const BOARD_LAYOUT_STORAGE_KEY = 'mboard.boardLayout';

/** The layout before anything is remembered: all columns, with In progress ready for the single column view. */
export const DEFAULT_BOARD_LAYOUT: Readonly<BoardLayoutState> = Object.freeze({
  layout: 'allColumns',
  shownColumn: 'In progress',
});

const LAYOUTS: readonly BoardLayout[] = ['allColumns', 'singleColumn'];

function isLayout(value: unknown): value is BoardLayout {
  return LAYOUTS.includes(value as BoardLayout);
}

function isStatus(value: unknown): value is Status {
  return COLUMNS.includes(value as Status);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/**
 * Reads a remembered board layout. Each part that is missing or isn't one mboard knows falls back to its default
 * on its own, so a column renamed or removed in a later version never loses the layout.
 */
export function parseBoardLayout(stored: string | null): BoardLayoutState {
  const raw = stored === null ? null : parseJson(stored);
  const record = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  return {
    layout: isLayout(record['layout']) ? record['layout'] : DEFAULT_BOARD_LAYOUT.layout,
    shownColumn: isStatus(record['shownColumn']) ? record['shownColumn'] : DEFAULT_BOARD_LAYOUT.shownColumn,
  };
}

/**
 * The remembered board layout, or the default when local storage can't be read. Electron can refuse storage to
 * a page, and a board that opens in its default layout is better than one that doesn't open.
 */
function readRememberedLayout(): BoardLayoutState {
  try {
    return parseBoardLayout(window.localStorage.getItem(BOARD_LAYOUT_STORAGE_KEY));
  } catch (error) {
    console.error('mboard could not read the board layout it remembered:', error);
    return { ...DEFAULT_BOARD_LAYOUT };
  }
}

/** Remembers `state` for the next launch. A failure only costs that, so the layout still changes now. */
function rememberLayout(state: BoardLayoutState): void {
  try {
    window.localStorage.setItem(BOARD_LAYOUT_STORAGE_KEY, JSON.stringify(state));
  } catch (error) {
    console.error('mboard could not remember the board layout:', error);
  }
}

/**
 * The board's layout and the column the single column view shows, remembered across launches and profile
 * switches in the renderer's local storage (ADR 0020).
 */
export function useBoardLayout(): BoardLayoutControls {
  const [state, setState] = useState(readRememberedLayout);

  useEffect(() => rememberLayout(state), [state]);

  const toggleLayout = useCallback(() => {
    setState((current) => ({
      ...current,
      layout: current.layout === 'allColumns' ? 'singleColumn' : 'allColumns',
    }));
  }, []);

  const showColumn = useCallback((status: Status) => {
    setState((current) => (current.shownColumn === status ? current : { ...current, shownColumn: status }));
  }, []);

  return { ...state, toggleLayout, showColumn };
}
