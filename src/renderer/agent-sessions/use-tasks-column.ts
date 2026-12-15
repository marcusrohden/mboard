import { useCallback, useEffect, useState } from 'react';
import { COLUMNS, type Status, type ViewPreferenceKey } from '../../domain';
import { viewPreferences } from '../view-preferences/view-preferences';

/** The view preference that keeps the column the Agents view's tasks show, shared by every profile (ADR 0050). */
export const TASKS_COLUMN_STORAGE_KEY = 'mboard.agentsTasksColumn' satisfies ViewPreferenceKey;

/** The column shown before anything is remembered: what the agents are working on. */
export const DEFAULT_TASKS_COLUMN: Status = 'In progress';

/** Reads a remembered column, falling back to In progress for anything that isn't one of the board's columns. */
export function parseTasksColumn(stored: string | null): Status {
  return COLUMNS.find((column) => column === stored) ?? DEFAULT_TASKS_COLUMN;
}

function readRememberedColumn(): Status {
  return parseTasksColumn(viewPreferences.getItem(TASKS_COLUMN_STORAGE_KEY));
}

/** The column whose tasks the Agents view shows, remembered across launches, as its layout is (ADR 0050). */
export function useTasksColumn(): { column: Status; setColumn: (column: Status) => void } {
  const [column, setColumnState] = useState(readRememberedColumn);
  useEffect(() => viewPreferences.setItem(TASKS_COLUMN_STORAGE_KEY, column), [column]);
  const setColumn = useCallback((next: Status) => setColumnState(next), []);
  return { column, setColumn };
}
