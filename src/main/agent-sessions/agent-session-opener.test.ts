import { describe, expect, it } from 'vitest';
import type { AgentSessionRecord } from '../../domain';
import { AgentSessionOpener, OpenMessage } from './agent-session-opener';

const SESSION_ID = '11111111-2222-3333-4444-555555555555';

const HERDR: Record<string, unknown> = {
  'workspace list': {
    result: { type: 'workspace_list', workspaces: [{ workspace_id: 'w1' }, { workspace_id: 'w2' }] },
  },
  'pane list --workspace w1': {
    result: { type: 'pane_list', panes: [{ pane_id: 'w1:p1', tab_id: 'w1:t1', workspace_id: 'w1', agent: null }] },
  },
  'pane list --workspace w2': {
    result: { type: 'pane_list', panes: [{ pane_id: 'w2:p3', tab_id: 'w2:t2', workspace_id: 'w2', agent: 'claude' }] },
  },
  'pane process-info --pane w1:p1': {
    result: { type: 'pane_process_info', process_info: { shell_pid: 10, foreground_processes: [{ pid: 11 }] } },
  },
  'pane process-info --pane w2:p3': {
    result: { type: 'pane_process_info', process_info: { shell_pid: 5850, foreground_processes: [{ pid: 6772 }] } },
  },
};

function createOpener({
  parentPid = null as number | null,
  fail = false,
  herdr = HERDR as Record<string, unknown>,
} = {}) {
  const argv: string[][] = [];
  const opened: string[] = [];
  const opener = new AgentSessionOpener({
    runHerdr: async (args) => {
      argv.push([...args]);
      if (fail) throw new Error("Herdr didn't do what mboard asked. Check that Herdr is running.");
      return herdr[args.join(' ')] ?? { result: { type: 'ok' } };
    },
    parentPid: async () => parentPid,
    openExternal: async (url) => {
      opened.push(url);
    },
  });
  return { opener, argv, calls: () => argv.map((args) => args.join(' ')), opened };
}

function session(overrides: Partial<AgentSessionRecord> = {}) {
  const record: AgentSessionRecord = {
    configDir: '/Users/me/.claude-work',
    pid: 6772,
    sessionId: SESSION_ID,
    name: 'Fix build',
    cwd: '/Users/me/proj',
    status: 'idle',
    entrypoint: 'cli',
    procStart: null,
    startedAt: null,
    statusUpdatedAt: null,
    hostSessionId: null,
    spare: false,
    alive: true,
    ...overrides,
  };
  return { record };
}

describe('AgentSessionOpener', () => {
  it('opens a Claude app session through its link', async () => {
    const { opener, opened, argv } = createOpener();
    const desktop = session({
      entrypoint: 'claude-desktop',
      hostSessionId: 'local_c0a9deb8-c369-4578-bcd0-b917e58a477a',
    });
    await expect(opener.open(desktop)).resolves.toBe('openedInClaude');
    expect(opened).toEqual(['claude://claude.ai/epitaxy/local_c0a9deb8-c369-4578-bcd0-b917e58a477a']);
    expect(argv).toEqual([]);
  });

  it('refuses a Claude app session without an id the app gave it', async () => {
    const { opener, opened } = createOpener();
    await expect(
      opener.open(session({ entrypoint: 'claude-desktop', hostSessionId: 'javascript:alert(1)' })),
    ).rejects.toThrow(OpenMessage.noClaudeAppLink);
    expect(opened).toEqual([]);
  });

  it("brings forward the Herdr pane whose foreground process is the session's", async () => {
    const { opener, calls } = createOpener();
    await expect(opener.open(session())).resolves.toBe('focusedInHerdr');
    expect(calls().slice(-3)).toEqual(['workspace focus w2', 'tab focus w2:t2', 'agent focus w2:p3']);
  });

  it('brings forward the pane Herdr lists the session in, without looking through every pane', async () => {
    const agentList = {
      result: {
        agents: [
          { agent_session: { value: 'other' }, pane_id: 'w3:p1', tab_id: 'w3:t1', workspace_id: 'w3' },
          { agent_session: { value: SESSION_ID }, pane_id: 'w4:p2', tab_id: 'w4:t1', workspace_id: 'w4' },
        ],
      },
    };
    const { opener, calls } = createOpener({ herdr: { ...HERDR, 'agent list': agentList } });
    await expect(opener.open(session())).resolves.toBe('focusedInHerdr');
    expect(calls()).toEqual(['agent list', 'workspace focus w4', 'tab focus w4:t1', 'agent focus w4:p2']);
  });

  it("finds the pane by its shell when the session isn't listed in the foreground", async () => {
    const { opener, calls } = createOpener({ parentPid: 10 });
    await opener.open(session({ pid: 999 }));
    expect(calls().slice(-3)).toEqual(['workspace focus w1', 'tab focus w1:t1', 'agent focus w1:p1']);
  });

  it("says when a running session isn't in Herdr, without focusing anything", async () => {
    const { opener, calls } = createOpener();
    await expect(opener.open(session({ pid: 4242 }))).rejects.toThrow(OpenMessage.notInHerdr(4242));
    expect(calls().some((call) => call.includes('focus'))).toBe(false);
  });

  it('refuses an editor session without calling Herdr', async () => {
    const { opener, argv } = createOpener();
    await expect(opener.open(session({ entrypoint: 'vscode' }))).rejects.toThrow(OpenMessage.notOpenable);
    expect(argv).toEqual([]);
  });

  it("says when Herdr doesn't answer", async () => {
    await expect(createOpener({ fail: true }).opener.open(session())).rejects.toThrow(
      "Herdr didn't do what mboard asked",
    );
  });
});
