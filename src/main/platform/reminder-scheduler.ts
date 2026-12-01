import {
  bannerItems,
  formatLocalDateTime,
  localDateOf,
  planReminders,
  pruneFiredKeys,
  withFiredKeys,
  type ReminderNotification,
} from '../../domain';
import type { ReminderBannerItem } from '../../shared/contract';
import type { BoardService, Clock, Notifier } from '../ports';
import type { FiredKeysStore } from './adapters';

/** What happened when a reminder was sent: the notifier's result, and the banner entries to use if it failed. */
export interface ReminderDelivery {
  result: 'shown' | 'failed';
  bannerItems: ReminderBannerItem[];
}

export interface ReminderSchedulerOptions {
  board: Pick<BoardService, 'snapshot' | 'openBoardPath'>;
  clock: Clock;
  notifier: Notifier;
  firedKeys: FiredKeysStore;
  onDelivery(delivery: ReminderDelivery): void;
}

/** Runs reminder checks. Calls never overlap: a check that arrives during another waits its turn. */
export interface ReminderScheduler {
  tick(): Promise<void>;
}

/** The fired keys of the board folder they belong to. */
interface BoardFiredKeys {
  boardPath: string;
  keys: Set<string>;
}

/**
 * Creates the reminder scheduler (spec section 2). Each tick plans at most one notification from the open board's
 * snapshot and that board's fired keys, delivers it, then records its keys as fired whether it was shown or
 * failed. With no board open, a tick does nothing.
 *
 * Fired keys are kept for each board folder on its own, so a switch of profile never forgets the other board's
 * keys (ADR 0019). They are pruned only while the board holds tasks, so a tick before the board has loaded can't
 * forget keys that are still needed.
 */
export function createReminderScheduler(options: ReminderSchedulerOptions): ReminderScheduler {
  const { board, clock, notifier, firedKeys, onDelivery } = options;
  let loaded: BoardFiredKeys | null = null;
  let queue: Promise<void> = Promise.resolve();

  async function firedFor(boardPath: string): Promise<Set<string>> {
    if (loaded?.boardPath !== boardPath) loaded = { boardPath, keys: await firedKeys.load(boardPath) };
    return loaded.keys;
  }

  async function runTick(): Promise<void> {
    const boardPath = board.openBoardPath();
    if (boardPath === null) return;
    const fired = await firedFor(boardPath);
    if (board.openBoardPath() !== boardPath) return;
    const { tasks } = board.snapshot();
    const now = formatLocalDateTime(clock.now());
    const current = tasks.length > 0 ? pruneFiredKeys(fired, tasks) : fired;
    const plan = planReminders(tasks, now, current);
    if (plan.notification === null) {
      await remember(boardPath, fired, current);
      return;
    }
    const result = await deliver(plan.notification);
    onDelivery({ result, bannerItems: result === 'failed' ? bannerItems(plan.eligible, localDateOf(now)) : [] });
    await remember(boardPath, fired, withFiredKeys(current, plan.keys));
  }

  async function deliver(notification: ReminderNotification): Promise<'shown' | 'failed'> {
    try {
      return await notifier.notify(notification);
    } catch {
      return 'failed';
    }
  }

  async function remember(boardPath: string, previous: ReadonlySet<string>, next: Set<string>): Promise<void> {
    loaded = { boardPath, keys: next };
    if (!sameKeys(previous, next)) await firedKeys.save(boardPath, next);
  }

  return {
    tick() {
      const run = queue.then(runTick);
      queue = run.catch(() => undefined);
      return run;
    },
  };
}

function sameKeys(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size === b.size && [...a].every((key) => b.has(key));
}
