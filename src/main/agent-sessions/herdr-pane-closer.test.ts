import { describe, expect, it } from 'vitest';
import type { HerdrAgentStatus } from '../../domain';
import { HerdrCommandError } from './herdr';
import { HerdrPaneCloser, type HerdrPanes } from './herdr-pane-closer';

const SESSION = '11111111-2222-3333-4444-555555555555';
const OTHER = '99999999-2222-3333-4444-555555555555';

interface Pane {
  paneId: string;
  sessionId: string | null;
  status: HerdrAgentStatus;
  processes: { pid: number; name: string }[];
}

function fakeHerdr(panes: Pane[]) {
  const closed: string[] = [];
  const herdr: HerdrPanes = {
    list: async () => panes.map(({ paneId, sessionId, status }) => ({ paneId, sessionId, status })),
    foregroundProcesses: async (paneId) => panes.find((pane) => pane.paneId === paneId)?.processes ?? null,
    closePane: async (paneId) => {
      closed.push(paneId);
    },
  };
  return { herdr, closed };
}

const claude = (pid: number) => ({ pid, name: 'claude' });
const shell = { pid: 10, name: '-zsh' };

function closer(herdr: HerdrPanes, alive: (pid: number) => boolean) {
  return new HerdrPaneCloser({ herdr, exists: alive, exitWaitMs: 30, exitStepMs: 5 });
}

describe('HerdrPaneCloser', () => {
  it('finds the pane whose foreground holds the stopped process, among those running the session', async () => {
    const { herdr } = fakeHerdr([
      { paneId: 'w1:p1', sessionId: SESSION, status: 'blocked', processes: [claude(100)] },
      { paneId: 'w2:p1', sessionId: SESSION, status: 'working', processes: [claude(200)] },
    ]);
    expect(await closer(herdr, () => true).paneOf(SESSION, 200)).toBe('w2:p1');
    expect(await closer(herdr, () => true).paneOf(SESSION, 300)).toBeNull();
    expect(await closer(herdr, () => true).paneOf(OTHER, 100)).toBeNull();
  });

  it('finds no pane when Herdr can’t say', async () => {
    const { herdr } = fakeHerdr([]);
    const failing: HerdrPanes = { ...herdr, list: async () => Promise.reject(new Error('herdr not answering')) };
    expect(await closer(failing, () => true).paneOf(SESSION, 100)).toBeNull();
  });

  it('closes the pane once the stopped process has ended, its shell and all', async () => {
    const pane = { paneId: 'w1:p1', sessionId: SESSION, status: 'idle' as const, processes: [shell, claude(100)] };
    const { herdr, closed } = fakeHerdr([pane]);
    let looks = 0;
    const endsOnThirdLook = () => {
      looks++;
      if (looks >= 3) pane.processes = [shell];
      return looks < 3;
    };

    expect(await closer(herdr, endsOnThirdLook).closeOnceEnded({ paneId: 'w1:p1', pid: 100 })).toBe(true);
    expect(closed).toEqual(['w1:p1']);
  });

  it('leaves the pane open while the process hasn’t ended', async () => {
    const { herdr, closed } = fakeHerdr([
      { paneId: 'w1:p1', sessionId: SESSION, status: 'idle', processes: [claude(100)] },
    ]);
    expect(await closer(herdr, () => true).closeOnceEnded({ paneId: 'w1:p1', pid: 100 })).toBe(false);
    expect(closed).toEqual([]);
  });

  it('leaves the pane open once another Claude Code runs in it, as a session resumed there', async () => {
    const { herdr, closed } = fakeHerdr([
      { paneId: 'w1:p1', sessionId: SESSION, status: 'working', processes: [shell, claude(101)] },
    ]);
    expect(await closer(herdr, () => false).closeOnceEnded({ paneId: 'w1:p1', pid: 100 })).toBe(false);
    expect(closed).toEqual([]);
  });

  it('counts a pane already gone, or gone as it closes, as closed', async () => {
    const { herdr, closed } = fakeHerdr([]);
    expect(await closer(herdr, () => false).closeOnceEnded({ paneId: 'w1:p1', pid: 100 })).toBe(true);
    const vanishing: HerdrPanes = {
      ...herdr,
      foregroundProcesses: async () => [shell],
      closePane: async () => Promise.reject(new HerdrCommandError('pane_not_found')),
    };
    expect(await closer(vanishing, () => false).closeOnceEnded({ paneId: 'w1:p1', pid: 100 })).toBe(true);
    expect(closed).toEqual([]);
  });

  it('closes a pane once, however many stops ask, and says so when Herdr can’t close it', async () => {
    const { herdr, closed } = fakeHerdr([{ paneId: 'w1:p1', sessionId: SESSION, status: 'idle', processes: [shell] }]);
    const panes = closer(herdr, () => false);
    const first = panes.closeOnceEnded({ paneId: 'w1:p1', pid: 100 });
    const second = panes.closeOnceEnded({ paneId: 'w1:p1', pid: 100 });
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(closed).toEqual(['w1:p1']);

    const refusing: HerdrPanes = { ...herdr, closePane: async () => Promise.reject(new Error('socket closed')) };
    expect(await closer(refusing, () => false).closeOnceEnded({ paneId: 'w1:p1', pid: 100 })).toBe(false);
  });
});
