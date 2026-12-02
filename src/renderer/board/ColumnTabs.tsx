import { useRef, type KeyboardEvent } from 'react';
import type { Status } from '../../domain';
import { columnCountLabel, type ColumnView } from '../lib/board-view';
import { formatShortcut } from '../shortcuts/keymap';
import { Button } from '../ui/Button';
import { ChevronIcon } from '../ui/ChevronIcon';
import { tabIndexAfterKey } from '../ui/tab-keys';
import styles from './ColumnTabs.module.css';

interface ColumnTabsProps {
  views: readonly ColumnView[];
  shown: Status;
  /** Makes an id unique to this board, for a column's tab and the panel that shows it. */
  idFor: (status: Status, part: 'tab' | 'panel') => string;
  onShow: (status: Status) => void;
}

const PREVIOUS_LABEL = 'Previous column';
const NEXT_LABEL = 'Next column';

/**
 * The single column view's tab bar: a tab for each column with its count, "shown of total" while filtered, between
 * **Previous column** (⇧⌘[) and **Next column** (⇧⌘]), which stop at the first and last columns. Within the bar,
 * the arrow keys, Home and End move to another tab and show it, as in any tab list.
 */
export function ColumnTabs({ views, shown, idFor, onShow }: ColumnTabsProps) {
  const tabs = useRef(new Map<Status, HTMLButtonElement>());
  const shownIndex = views.findIndex((view) => view.status === shown);
  const previous = views[shownIndex - 1]?.status;
  const next = views[shownIndex + 1]?.status;

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const target = tabIndexAfterKey(event.key, shownIndex, views.length);
    const status = target === null ? undefined : views[target]?.status;
    if (status === undefined) return;
    event.preventDefault();
    onShow(status);
    tabs.current.get(status)?.focus();
  }

  return (
    <div className={styles.bar}>
      <Button
        variant="quiet"
        className={styles.step}
        aria-label={PREVIOUS_LABEL}
        title={`${PREVIOUS_LABEL} (${formatShortcut('previousColumn')})`}
        shortcut="previousColumn"
        disabled={previous === undefined}
        onClick={() => previous !== undefined && onShow(previous)}
      >
        <ChevronIcon direction="left" />
      </Button>
      <div role="tablist" aria-label="Columns" className={styles.tabs} onKeyDown={handleKeyDown}>
        {views.map((view) => {
          const isShown = view.status === shown;
          return (
            <button
              key={view.status}
              ref={(element) => {
                if (element === null) tabs.current.delete(view.status);
                else tabs.current.set(view.status, element);
              }}
              type="button"
              role="tab"
              id={idFor(view.status, 'tab')}
              aria-selected={isShown}
              aria-controls={isShown ? idFor(view.status, 'panel') : undefined}
              tabIndex={isShown ? 0 : -1}
              className={styles.tab}
              onClick={() => onShow(view.status)}
            >
              {view.status} <span className={styles.count}>{columnCountLabel(view)}</span>
            </button>
          );
        })}
      </div>
      <Button
        variant="quiet"
        className={styles.step}
        aria-label={NEXT_LABEL}
        title={`${NEXT_LABEL} (${formatShortcut('nextColumn')})`}
        shortcut="nextColumn"
        disabled={next === undefined}
        onClick={() => next !== undefined && onShow(next)}
      >
        <ChevronIcon direction="right" />
      </Button>
    </div>
  );
}
