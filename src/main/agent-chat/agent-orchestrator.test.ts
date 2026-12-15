import { describe, expect, it, vi } from 'vitest';
import type { AgentStartChoices, AgentStartRequest } from '../../domain';
import { AgentOrchestrator, OrchestratorMessage } from './agent-orchestrator';

const HOME = '/Users/me';
const PERSONAL = '/Users/me/.claude-personal';
const APRIL9 = '/Users/me/.claude-april9';

const CHOICES: AgentStartChoices = {
  configDirs: [
    { path: PERSONAL, label: '~/.claude-personal' },
    { path: APRIL9, label: '~/.claude-april9' },
  ],
  folder: null,
  configDir: PERSONAL,
  workspaces: [
    { id: 'workspace-personal', name: 'Personal', configDir: PERSONAL },
    { id: 'workspace-april9', name: 'April9', configDir: APRIL9 },
  ],
  projects: {
    mboard: { folder: '/Users/me/Projects/mboard', workspaceId: 'workspace-personal' },
    BSA: { folder: '/Users/me/Projects/bsa', workspaceId: 'workspace-april9' },
  },
};

function claudeSaying(structured: unknown) {
  return vi.fn(async () =>
    JSON.stringify({ type: 'result', is_error: false, result: '', structured_output: structured }),
  );
}

function createOrchestrator(runClaude = claudeSaying({ agents: [], note: '' })) {
  const start = vi.fn(async (request: AgentStartRequest) => {
    if (request.project === 'BSA') throw new Error('Herdr is not running.');
    return { kind: 'started' as const, key: `${PERSONAL}:${request.project ?? ''}` };
  });
  const orchestrator = new AgentOrchestrator({
    runClaude,
    boardProjects: () => ['mboard', '3D_models', 'BSA'],
    starter: { choices: async () => structuredClone(CHOICES), start },
    home: HOME,
  });
  return { orchestrator, runClaude, start };
}

describe('AgentOrchestrator', () => {
  it('asks Claude with no tools, settings or MCP, under the last config, and shows where each agent would start', async () => {
    const runClaude = claudeSaying({
      agents: [
        { project: 'MBOARD', message: 'Update the README.' },
        { project: '3d_models', message: 'Update the README.' },
        { project: 'CBP', message: 'Update the README.' },
      ],
      note: 'Planned two; CBP is not on the board.',
    });
    const { orchestrator } = createOrchestrator(runClaude);
    const plan = await orchestrator.plan('  spawn agents in CBP, mboard and 3d models to update their READMEs ');

    const [args, configDir] = runClaude.mock.calls[0] as unknown as [string[], string | null];
    expect(configDir).toBe(PERSONAL);
    expect(args).toEqual(
      expect.arrayContaining(['--print', '--tools', '', '--strict-mcp-config', '--no-session-persistence']),
    );
    expect(args.at(-1)).toBe('spawn agents in CBP, mboard and 3d models to update their READMEs');
    expect(args[args.indexOf('--system-prompt') + 1]).toContain('- 3D_models');
    expect(plan).toEqual({
      note: 'Planned two; CBP is not on the board.',
      unknown: ['CBP'],
      agents: [
        {
          project: 'mboard',
          message: 'Update the README.',
          folder: '/Users/me/Projects/mboard',
          workspace: 'Personal',
          config: '~/.claude-personal',
        },
        {
          project: '3D_models',
          message: 'Update the README.',
          folder: null,
          workspace: null,
          config: '~/.claude-personal',
        },
      ],
    });
  });

  it('refuses an empty request, and says why when Claude Code reports an error', async () => {
    const failing = vi.fn(async () => JSON.stringify({ is_error: true, result: 'Not logged in · Please run /login' }));
    const { orchestrator } = createOrchestrator(failing);
    await expect(orchestrator.plan('   ')).rejects.toThrow(OrchestratorMessage.empty);
    await expect(orchestrator.plan('Update mboard')).rejects.toThrow('Not logged in');
  });

  it('starts each planned agent in its kept folder, reporting one without a folder or one that fails, starting the rest', async () => {
    const { orchestrator, start } = createOrchestrator();
    const results = await orchestrator.start([
      { project: '3D_models', message: 'Go' },
      { project: 'BSA', message: 'Go' },
      { project: 'mboard', message: 'Go' },
    ]);
    expect(results).toEqual([
      { project: '3D_models', outcome: 'noFolder', key: null, reason: null },
      { project: 'BSA', outcome: 'failed', key: null, reason: 'Herdr is not running.' },
      { project: 'mboard', outcome: 'started', key: `${PERSONAL}:mboard`, reason: null },
    ]);
    expect(start).toHaveBeenLastCalledWith({
      folder: '/Users/me/Projects/mboard',
      configDir: PERSONAL,
      message: 'Go',
      taskTitle: null,
      project: 'mboard',
    });
  });
});
