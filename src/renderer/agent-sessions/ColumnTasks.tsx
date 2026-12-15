import { useMemo } from 'react';
import {
  COLUMNS,
  canStartAgentFor,
  columnTasks,
  type LocalDate,
  type Status,
  type Task,
  type TaskId,
} from '../../domain';
import { useIsStartingAgent } from '../agent-chat/starting-agents';
import { AgeChip } from '../ui/AgeChip';
import { AgentIcon } from '../ui/AgentIcon';
import { ProjectLabel } from '../ui/ProjectLabel';
import { SectionBox } from '../ui/SectionBox';
import { useTasksColumn } from './use-tasks-column';
import styles from './ColumnTasks.module.css';

interface ColumnTasksProps {
  /** The active profile's tasks, every column's. */
  tasks: readonly Task[];
  today: LocalDate;
  onOpen: (id: TaskId) => void;
  onStartAgent: (id: TaskId) => void;
}

/**
 * The active profile's tasks in the Agents view, a column at a time, in a box of their own above the live agents
 * (ADR 0030, ADR 0033). Along its top, a block per board column, with how many tasks it holds, picks the column shown;
 * the one shown is highlighted, and In progress is shown until another is picked, remembered across launches. Each
 * task opens in the task drawer, and one still being worked on has a button that starts a new agent session on it,
 * which waits while that agent starts.
 */
export function ColumnTasks({ tasks, today, onOpen, onStartAgent }: ColumnTasksProps) {
  const { column, setColumn } = useTasksColumn();
  const byColumn = useMemo(
    () => new Map<Status, Task[]>(COLUMNS.map((status) => [status, columnTasks(tasks, status)])),
    [tasks],
  );
  const shown = byColumn.get(column) ?? [];
  return (
    <SectionBox title="Tasks" count={shown.length}>
      <div className={styles.columns} role="group" aria-label="Show the tasks in">
        {COLUMNS.map((status) => (
          <button
            key={status}
            type="button"
            className={styles.column}
            aria-pressed={status === column}
            onClick={() => setColumn(status)}
          >
            <span className={styles.columnName}>{status}</span>
            <span className={styles.columnCount}>{byColumn.get(status)?.length ?? 0}</span>
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className={styles.empty}>{`Nothing is in ${column}.`}</p>
      ) : (
        <ul className={styles.list} aria-label={`${column} tasks`}>
          {shown.map((task) => (
            <li key={task.id} className={styles.item}>
              <button type="button" className={styles.task} onClick={() => onOpen(task.id)}>
                <span className={styles.title}>{task.title}</span>
                <span className={styles.meta}>
                  {task.project !== null && <ProjectLabel project={task.project} />}
                  <AgeChip task={task} today={today} />
                </span>
              </button>
              {canStartAgentFor(task) && <StartAgentButton task={task} onStart={() => onStartAgent(task.id)} />}
            </li>
          ))}
        </ul>
      )}
    </SectionBox>
  );
}

/** The button that starts a new agent session on `task`, off while one is being started on it. */
function StartAgentButton({ task, onStart }: { task: Task; onStart: () => void }) {
  const isStarting = useIsStartingAgent(task.id);
  return (
    <button
      type="button"
      className={styles.startAgent}
      aria-label={`Start an agent on ${task.title}`}
      title={isStarting ? 'Starting an agent…' : 'Start an agent on this task'}
      disabled={isStarting}
      aria-busy={isStarting || undefined}
      onClick={onStart}
    >
      <AgentIcon />
    </button>
  );
}
