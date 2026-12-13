import { describe, expect, it } from 'vitest';
import { BACKGROUND_TASK_SILENCE_MS, runningBackgroundTasks, type BackgroundTask } from './agentBackground';

const NOW = 10_000_000;
const task = (overrides: Partial<BackgroundTask>): BackgroundTask => ({
  toolUseId: 'toolu_1',
  taskId: 'b1',
  outputPath: null,
  startedAt: NOW,
  ...overrides,
});

describe('runningBackgroundTasks', () => {
  it('counts a task that started recently, or whose output changed recently', () => {
    const old = NOW - BACKGROUND_TASK_SILENCE_MS - 1;
    const tasks = [
      task({ toolUseId: 'fresh', startedAt: NOW - 1000 }),
      task({ toolUseId: 'busy', startedAt: old, outputPath: '/tmp/busy' }),
      task({ toolUseId: 'silent', startedAt: old, outputPath: '/tmp/silent' }),
      task({ toolUseId: 'unknown', startedAt: old }),
    ];
    const modified = (path: string) => (path === '/tmp/busy' ? NOW - 60_000 : old);
    expect(runningBackgroundTasks(tasks, NOW, modified).map((each) => each.toolUseId)).toEqual(['fresh', 'busy']);
  });
});
