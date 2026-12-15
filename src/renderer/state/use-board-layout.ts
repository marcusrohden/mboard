import { useCallback, useEffect, useState } from 'react';
import { COLUMNS, type Status, type ViewPreferenceKey } from '../../domain';
import { viewPreferences } from '../view-preferences/view-preferences';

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

/** The view preference that keeps the board layout, shared by every profile (ADR 0020, ADR 0050). */
export const BOARD_LAYOUT_STORAGE_KEY = 'mboard.boardLayout' satisfies ViewPreferenceKey;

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

function readRememberedLayout(): BoardLayoutState {
  return parseBoardLayout(viewPreferences.getItem(BOARD_LAYOUT_STORAGE_KEY));
}

/** Remembers `state` for the next launch. */
function rememberLayout(state: BoardLayoutState): void {
  viewPreferences.setItem(BOARD_LAYOUT_STORAGE_KEY, JSON.stringify(state));
}

/**
 * The board's layout and the column the single column view shows, remembered across launches and profile
 * switches in mboard's view preferences (ADR 0020, ADR 0050).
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
