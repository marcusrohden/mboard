import { useCallback, useRef, useState } from 'react';
import { directAgentStart, type Task, type TaskId } from '../../domain';
import { getMboardApi } from '../mboard-api';
import { useToasts } from '../notices/ToastProvider';
import { NEW_AGENT_NOTICES } from './NewAgentDialog';

interface StartAgentOnTaskOptions {
  /** The board's projects, which the task's project is matched against. */
  projects: readonly string[];
  /** Opens New agent on the task, when its project's folder or the profile's Claude config isn't known yet. */
  onNeedsDialog: (taskId: TaskId) => void;
  /**
   * Called once the agent has its first message, with the task's id, as the task may have changed meanwhile: with its
   * session's key, or `null` when there's no chat to open yet.
   */
  onStarted: (taskId: TaskId, key: string | null, notice: string | null) => void;
}

/**
 * Starts a new agent session on a task straight away (ADR 0057): in its project's folder, under the profile's Claude
 * config (ADR 0061), with the task as its first message, or opens New agent when that place isn't known yet. A task
 * whose agent is starting can't be started again until that start ends; what goes wrong is told as a toast.
 */
export function useStartAgentOnTask({ projects, onNeedsDialog, onStarted }: StartAgentOnTaskOptions): {
  startingTaskIds: ReadonlySet<TaskId>;
  start: (task: Task) => Promise<void>;
} {
  const notify = useToasts();
  const [startingTaskIds, setStartingTaskIds] = useState<ReadonlySet<TaskId>>(new Set());
  const starting = useRef(new Set<TaskId>());

  const mark = useCallback((taskId: TaskId, isStarting: boolean) => {
    if (isStarting) starting.current.add(taskId);
    else starting.current.delete(taskId);
    setStartingTaskIds(new Set(starting.current));
  }, []);

  const start = useCallback(
    async (task: Task): Promise<void> => {
      if (starting.current.has(task.id)) return;
      mark(task.id, true);
      try {
        const api = getMboardApi();
        const request = directAgentStart(task, projects, await api.getAgentStartChoices());
        if (request === null) {
          onNeedsDialog(task.id);
          return;
        }
        const result = await api.startAgent(request);
        onStarted(
          task.id,
          result.kind === 'started' ? result.key : null,
          result.kind === 'started' ? null : NEW_AGENT_NOTICES[result.kind],
        );
      } catch (error) {
        notify(error instanceof Error ? error.message : String(error));
      } finally {
        mark(task.id, false);
      }
    },
    [projects, onNeedsDialog, onStarted, notify, mark],
  );

  return { startingTaskIds, start };
}
