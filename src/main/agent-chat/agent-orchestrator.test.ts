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
    mboard: { folder: '/Users/me/Projects/mboard', workspaceId: 'workspace-personal', firstMessage: null },
    BSA: { folder: '/Users/me/Projects/bsa', workspaceId: 'workspace-april9', firstMessage: null },
  },
};

function claudeSaying(structured: unknown) {
  return vi.fn(async () =>
    JSON.stringify({ type: 'result', is_error: false, result: '', structured_output: structured }),
  );
}

function createOrchestrator(
  runClaude = claudeSaying({ agents: [], note: '' }),
  board = ['mboard', '3D_models', 'BSA'],
) {
  let lastConfig = PERSONAL;
  const choices = vi.fn(async () => ({ ...structuredClone(CHOICES), configDir: lastConfig }));
  const start = vi.fn(async (request: AgentStartRequest) => {
    if (request.project === 'BSA' && request.message === 'Fail') throw new Error('Herdr is not running.');
    const projectsWorkspace = CHOICES.workspaces.find(
      (each) => each.id === CHOICES.projects[request.project ?? '']?.workspaceId,
    );
    lastConfig = projectsWorkspace?.configDir ?? request.configDir;
    return { kind: 'started' as const, key: `${lastConfig}:${request.project ?? ''}` };
  });
  const orchestrator = new AgentOrchestrator({
    runClaude,
    boardProjects: () => board,
    starter: { choices, start },
    home: HOME,
  });
  return { orchestrator, runClaude, start };
}

const placed = (project: string, folder: string | null, configDir: string, message = 'Go') => ({
  project,
  message,
  folder,
  configDir,
});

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
    const plan = await orchestrator.plan('  -spawn agents in CBP, mboard and 3d models\u0007 to update their READMEs ');

    const [args, configDir] = runClaude.mock.calls[0] as unknown as [string[], string | null];
    expect(configDir).toBe(PERSONAL);
    expect(args).toEqual(
      expect.arrayContaining(['--print', '--tools', '', '--strict-mcp-config', '--no-session-persistence']),
    );
    expect(args.slice(-2)).toEqual(['--', '-spawn agents in CBP, mboard and 3d models to update their READMEs']);
    expect(args[args.indexOf('--system-prompt') + 1]).toContain('- 3D_models');
    expect(
      JSON.parse(args[args.indexOf('--json-schema') + 1] ?? '{}').properties.agents.items.properties.project.enum,
    ).toEqual(['mboard', '3D_models', 'BSA']);
    expect(plan).toEqual({
      note: 'Planned two; CBP is not on the board.',
      unknown: ['CBP'],
      leftOut: 0,
      agents: [
        {
          project: 'mboard',
          message: 'Update the README.',
          folder: '/Users/me/Projects/mboard',
          workspace: 'Personal',
          configDir: PERSONAL,
          config: '~/.claude-personal',
        },
        {
          project: '3D_models',
          message: 'Update the README.',
          folder: null,
          workspace: null,
          configDir: PERSONAL,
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

  it('starts each agent as the plan showed it, under the config shown even after another agent changed the last one', async () => {
    const { orchestrator, start } = createOrchestrator();
    const homes = structuredClone(CHOICES);
    homes.projects['3D_models'] = { folder: '/Users/me/Projects/3d', workspaceId: null, firstMessage: null };
    CHOICES.projects['3D_models'] = { folder: '/Users/me/Projects/3d', workspaceId: null, firstMessage: null };
    const results = await orchestrator.start([
      placed('BSA', '/Users/me/Projects/bsa', APRIL9),
      placed('3D_models', '/Users/me/Projects/3d', PERSONAL),
    ]);
    delete CHOICES.projects['3D_models'];
    expect(results.map((result) => result.outcome)).toEqual(['started', 'started']);
    expect(start).toHaveBeenLastCalledWith({
      folder: '/Users/me/Projects/3d',
      configDir: PERSONAL,
      message: 'Go',
      taskTitle: null,
      project: '3D_models',
    });
  });

  it('starts none whose folder, config or board place changed since planning, or without a folder, and reports failures', async () => {
    const { orchestrator, start } = createOrchestrator(undefined, ['mboard', 'BSA']);
    const results = await orchestrator.start([
      placed('3D_models', null, PERSONAL),
      placed('mboard', '/Users/me/Projects/old-mboard', PERSONAL),
      placed('BSA', '/Users/me/Projects/bsa', PERSONAL),
      placed('BSA', '/Users/me/Projects/bsa', APRIL9, 'Fail'),
      placed('mboard', '/Users/me/Projects/mboard', PERSONAL),
    ]);
    expect(results).toEqual([
      { project: '3D_models', outcome: 'noFolder', key: null, reason: null },
      { project: 'mboard', outcome: 'changed', key: null, reason: null },
      { project: 'BSA', outcome: 'changed', key: null, reason: null },
      { project: 'BSA', outcome: 'failed', key: null, reason: 'Herdr is not running.' },
      { project: 'mboard', outcome: 'started', key: `${PERSONAL}:mboard`, reason: null },
    ]);
    expect(start).toHaveBeenCalledTimes(2);
  });
});
