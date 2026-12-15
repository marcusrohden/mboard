import { act, screen, waitFor, within } from '@testing-library/react';
import { viewPreferences } from '../view-preferences/view-preferences';
import { describe, expect, it } from 'vitest';
import { emptyAgentSessionActivity } from '../../domain';
import type { AgentSession, AgentSessionsSnapshot } from '../../shared/contract';
import { buildTask } from '../testing/builders';
import type { AgentStartChoices } from '../../shared/contract';
import { answerMoveComment } from '../testing/move-comment';
import { useDomEnvironment } from '../testing/dom-environment';
import { renderBoard } from '../testing/render-board';
import { AGENTS_LAYOUT_STORAGE_KEY } from './use-agents-layout';
import { TASKS_COLUMN_STORAGE_KEY } from './use-tasks-column';

useDomEnvironment();

const NOW = Date.parse('2026-12-12T09:00:00.000Z');
const PROJECTS = '/Users/me/Projects';

function session(name: string, overrides: Partial<AgentSession> = {}): AgentSession {
  return {
    key: `/Users/me/.claude:${name}`,
    label: name,
    state: 'idle',
    activity: { ...emptyAgentSessionActivity(), lastTool: 'Bash', lastEventAt: NOW - 1000 },
    projectFolder: null,
    systemPromptHint: null,
    subagents: [],
    record: {
      configDir: '/Users/me/.claude',
      pid: name.length + 1000,
      sessionId: '11111111-2222-3333-4444-555555555555',
      name,
      cwd: `/Users/me/Projects/${name}`,
      status: 'idle',
      entrypoint: 'cli',
      procStart: null,
      startedAt: NOW - 60_000,
      statusUpdatedAt: NOW,
      hostSessionId: null,
      spare: false,
      alive: true,
    },
    ...overrides,
  };
}

const snapshot = (...sessions: AgentSession[]): AgentSessionsSnapshot => ({ now: NOW, containers: [], sessions });

const TASKS = () => [
  buildTask({ title: 'Fix login', project: 'Acme', description: 'Users get logged out.', status: 'To do' }),
  buildTask({ title: 'Ship the API', status: 'In progress' }),
  buildTask({ title: 'All done', status: 'Done' }),
];

async function renderWithStartFolder(
  options: Parameters<typeof renderBoard>[0] = {},
  projects: AgentStartChoices['projects'] = {},
  defaultWorkspaceId: string | null = null,
) {
  const rendered = await renderBoard({ tasks: TASKS(), agentSessions: snapshot(), ...options });
  rendered.fake.api.getAgentStartChoices.mockResolvedValue({
    configDirs: [
      { path: '/Users/me/.claude', label: '~/.claude' },
      { path: '/Users/me/.claude-work', label: '~/.claude-work' },
    ],
    folder: PROJECTS,
    configDir: '/Users/me/.claude',
    workspaces: [{ id: 'workspace-work', name: 'Work', configDir: '/Users/me/.claude-work' }],
    projects,
    defaultWorkspaceId,
  });
  return rendered;
}

function taskCard(title: string): HTMLElement {
  return screen.getByRole('article', { name: title });
}

describe('starting an agent on a task', () => {
  it('offers it on every task still being worked on, not on a complete one', async () => {
    await renderWithStartFolder();
    expect(within(taskCard('Fix login')).getByRole('button', { name: 'Start agent' })).toBeTruthy();
    expect(within(taskCard('Ship the API')).getByRole('button', { name: 'Start agent' })).toBeTruthy();
    expect(within(taskCard('All done')).queryByRole('button', { name: 'Start agent' })).toBeNull();
  });

  it('opens New agent on the task’s project, and with none chosen uses the default folder, the last config and the task, then moves the task to In progress', async () => {
    const { fake, user } = await renderWithStartFolder();
    await user.click(within(taskCard('Fix login')).getByRole('button', { name: 'Start agent' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'New agent' }));
    const message = dialog.getByRole('textbox', { name: 'First message' }) as HTMLTextAreaElement;
    expect((dialog.getByRole('combobox', { name: 'Project' }) as HTMLSelectElement).value).toBe('Acme');
    await user.selectOptions(dialog.getByRole('combobox', { name: 'Project' }), '');
    await waitFor(() => expect(message.value.startsWith('Work on this task from my board.')).toBe(true));
    expect(message.value).toContain('Task: Fix login');
    expect(message.value).toContain('Users get logged out.');
    expect(dialog.getByText(PROJECTS)).toBeTruthy();
    await user.selectOptions(dialog.getByRole('combobox', { name: 'Claude config' }), '/Users/me/.claude-work');

    await user.click(dialog.getByRole('button', { name: /^Start/ }));

    expect(fake.api.startAgent).toHaveBeenCalledWith({
      folder: PROJECTS,
      configDir: '/Users/me/.claude-work',
      message: message.value.trim(),
      taskTitle: 'Fix login',
      project: null,
    });
    await waitFor(() =>
      expect(fake.api.moveTask).toHaveBeenCalledWith('tasks/Fix login.md', 'In progress', expect.anything(), null),
    );
    expect(await screen.findByRole('complementary', { name: /^Chat with/ })).toBeTruthy();
  });

  it('starts a new agent session on the task straight away in its project’s folder under its workspace, then opens its chat', async () => {
    const { fake, user } = await renderWithStartFolder(
      {},
      { Acme: { folder: '/Users/me/Projects/acme', workspaceId: 'workspace-work' } },
    );
    await user.click(within(taskCard('Fix login')).getByRole('button', { name: 'Start agent' }));

    await waitFor(() =>
      expect(fake.api.startAgent).toHaveBeenCalledWith({
        folder: '/Users/me/Projects/acme',
        configDir: '/Users/me/.claude-work',
        message: 'Work on this task from my board.\n\nTask: Fix login\nProject: Acme\n\nUsers get logged out.',
        taskTitle: 'Fix login',
        project: 'Acme',
      }),
    );
    expect(screen.queryByRole('dialog', { name: 'New agent' })).toBeNull();
    await waitFor(() =>
      expect(fake.api.moveTask).toHaveBeenCalledWith('tasks/Fix login.md', 'In progress', expect.anything(), null),
    );
    expect(await screen.findByRole('complementary', { name: /^Chat with/ })).toBeTruthy();
  });

  it('starts straight away under the default workspace for a project without its own, and from ⇧⌘J', async () => {
    const { fake, user } = await renderWithStartFolder(
      {},
      { Acme: { folder: '/Users/me/Projects/acme', workspaceId: null } },
      'workspace-work',
    );
    await user.click(taskCard('Fix login'));
    await screen.findByRole('complementary', { name: 'Task details' });
    await user.keyboard('{Shift>}{Meta>}j{/Meta}{/Shift}');
    await waitFor(() =>
      expect(fake.api.startAgent).toHaveBeenCalledWith(
        expect.objectContaining({ project: 'Acme', configDir: '/Users/me/.claude-work' }),
      ),
    );
    expect(screen.queryByRole('dialog', { name: 'New agent' })).toBeNull();
  });

  it('waits on the card while the agent starts, blocks a profile switch, and leaves a task moved meanwhile alone', async () => {
    const { fake, user } = await renderWithStartFolder(
      {},
      { Acme: { folder: '/Users/me/Projects/acme', workspaceId: 'workspace-work' } },
    );
    let finish: () => void = () => undefined;
    fake.api.startAgent.mockImplementationOnce(
      () => new Promise((resolve) => (finish = () => resolve({ kind: 'sent' }))),
    );
    const start = within(taskCard('Fix login')).getByRole('button', { name: 'Start agent' }) as HTMLButtonElement;
    await user.click(start);
    await waitFor(() => expect(start.disabled).toBe(true));
    expect(start.title).toMatch(/^Starting an agent…/);
    expect(screen.getByRole('button', { name: /^Board/ }).getAttribute('title')).toBe(
      'Wait for the agent to start to switch profile.',
    );

    const [fixLogin, ...others] = fake.tasks();
    if (fixLogin === undefined) throw new Error('missing fixture');
    act(() => fake.setTasks([{ ...fixLogin, status: 'Done' }, ...others]));
    finish();
    expect(await screen.findByText(/Claude has your first message/)).toBeTruthy();
    expect(fake.api.moveTask).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^Board/ }).getAttribute('title')).not.toBe(
        'Wait for the agent to start to switch profile.',
      ),
    );
  });

  it('says why a straight start failed, and leaves the task where it was', async () => {
    const { fake, user } = await renderWithStartFolder(
      {},
      { Acme: { folder: '/Users/me/Projects/acme', workspaceId: 'workspace-work' } },
    );
    fake.api.startAgent.mockRejectedValueOnce(new Error("That folder isn't there any more. Choose another."));
    await user.click(within(taskCard('Fix login')).getByRole('button', { name: 'Start agent' }));
    expect(await screen.findByText("That folder isn't there any more. Choose another.")).toBeTruthy();
    expect(fake.api.moveTask).not.toHaveBeenCalled();
  });

  it('asks for the folder of a project that has none before starting', async () => {
    const { fake, user } = await renderWithStartFolder({}, { Acme: { folder: null, workspaceId: null } });
    await user.click(within(taskCard('Fix login')).getByRole('button', { name: 'Start agent' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'New agent' }));
    const message = dialog.getByRole('textbox', { name: 'First message' }) as HTMLTextAreaElement;
    expect(message.value.startsWith('Work on this task from my board.')).toBe(true);
    await user.click(dialog.getByRole('button', { name: /^Start/ }));
    expect(dialog.getByRole('alert').textContent).toBe('Choose the folder of Acme first.');
    expect(fake.api.startAgent).not.toHaveBeenCalled();
    expect(fake.api.moveTask).not.toHaveBeenCalled();
  });

  it('asks for the move comment when the task comes back from Internal', async () => {
    const internal = buildTask({ title: 'Waiting on ops', status: 'Internal' });
    const { fake, user } = await renderWithStartFolder({ tasks: [internal] });
    await user.click(within(taskCard('Waiting on ops')).getByRole('button', { name: 'Start agent' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'New agent' }));
    await waitFor(() =>
      expect((dialog.getByRole('textbox', { name: 'First message' }) as HTMLTextAreaElement).value).not.toBe(''),
    );
    await user.click(dialog.getByRole('button', { name: /^Start/ }));
    await answerMoveComment(user, 'In progress', 'Agent on it');
    await waitFor(() =>
      expect(fake.api.moveTask).toHaveBeenCalledWith(internal.id, 'In progress', null, 'Agent on it'),
    );
  });

  it('leaves the task where it was when the person cancels', async () => {
    const { fake, user } = await renderWithStartFolder();
    await user.click(within(taskCard('Fix login')).getByRole('button', { name: 'Start agent' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'New agent' }));
    await user.click(dialog.getByRole('button', { name: /^Cancel/ }));
    expect(fake.api.startAgent).not.toHaveBeenCalled();
    expect(fake.api.moveTask).not.toHaveBeenCalled();
  });

  it('starts a plain new agent with an empty first message', async () => {
    window.localStorage.setItem(AGENTS_LAYOUT_STORAGE_KEY, 'cards');
    const { user } = await renderWithStartFolder();
    await user.click(screen.getByRole('button', { name: /^Agents/ }));
    await user.click(await screen.findByRole('button', { name: 'New agent' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'New agent' }));
    const message = dialog.getByRole('textbox', { name: 'First message' }) as HTMLTextAreaElement;
    await waitFor(() => expect(dialog.getByRole('option', { name: '~/.claude-work' })).toBeTruthy());
    expect(message.value).toBe('');
  });
});

describe('the Agents view and its tasks', () => {
  it('flags the Agents button while an agent waits on the person', async () => {
    const asking = session('asking', {
      activity: { ...emptyAgentSessionActivity(), lastTool: 'AskUserQuestion', openQuestionId: 'toolu_q' },
    });
    await renderBoard({ agentSessions: snapshot(asking, session('calm')) });
    expect(screen.getByRole('button', { name: /^Agents, 1 waiting on you/ })).toBeTruthy();
  });

  it('leaves the Agents button plain when no agent waits', async () => {
    await renderBoard({ agentSessions: snapshot(session('calm')) });
    expect(screen.queryByRole('button', { name: /waiting on you/ })).toBeNull();
  });

  it('shows the In progress tasks above the agents first, opens one, and starts an agent on one', async () => {
    window.localStorage.setItem(AGENTS_LAYOUT_STORAGE_KEY, 'city');
    const { user } = await renderWithStartFolder({ agentSessions: snapshot(session('api')) });
    await user.click(screen.getByRole('button', { name: /^Agents/ }));
    const tasks = within(await screen.findByRole('region', { name: /^Tasks/ }));
    expect(tasks.getByRole('button', { name: /^In progress/ }).getAttribute('aria-pressed')).toBe('true');
    expect(tasks.queryByText('Fix login')).toBeNull();

    await user.click(tasks.getByRole('button', { name: /^Ship the API/ }));
    expect(await screen.findByRole('complementary', { name: 'Task details' })).toBeTruthy();
    await user.keyboard('{Escape}');

    await user.click(tasks.getByRole('button', { name: 'Start an agent on Ship the API' }));
    expect(await screen.findByRole('dialog', { name: 'New agent' })).toBeTruthy();
  });

  it('starts an agent from the tasks above the agents straight away, waiting while it starts', async () => {
    window.localStorage.setItem(AGENTS_LAYOUT_STORAGE_KEY, 'cards');
    const { fake, user } = await renderWithStartFolder(
      { agentSessions: snapshot(session('api')) },
      { Acme: { folder: '/Users/me/Projects/acme', workspaceId: 'workspace-work' } },
    );
    let finish: () => void = () => undefined;
    fake.api.startAgent.mockImplementationOnce(
      () => new Promise((resolve) => (finish = () => resolve({ kind: 'sent' }))),
    );
    await user.click(screen.getByRole('button', { name: /^Agents/ }));
    const tasks = within(await screen.findByRole('region', { name: /^Tasks/ }));
    await user.click(tasks.getByRole('button', { name: /^To do/ }));
    const start = tasks.getByRole('button', { name: 'Start an agent on Fix login' }) as HTMLButtonElement;
    await user.click(start);
    await waitFor(() => expect(start.disabled).toBe(true));
    await user.click(start);
    finish();
    expect(await screen.findByText(/Claude has your first message/)).toBeTruthy();
    expect(fake.api.startAgent).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: 'New agent' })).toBeNull();
  });

  it('leaves ⌘ and a number to an open task, moving it, rather than opening an agent’s chat', async () => {
    window.localStorage.setItem(AGENTS_LAYOUT_STORAGE_KEY, 'cards');
    const { fake, user } = await renderWithStartFolder({ agentSessions: snapshot(session('api')) });
    await user.click(screen.getByRole('button', { name: /^Agents/ }));
    const tasks = within(await screen.findByRole('region', { name: /^Tasks/ }));
    await user.click(tasks.getByRole('button', { name: /^Ship the API/ }));
    await screen.findByRole('complementary', { name: 'Task details' });

    await user.keyboard('{Meta>}1{/Meta}');
    await answerMoveComment(user, 'To do');
    await waitFor(() =>
      expect(fake.api.moveTask).toHaveBeenCalledWith('tasks/Ship the API.md', 'To do', 'tasks/Fix login.md', null),
    );
    expect(screen.queryByRole('complementary', { name: 'Chat with api' })).toBeNull();
  });

  it('shows the tasks of the column picked along the top, highlighted, and remembers it', async () => {
    const { user } = await renderWithStartFolder({ agentSessions: snapshot(session('api')) });
    await user.click(screen.getByRole('button', { name: /^Agents/ }));
    const tasks = within(await screen.findByRole('region', { name: /^Tasks/ }));
    const toDo = tasks.getByRole('button', { name: /^To do/ });
    await user.click(toDo);
    expect(toDo.getAttribute('aria-pressed')).toBe('true');
    expect(tasks.getByRole('button', { name: /^In progress/ }).getAttribute('aria-pressed')).toBe('false');
    expect(tasks.getByText('Fix login')).toBeTruthy();
    expect(tasks.queryByText('Ship the API')).toBeNull();
    expect(viewPreferences.getItem(TASKS_COLUMN_STORAGE_KEY)).toBe('To do');
  });
});

describe('the agents’ names above the city', () => {
  async function openCity() {
    window.localStorage.setItem(AGENTS_LAYOUT_STORAGE_KEY, 'city');
    const rendered = await renderBoard({ agentSessions: snapshot(session('api'), session('web')) });
    await rendered.user.click(screen.getByRole('button', { name: /^Agents/ }));
    const names = within(await screen.findByRole('list', { name: 'Agents in the city' }));
    return { ...rendered, names };
  }

  it('selects an agent from its name, opens its chat, and switches to another at one click', async () => {
    const { user, names } = await openCity();
    await user.click(names.getByRole('button', { name: 'api, idle' }));
    expect(await screen.findByRole('region', { name: 'About api' })).toBeTruthy();
    expect(screen.getByRole('complementary', { name: 'Chat with api' })).toBeTruthy();

    await user.click(names.getByRole('button', { name: 'web, idle' }));
    expect(await screen.findByRole('region', { name: 'About web' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'About api' })).toBeNull();
  });

  it('stops an agent from the bin in its details above the chat', async () => {
    const { fake, user, names } = await openCity();
    await user.click(names.getByRole('button', { name: 'api, idle' }));
    const details = within(await screen.findByRole('region', { name: 'About api' }));
    await user.click(details.getByRole('button', { name: 'Stop api' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: /^Stop/ }));
    expect(fake.api.stopAgentSession).toHaveBeenCalledWith('/Users/me/.claude:api', 1003, false);
  });
});

describe('the default folder for new agents in Settings', () => {
  it('is chosen with the folder picker and can be cleared', async () => {
    const { fake, user } = await renderBoard();
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    await user.click(await screen.findByRole('tab', { name: /^Agent/ }));
    const section = within(screen.getByRole('region', { name: 'New agents' }));
    expect(await section.findByText('None: each new agent asks for a folder')).toBeTruthy();

    await user.click(section.getByRole('button', { name: /^Choose folder/ }));
    expect(fake.api.chooseAgentStartFolder).toHaveBeenCalled();
    expect(await section.findByText(PROJECTS)).toBeTruthy();

    await user.click(section.getByRole('button', { name: /^Clear/ }));
    expect(fake.api.clearAgentStartFolder).toHaveBeenCalled();
    expect(await section.findByText('None: each new agent asks for a folder')).toBeTruthy();
  });
});

describe('projects and workspaces in Settings', () => {
  async function openSection(options: Parameters<typeof renderBoard>[0] = {}) {
    const rendered = await renderBoard({ tasks: [buildTask({ title: 'Ship', project: 'mboard' })], ...options });
    await rendered.user.click(screen.getByRole('button', { name: 'Settings' }));
    await rendered.user.click(await screen.findByRole('tab', { name: /^Agent/ }));
    const section = within(await screen.findByRole('region', { name: 'Projects and workspaces' }));
    await section.findByRole('list', { name: 'Workspaces' });
    return { ...rendered, section };
  }

  it('keeps workspace changes as they are made, and puts back a name it can’t keep', async () => {
    const { fake, user, section } = await openSection();
    await user.click(section.getByRole('button', { name: /^Add workspace/ }));
    expect(fake.api.saveAgentWorkspaces).toHaveBeenLastCalledWith([
      { id: 'workspace-1', name: 'Default', configDir: '/Users/me/.claude' },
      { id: 'workspace-2', name: 'Work', configDir: '/Users/me/.claude-work' },
      { id: null, name: 'Workspace 3', configDir: '/Users/me/.claude' },
    ]);
    const name = (await section.findByRole('textbox', {
      name: 'Name of the workspace Workspace 3',
    })) as HTMLInputElement;
    await user.clear(name);
    await user.type(name, 'April9{Enter}');
    expect(fake.api.saveAgentWorkspaces).toHaveBeenLastCalledWith(
      expect.arrayContaining([{ id: 'workspace-new-2', name: 'April9', configDir: '/Users/me/.claude' }]),
    );
    await user.selectOptions(
      section.getByRole('combobox', { name: 'Claude config folder of April9' }),
      '/Users/me/.claude-work',
    );
    expect(fake.api.saveAgentWorkspaces).toHaveBeenLastCalledWith(
      expect.arrayContaining([{ id: 'workspace-new-2', name: 'April9', configDir: '/Users/me/.claude-work' }]),
    );

    fake.api.saveAgentWorkspaces.mockRejectedValueOnce(new Error('Two workspaces can’t share a name.'));
    const work = section.getByRole('textbox', { name: 'Name of the workspace Work' }) as HTMLInputElement;
    await user.clear(work);
    await user.type(work, 'April9');
    await user.tab();
    expect(await screen.findByText('Two workspaces can’t share a name.')).toBeTruthy();
    await waitFor(() => expect(work.value).toBe('Work'));

    await user.click(section.getByRole('button', { name: 'Remove the workspace April9' }));
    expect(fake.api.saveAgentWorkspaces).toHaveBeenLastCalledWith([
      { id: 'workspace-1', name: 'Default', configDir: '/Users/me/.claude' },
      { id: 'workspace-2', name: 'Work', configDir: '/Users/me/.claude-work' },
    ]);
  });

  it('shows a workspace whose config folder mboard no longer reads as not found', async () => {
    const { section } = await openSection({
      agentStart: { workspaces: [{ id: 'workspace-old', name: 'Old', configDir: '/Users/me/.claude-gone' }] },
    });
    const select = section.getByRole('combobox', { name: 'Claude config folder of Old' }) as HTMLSelectElement;
    expect(select.value).toBe('/Users/me/.claude-gone');
    expect(within(select).getByRole('option', { name: '/Users/me/.claude-gone (not found)' })).toBeTruthy();
  });

  it('keeps each board project’s folder and workspace, and forgets them', async () => {
    const { fake, user, section } = await openSection();
    const projects = within(section.getByRole('list', { name: 'Project folders' }));
    expect(projects.getByText('No folder yet')).toBeTruthy();
    await user.click(projects.getByRole('button', { name: 'Choose folder… for mboard' }));
    expect(fake.api.chooseProjectFolder).toHaveBeenCalledWith('mboard');
    expect(await projects.findByText('/Users/me/Projects/mboard')).toBeTruthy();
    await user.selectOptions(projects.getByRole('combobox', { name: 'Workspace of mboard' }), 'workspace-2');
    expect(fake.api.setProjectWorkspace).toHaveBeenCalledWith('mboard', 'workspace-2');
    await user.click(projects.getByRole('button', { name: "Forget where mboard's agents start" }));
    expect(fake.api.forgetProjectHome).toHaveBeenCalledWith('mboard');
    expect(await projects.findByText('No folder yet')).toBeTruthy();
  });

  it('picks the default workspace, which projects without their own then show', async () => {
    const { fake, user } = await openSection();
    const defaults = within(screen.getByRole('region', { name: 'New agents' }));
    const picker = (await defaults.findByRole('combobox', { name: 'Default workspace' })) as HTMLSelectElement;
    expect(picker.value).toBe('');
    await user.selectOptions(picker, 'Work');
    expect(fake.api.setDefaultWorkspace).toHaveBeenCalledWith('workspace-2');
    const section = within(screen.getByRole('region', { name: 'Projects and workspaces' }));
    const projectWorkspace = section.getByRole('combobox', { name: 'Workspace of mboard' }) as HTMLSelectElement;
    await waitFor(() => expect(projectWorkspace.selectedOptions[0]?.text).toBe('Default (Work)'));
    expect(section.queryByRole('textbox', { name: 'First message for mboard' })).toBeNull();
    await user.keyboard('{Alt>}{Meta>}w{/Meta}{/Alt}');
    expect(fake.api.setDefaultWorkspace).toHaveBeenLastCalledWith(null);
  });
});
