import { describe, expect, it, vi } from 'vitest';
import { emptyAgentSessionActivity, type AgentSession } from '../../domain';
import type { AgentSessionMonitor } from './agent-session-monitor';
import type { AgentSessionOpener } from './agent-session-opener';
import { AgentSessionService, SessionMessage } from './agent-session-service';
import type { AgentSessionStopper } from './agent-session-stopper';

const KEY = '/Users/me/.claude:11111111-2222-3333-4444-555555555555';

function sessionWith(overrides: Partial<AgentSession> = {}): AgentSession {
  return {
    key: KEY,
    state: 'working',
    endedAt: null,
    activity: emptyAgentSessionActivity(),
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

function createService(session: AgentSession | undefined) {
  const monitor = { session: vi.fn(() => session), poll: vi.fn(async () => undefined), unwatch: vi.fn() };
  const stopper = { stop: vi.fn(async () => 'SIGTERM' as const) };
  const opener = { open: vi.fn(async () => 'focusedInHerdr' as const) };
  const service = new AgentSessionService({
    monitor: monitor as unknown as AgentSessionMonitor,
    stopper: stopper as unknown as AgentSessionStopper,
    opener: opener as unknown as AgentSessionOpener,
  });
  return { service, monitor, stopper, opener };
}

describe('AgentSessionService', () => {
  it('stops the session main read, then reads again so the view follows', async () => {
    const session = sessionWith();
    const { service, stopper, monitor } = createService(session);
    await service.stop(KEY, 4242, true);
    expect(stopper.stop).toHaveBeenCalledWith(session.record, true);
    expect(monitor.poll).toHaveBeenCalled();
  });

  it.each([
    ['a session no longer in view', undefined, 4242, SessionMessage.gone],
    ['an ended session', sessionWith({ state: 'ended' }), 4242, SessionMessage.ended],
    ['a session that now runs as another process', sessionWith(), 9999, SessionMessage.restarted],
  ])('refuses to stop %s', async (_case, session, pid, message) => {
    const { service, stopper } = createService(session);
    await expect(service.stop(KEY, pid, false)).rejects.toThrow(message);
    expect(stopper.stop).not.toHaveBeenCalled();
  });

  it('opens the session main read', async () => {
    const session = sessionWith();
    const { service, opener } = createService(session);
    await expect(service.open(KEY)).resolves.toBe('focusedInHerdr');
    expect(opener.open).toHaveBeenCalledWith(session);
    await expect(createService(undefined).service.open(KEY)).rejects.toThrow(SessionMessage.gone);
  });
});
