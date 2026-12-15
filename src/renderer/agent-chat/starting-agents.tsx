import { createContext, useContext, type ReactNode } from 'react';
import type { TaskId } from '../../domain';

const StartingAgentsContext = createContext<ReadonlySet<TaskId>>(new Set());

/** Shares the tasks an agent is being started on (ADR 0057), so each of their Start agent buttons waits meanwhile. */
export function StartingAgentsProvider({ value, children }: { value: ReadonlySet<TaskId>; children: ReactNode }) {
  return <StartingAgentsContext.Provider value={value}>{children}</StartingAgentsContext.Provider>;
}

/** Whether an agent is being started on the task with `taskId`. */
export function useIsStartingAgent(taskId: TaskId): boolean {
  return useContext(StartingAgentsContext).has(taskId);
}
