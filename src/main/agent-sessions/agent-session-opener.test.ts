import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AgentSession, AgentSessionRecord } from '../../domain';
import { AgentSessionOpener, OpenMessage } from './agent-session-opener';

const HOME = '/Users/me';
const SESSION_ID = '11111111-2222-3333-4444-555555555555';
const WORK = path.join(HOME, '.claude-work');
const CREATED = { result: { type: 'tab_created', tab: { tab_id: 'w2:t9' }, root_pane: { pane_id: 'w2:p9' } } };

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
  running = false,
  fail = false,
  clock = { elapsed: 0 },
} = {}) {
  const argv: string[][] = [];
  const opened: string[] = [];
  const opener = new AgentSessionOpener({
    runHerdr: async (args) => {
      argv.push([...args]);
      if (fail) throw new Error("Herdr didn't do what mboard asked. Check that Herdr is running.");
      if (args[0] === 'tab' && args[1] === 'create') return CREATED;
      return HERDR[args.join(' ')] ?? { result: { type: 'ok' } };
    },
    parentPid: async () => parentPid,
    isSessionRunning: async () => running,
    openExternal: async (url) => {
      opened.push(url);
    },
    elapsed: () => clock.elapsed,
    home: HOME,
  });
  return { opener, argv, calls: () => argv.map((args) => args.join(' ')), opened };
}

function session(overrides: Partial<AgentSessionRecord> = {}, state: AgentSession['state'] = 'idle') {
  const record: AgentSessionRecord = {
    configDir: WORK,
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
    alive: state !== 'ended',
    ...overrides,
  };
  return { state, record };
}

const ended = (overrides: Partial<AgentSessionRecord> = {}) => session(overrides, 'ended');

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

  it('resumes an ended session in a new Herdr tab, in its folder and config folder, with the command as one argument', async () => {
    const { opener, argv } = createOpener();
    await expect(opener.open(ended())).resolves.toBe('resumedInHerdr');
    expect(argv).toEqual([
      [
        'tab',
        'create',
        '--cwd',
        '/Users/me/proj',
        '--label',
        'Fix build',
        '--focus',
        '--env',
        `CLAUDE_CONFIG_DIR=${WORK}`,
      ],
      ['pane', 'run', 'w2:p9', `claude --resume ${SESSION_ID}`],
    ]);
  });

  it('leaves CLAUDE_CONFIG_DIR unset for ~/.claude, the folder Claude Code uses without it', async () => {
    const { opener, argv } = createOpener();
    await opener.open(ended({ configDir: path.join(HOME, '.claude') }));
    expect(argv[0]).toEqual(['tab', 'create', '--cwd', '/Users/me/proj', '--label', 'Fix build', '--focus']);
  });

  it('never resumes a session twice while the first resume is under way', async () => {
    const clock = { elapsed: 0 };
    const { opener, calls } = createOpener({ clock });
    await opener.open(ended());
    await expect(opener.open(ended())).rejects.toThrow(OpenMessage.alreadyResuming);
    expect(calls().filter((call) => call.startsWith('tab create'))).toHaveLength(1);

    clock.elapsed += 31_000;
    await expect(opener.open(ended())).resolves.toBe('resumedInHerdr');
  });

  it('refuses to resume a session a live process still has open', async () => {
    const { opener, argv } = createOpener({ running: true });
    await expect(opener.open(ended())).rejects.toThrow(OpenMessage.alreadyRunning);
    expect(argv).toEqual([]);
  });

  it('lets a failed resume be tried again at once', async () => {
    const failing = createOpener({ fail: true });
    await expect(failing.opener.open(ended())).rejects.toThrow("Herdr didn't do what mboard asked");
    await expect(failing.opener.open(ended())).rejects.toThrow("Herdr didn't do what mboard asked");
  });

  it('takes the dashes off a name that looks like an option', async () => {
    const { opener, argv } = createOpener();
    await opener.open(ended({ name: '--env=X=Y' }));
    const create = argv[0] ?? [];
    expect(create[create.indexOf('--label') + 1]).toBe('env=X=Y');
  });

  it.each([
    ['a session id that is not a UUID', ended({ sessionId: 'x; rm -rf ~' }), OpenMessage.invalidSession],
    ['no folder', ended({ cwd: null }), OpenMessage.unknownFolder],
    ['a relative folder', ended({ cwd: '-rf' }), OpenMessage.unknownFolder],
    ['an editor session', session({ entrypoint: 'vscode' }), OpenMessage.notOpenable],
  ])('refuses %s without calling Herdr', async (_case, target, message) => {
    const { opener, argv } = createOpener();
    await expect(opener.open(target)).rejects.toThrow(message);
    expect(argv).toEqual([]);
  });
});

describe('a symlinked ~/.claude', () => {
  it('still counts as the folder Claude Code uses without CLAUDE_CONFIG_DIR', async () => {
    const { mkdir, symlink, realpath } = await import('node:fs/promises');
    const { createTemporaryFolder, removeTemporaryFolder } = await import('../test-support/temporary-folder');
    const home = await createTemporaryFolder('mboard-home-');
    try {
      await mkdir(path.join(home, 'dotfiles', 'claude'), { recursive: true });
      await symlink(path.join(home, 'dotfiles', 'claude'), path.join(home, '.claude'));
      const argv: string[][] = [];
      const opener = new AgentSessionOpener({
        runHerdr: async (args) => {
          argv.push([...args]);
          return args[1] === 'create' ? CREATED : null;
        },
        parentPid: async () => null,
        isSessionRunning: async () => false,
        openExternal: async () => undefined,
        elapsed: () => 0,
        home,
      });
      await opener.open(ended({ configDir: await realpath(path.join(home, '.claude')) }));
      expect(argv[0]).not.toContain('--env');
    } finally {
      await removeTemporaryFolder(home);
    }
  });
});
