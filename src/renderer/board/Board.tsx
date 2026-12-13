import { useId } from 'react';
import { COLUMNS, type LocalDate, type Status, type Task, type TaskId } from '../../domain';
import type { ColumnView } from '../lib/board-view';
import { useShortcut } from '../shortcuts/shortcuts';
import type { BoardLayout } from '../state/use-board-layout';
import { Button } from '../ui/Button';
import { BoardDnd, type ColumnIds } from './board-dnd';
import { Column } from './Column';
import { ColumnTabs } from './ColumnTabs';
import { TaskCardPreview } from './TaskCard';
import styles from './Board.module.css';

interface BoardProps {
  views: ColumnView[];
  isFiltered: boolean;
  today: LocalDate;
  layout: BoardLayout;
  /** The column the single column view shows. */
  shownColumn: Status;
  onShowColumn: (status: Status) => void;
  onOpen: (id: TaskId) => void;
  onArchive: (id: TaskId) => void;
  onComplete: (id: TaskId) => void;
  onComment: (id: TaskId) => void;
  onStartAgent: (id: TaskId) => void;
  onDelete: (id: TaskId) => void;
  onArchiveAll: () => void;
  onMove: (id: TaskId, status: Status, beforeId: TaskId | null) => Promise<boolean>;
  onNewTask: () => void;
}

function idsByColumn(views: ColumnView[]): ColumnIds {
  const ids: ColumnIds = { 'To do': [], 'In progress': [], Internal: [], 'With client': [], Done: [] };
  views.forEach((view) => {
    ids[view.status] = view.visible.map((task) => task.id);
  });
  return ids;
}

/**
 * The five columns, with drag and drop between and within them. While a task is dragged, the column it would
 * land in is highlighted. In the single column view only `shownColumn` is shown, full width under a tab for each
 * column, so a task can be dragged only within it. ⌥⌘A asks to archive all done tasks while Done has any, whichever
 * column is shown. An empty board invites the first task.
 */
export function Board({
  views,
  isFiltered,
  today,
  layout,
  shownColumn,
  onShowColumn,
  onOpen,
  onArchive,
  onComplete,
  onComment,
  onStartAgent,
  onDelete,
  onArchiveAll,
  onMove,
  onNewTask,
}: BoardProps) {
  const idPrefix = useId();
  const totalTasks = views.reduce((sum, view) => sum + view.total, 0);
  const doneTotal = views.find((view) => view.status === 'Done')?.total ?? 0;
  useShortcut('archiveAllDone', onArchiveAll, doneTotal > 0);
  const taskById = new Map<TaskId, Task>(views.flatMap((view) => view.visible.map((task) => [task.id, task] as const)));

  function renderDragPreview(id: TaskId) {
    const task = taskById.get(id);
    return task === undefined ? null : <TaskCardPreview task={task} today={today} />;
  }

  function columnPartId(status: Status, part: 'tab' | 'panel'): string {
    return `${idPrefix}-${part}-${COLUMNS.indexOf(status)}`;
  }

  function renderColumn(status: Status, columns: ColumnIds, landingStatus: Status | null) {
    const view = views.find((candidate) => candidate.status === status);
    if (view === undefined) return null;
    const tasks = columns[status].flatMap((id) => taskById.get(id) ?? []);
    return (
      <Column
        key={status}
        view={view}
        tasks={tasks}
        isFiltered={isFiltered}
        isDropTarget={landingStatus === status}
        today={today}
        onOpen={onOpen}
        onArchive={onArchive}
        onComplete={onComplete}
        onComment={onComment}
        onStartAgent={onStartAgent}
        onDelete={onDelete}
        onArchiveAll={onArchiveAll}
      />
    );
  }

  if (totalTasks === 0) {
    return (
      <div className={styles.empty}>
        <p className={styles.emptyText}>No tasks yet</p>
        <Button variant="primary" shortcutHint="newTask" onClick={onNewTask}>
          New task
        </Button>
      </div>
    );
  }

  return (
    <BoardDnd columns={idsByColumn(views)} onMove={onMove} renderDragPreview={renderDragPreview}>
      {(columns, landingStatus) =>
        layout === 'singleColumn' ? (
          <div className={styles.singleColumn}>
            <ColumnTabs views={views} shown={shownColumn} idFor={columnPartId} onShow={onShowColumn} />
            <div
              role="tabpanel"
              id={columnPartId(shownColumn, 'panel')}
              aria-labelledby={columnPartId(shownColumn, 'tab')}
              className={styles.panel}
            >
              {renderColumn(shownColumn, columns, landingStatus)}
            </div>
          </div>
        ) : (
          <div className={styles.board}>{COLUMNS.map((status) => renderColumn(status, columns, landingStatus))}</div>
        )
      }
    </BoardDnd>
  );
}
