import type { LocalDate, Task, TaskId } from '../../domain';
import { AgeChip } from '../ui/AgeChip';
import { AgentIcon } from '../ui/AgentIcon';
import { ProjectLabel } from '../ui/ProjectLabel';
import styles from './InProgressTasks.module.css';

interface InProgressTasksProps {
  tasks: readonly Task[];
  today: LocalDate;
  onOpen: (id: TaskId) => void;
  onStartAgent: (id: TaskId) => void;
}

/**
 * The active profile's In progress tasks in the Agents view, above the agents (ADR 0030), so the person sees what the
 * agents are there for. Each opens in the task drawer, and its terminal prompt starts an agent on it.
 */
export function InProgressTasks({ tasks, today, onOpen, onStartAgent }: InProgressTasksProps) {
  return (
    <section className={styles.strip} aria-labelledby="in-progress-tasks-heading">
      <h2 id="in-progress-tasks-heading" className={styles.heading}>
        In progress <span className={styles.count}>{tasks.length}</span>
      </h2>
      {tasks.length === 0 ? (
        <p className={styles.empty}>Nothing is in progress.</p>
      ) : (
        <ul className={styles.list}>
          {tasks.map((task) => (
            <li key={task.id} className={styles.item}>
              <button type="button" className={styles.task} onClick={() => onOpen(task.id)}>
                <span className={styles.title}>{task.title}</span>
                <span className={styles.meta}>
                  {task.project !== null && <ProjectLabel project={task.project} />}
                  <AgeChip task={task} today={today} />
                </span>
              </button>
              <button
                type="button"
                className={styles.startAgent}
                aria-label={`Start an agent on ${task.title}`}
                title="Start an agent on this task"
                onClick={() => onStartAgent(task.id)}
              >
                <AgentIcon />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
