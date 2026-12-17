import { describe, expect, it } from 'vitest';
import type { HerdrAgentStatus } from '../../domain';
import { HerdrPaneCloser, type HerdrPanes } from './herdr-pane-closer';

const SESSION = '11111111-2222-3333-4444-555555555555';
const OTHER = '99999999-2222-3333-4444-555555555555';

function fakeHerdr(panes: { paneId: string; sessionId: string | null; status: HerdrAgentStatus }[]) {
  const closed: string[] = [];
  const herdr: HerdrPanes = {
    list: async () => panes,
    get: async (paneId) => panes.find((pane) => pane.paneId === paneId) ?? null,
    closePane: async (paneId) => {
      closed.push(paneId);
    },
  };
  return { herdr, closed, panes };
}

function closer(herdr: HerdrPanes, alive: () => boolean) {
  return new HerdrPaneCloser({ herdr, exists: alive, exitWaitMs: 20, exitStepMs: 5 });
}

describe('HerdrPaneCloser', () => {
  it('finds the pane Herdr runs the session in, and none for a session it doesn’t run', async () => {
    const { herdr } = fakeHerdr([{ paneId: 'w1:p1', sessionId: SESSION, status: 'idle' }]);
    expect(await closer(herdr, () => true).paneOf(SESSION)).toBe('w1:p1');
    expect(await closer(herdr, () => true).paneOf(OTHER)).toBeNull();
    const failing: HerdrPanes = { ...herdr, list: async () => Promise.reject(new Error('herdr not answering')) };
    expect(await closer(failing, () => true).paneOf(SESSION)).toBeNull();
  });

  it('closes the pane once the stopped session’s process has ended', async () => {
    const { herdr, closed, panes } = fakeHerdr([{ paneId: 'w1:p1', sessionId: SESSION, status: 'idle' }]);
    let checks = 0;
    const endsOnThirdLook = () => {
      checks++;
      if (checks >= 3) panes.length = 0;
      return checks < 3;
    };

    expect(await closer(herdr, endsOnThirdLook).closeOnceEnded({ paneId: 'w1:p1', sessionId: SESSION, pid: 42 })).toBe(
      true,
    );
    expect(closed).toEqual(['w1:p1']);
  });

  it('leaves the pane open while the process hasn’t ended, or once it runs another session', async () => {
    const { herdr, closed } = fakeHerdr([{ paneId: 'w1:p1', sessionId: OTHER, status: 'working' }]);
    const target = { paneId: 'w1:p1', sessionId: SESSION, pid: 42 };

    expect(await closer(herdr, () => true).closeOnceEnded(target)).toBe(false);
    expect(await closer(herdr, () => false).closeOnceEnded(target)).toBe(false);
    expect(closed).toEqual([]);
  });

  it('says it didn’t close the pane when Herdr refuses, rather than fail the stop', async () => {
    const { herdr } = fakeHerdr([]);
    const refusing: HerdrPanes = { ...herdr, closePane: async () => Promise.reject(new Error('pane_not_found')) };
    expect(await closer(refusing, () => false).closeOnceEnded({ paneId: 'w1:p1', sessionId: SESSION, pid: 42 })).toBe(
      false,
    );
  });
});
