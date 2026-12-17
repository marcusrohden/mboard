import { describe, expect, it, vi } from 'vitest';
import { emptyAgentSessionActivity, type AgentSession } from '../../domain';
import type { AgentSessionMonitor } from './agent-session-monitor';
import { AgentSessionService, SessionMessage } from './agent-session-service';
import type { AgentSessionStopper } from './agent-session-stopper';

const KEY = '/Users/me/.claude:11111111-2222-3333-4444-555555555555';

function sessionWith(overrides: Partial<AgentSession> = {}): AgentSession {
  return {
    key: KEY,
    label: 'proj',
    state: 'working',
    activity: emptyAgentSessionActivity(),
    projectFolder: null,
    systemPromptHint: null,
    herdrStatus: null,
    subagents: [],
    record: {
      configDir: '/Users/me/.claude',
      pid: 4242,
      sessionId: '11111111-2222-3333-4444-555555555555',
      name: 'Fix build',
      cwd: '/Users/me/proj',
      status: 'busy',
      entrypoint: 'cli',
      procStart: 'Sat Dec 12 08:00:00 2026',
      startedAt: 1,
      statusUpdatedAt: 1,
      hostSessionId: null,
      spare: false,
      alive: true,
    },
    ...overrides,
  };
}

function createService(session: AgentSession | undefined, paneId: string | null = null) {
  const monitor = { session: vi.fn(() => session), poll: vi.fn(async () => undefined), unwatch: vi.fn() };
  const stopper = { stop: vi.fn(async () => 'SIGTERM' as const) };
  const panes = { paneOf: vi.fn(async () => paneId), closeOnceEnded: vi.fn(async () => true) };
  const service = new AgentSessionService({
    monitor: monitor as unknown as AgentSessionMonitor,
    stopper: stopper as unknown as AgentSessionStopper,
    panes,
  });
  return { service, monitor, stopper, panes };
}

describe('AgentSessionService', () => {
  it('stops the session main read, then reads again so the view follows', async () => {
    const session = sessionWith();
    const { service, stopper, monitor } = createService(session);
    await service.stop(KEY, 4242, true);
    expect(stopper.stop).toHaveBeenCalledWith(session.record, true);
    expect(monitor.poll).toHaveBeenCalled();
  });

  it('closes the Herdr pane the stopped session ran in, found before the stop', async () => {
    const session = sessionWith();
    const { service, panes, stopper } = createService(session, 'w1:p1');
    await service.stop(KEY, 4242, false);
    expect(panes.paneOf).toHaveBeenCalledWith(session.record.sessionId, 4242);
    expect(panes.paneOf.mock.invocationCallOrder[0]).toBeLessThan(stopper.stop.mock.invocationCallOrder[0] ?? 0);
    expect(panes.closeOnceEnded).toHaveBeenCalledWith({ paneId: 'w1:p1', pid: 4242 });
  });

  it('closes no pane for a session Herdr doesn’t run, nor when the stop fails', async () => {
    const outside = createService(sessionWith(), null);
    await outside.service.stop(KEY, 4242, false);
    expect(outside.panes.closeOnceEnded).not.toHaveBeenCalled();

    const refused = createService(sessionWith(), 'w1:p1');
    refused.stopper.stop.mockRejectedValueOnce(new Error('mboard isn’t allowed to stop process 4242.'));
    await expect(refused.service.stop(KEY, 4242, false)).rejects.toThrow('allowed');
    expect(refused.panes.closeOnceEnded).not.toHaveBeenCalled();
  });

  it.each([
    ['a session that ended and left the view', undefined, 4242, SessionMessage.ended],
    ['a session that now runs as another process', sessionWith(), 9999, SessionMessage.restarted],
  ])('refuses to stop %s', async (_case, session, pid, message) => {
    const { service, stopper } = createService(session);
    await expect(service.stop(KEY, pid, false)).rejects.toThrow(message);
    expect(stopper.stop).not.toHaveBeenCalled();
  });
});
