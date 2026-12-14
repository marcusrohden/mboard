import { useCallback, useEffect, useState } from 'react';
import { COLUMNS, type Status } from '../../domain';

/** Where the renderer's local storage keeps the column the Agents view's tasks show, shared by every profile. */
export const TASKS_COLUMN_STORAGE_KEY = 'mboard.agentsTasksColumn';

/** The column shown before anything is remembered: what the agents are working on. */
export const DEFAULT_TASKS_COLUMN: Status = 'In progress';

/** Reads a remembered column, falling back to In progress for anything that isn't one of the board's columns. */
export function parseTasksColumn(stored: string | null): Status {
  return COLUMNS.find((column) => column === stored) ?? DEFAULT_TASKS_COLUMN;
}

function readRememberedColumn(): Status {
  try {
    return parseTasksColumn(window.localStorage.getItem(TASKS_COLUMN_STORAGE_KEY));
  } catch (error) {
    console.error('mboard could not read the tasks column it remembered:', error);
    return DEFAULT_TASKS_COLUMN;
  }
}

/**
 * The column whose tasks the Agents view shows, remembered across launches in local storage, as its layout is. Storage
 * that can't be read or written costs only the memory: the column still changes now.
 */
export function useTasksColumn(): { column: Status; setColumn: (column: Status) => void } {
  const [column, setColumnState] = useState(readRememberedColumn);

  useEffect(() => {
    try {
      window.localStorage.setItem(TASKS_COLUMN_STORAGE_KEY, column);
    } catch (error) {
      console.error('mboard could not remember the tasks column:', error);
    }
  }, [column]);

  const setColumn = useCallback((next: Status) => setColumnState(next), []);
  return { column, setColumn };
}
