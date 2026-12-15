import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AGENTS_LAYOUT_STORAGE_KEY } from '../agent-sessions/use-agents-layout';
import { useDomEnvironment } from '../testing/dom-environment';
import { renderBoard } from '../testing/render-board';
import { buildTask } from '../testing/builders';
import { NEW_AGENT_NOTICES } from './NewAgentDialog';

useDomEnvironment();

async function openNewAgent(options: Parameters<typeof renderBoard>[0] = {}) {
  window.localStorage.setItem(AGENTS_LAYOUT_STORAGE_KEY, 'cards');
  const rendered = await renderBoard({ agentSessions: { now: Date.now(), containers: [], sessions: [] }, ...options });
  await rendered.user.click(screen.getByRole('button', { name: /^Agents/ }));
  await rendered.user.click(await screen.findByRole('button', { name: 'New agent' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'New agent' }));
  await waitFor(() => expect(dialog.getByRole('option', { name: '~/.claude-work' })).toBeTruthy());
  return { ...rendered, dialog };
}

describe('the New agent dialog', () => {
  it('starts Claude in the chosen folder under the chosen config, then opens its chat', async () => {
    const { dialog, fake, user } = await openNewAgent();
    await user.click(dialog.getByRole('button', { name: 'Choose folder…' }));
    expect(dialog.getByText('/Users/me/Projects/mboard')).toBeTruthy();
    await user.selectOptions(dialog.getByRole('combobox', { name: 'Claude config' }), '/Users/me/.claude-work');
    await user.clear(dialog.getByRole('textbox', { name: 'First message' }));
    await user.type(dialog.getByRole('textbox', { name: 'First message' }), 'Fix the build');
    await user.click(dialog.getByRole('button', { name: /^Start/ }));

    expect(fake.api.startAgent).toHaveBeenCalledWith({
      folder: '/Users/me/Projects/mboard',
      configDir: '/Users/me/.claude-work',
      message: 'Fix the build',
      taskTitle: null,
      project: null,
    });
    expect(await screen.findByRole('complementary', { name: /^Chat with/ })).toBeTruthy();
    await waitFor(() => expect(fake.api.watchAgentChat).toHaveBeenCalledWith('/Users/me/.claude:new'));
    expect(screen.queryByRole('dialog', { name: 'New agent' })).toBeNull();
  });

  it('starts an agent tagged with a project in its folder, choosing it the first time, under its workspace', async () => {
    const { dialog, fake, user } = await openNewAgent({ tasks: [buildTask({ title: 'Ship', project: 'mboard' })] });
    await user.selectOptions(dialog.getByRole('combobox', { name: 'Project' }), 'mboard');
    expect(dialog.getByText('mboard has no folder yet. Choose it once, and mboard keeps it.')).toBeTruthy();
    const message = dialog.getByRole('textbox', { name: 'First message' }) as HTMLTextAreaElement;
    expect(message.value).toBe('');
    await user.type(message, 'Ship it');

    await user.click(dialog.getByRole('button', { name: 'Choose folder…' }));
    expect(fake.api.chooseProjectFolder).toHaveBeenCalledWith('mboard');
    expect(await dialog.findByText('/Users/me/Projects/mboard')).toBeTruthy();
    await user.selectOptions(dialog.getByRole('combobox', { name: 'Workspace' }), 'workspace-2');
    expect(fake.api.setProjectWorkspace).toHaveBeenCalledWith('mboard', 'workspace-2');
    await waitFor(() => expect(dialog.queryByRole('combobox', { name: 'Claude config' })).toBeNull());
    await user.click(dialog.getByRole('button', { name: /^Start/ }));

    expect(fake.api.startAgent).toHaveBeenCalledWith({
      folder: '/Users/me/Projects/mboard',
      configDir: '/Users/me/.claude-work',
      message: 'Ship it',
      taskTitle: null,
      project: 'mboard',
    });
  });

  it('lists the projects under a divider for each workspace, then those without one, with an empty message', async () => {
    const { dialog, user } = await openNewAgent({
      tasks: [
        buildTask({ title: 'One', project: 'mboard' }),
        buildTask({ title: 'Two', project: 'BSA' }),
        buildTask({ title: 'Three', project: 'Notes' }),
      ],
      agentStart: {
        projects: {
          mboard: { folder: '/Users/me/Projects/mboard', workspaceId: 'workspace-1' },
          BSA: { folder: '/Users/me/Projects/bsa', workspaceId: 'workspace-2' },
        },
      },
    });
    const project = dialog.getByRole('combobox', { name: 'Project' });
    await waitFor(() => expect(project.querySelectorAll('optgroup')).toHaveLength(3));
    const groups = [...project.querySelectorAll('optgroup')].map((group) => [
      group.label,
      [...group.querySelectorAll('option')].map((option) => option.value),
    ]);
    expect(groups).toEqual([
      ['Default', ['mboard']],
      ['Work', ['BSA']],
      ['No workspace', ['Notes']],
    ]);
    await user.selectOptions(project, 'mboard');
    expect((dialog.getByRole('textbox', { name: 'First message' }) as HTMLTextAreaElement).value).toBe('');
  });

  it('puts projects without a workspace of their own in the default one, and starts them under it', async () => {
    const { dialog, fake, user } = await openNewAgent({
      tasks: [buildTask({ title: 'One', project: 'PokeSwap App' }), buildTask({ title: 'Two', project: 'BSA' })],
      agentStart: {
        defaultWorkspaceId: 'workspace-2',
        projects: {
          'PokeSwap App': { folder: '/Users/me/Projects/pokeswap', workspaceId: null },
          BSA: { folder: '/Users/me/Projects/bsa', workspaceId: 'workspace-1' },
        },
      },
    });
    const project = dialog.getByRole('combobox', { name: 'Project' });
    await waitFor(() => expect(project.querySelectorAll('optgroup')).toHaveLength(2));
    expect([...project.querySelectorAll('optgroup')].map((group) => group.label)).toEqual(['Default', 'Work']);
    await user.selectOptions(project, 'PokeSwap App');
    const workspace = dialog.getByRole('combobox', { name: 'Workspace' }) as HTMLSelectElement;
    expect(workspace.selectedOptions[0]?.text).toBe('Default workspace: Work');
    expect(dialog.queryByRole('combobox', { name: 'Claude config' })).toBeNull();
    await user.type(dialog.getByRole('textbox', { name: 'First message' }), 'Ship it');
    await user.click(dialog.getByRole('button', { name: /^Start/ }));
    expect(fake.api.startAgent).toHaveBeenCalledWith(
      expect.objectContaining({ project: 'PokeSwap App', configDir: '/Users/me/.claude-work' }),
    );
  });

  it('says what to do when Claude asks something in Herdr first', async () => {
    const { dialog, fake, user } = await openNewAgent();
    fake.api.startAgent.mockResolvedValueOnce({ kind: 'waiting' });
    await user.click(dialog.getByRole('button', { name: 'Choose folder…' }));
    await user.clear(dialog.getByRole('textbox', { name: 'First message' }));
    await user.type(dialog.getByRole('textbox', { name: 'First message' }), 'Fix the build');
    await user.click(dialog.getByRole('button', { name: /^Start/ }));
    expect(await screen.findByText(NEW_AGENT_NOTICES.waiting)).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'New agent' })).toBeNull();
  });

  it('asks for a folder and a message before starting, and stays open with the reason when starting fails', async () => {
    const { dialog, fake, user } = await openNewAgent();
    await user.click(dialog.getByRole('button', { name: /^Start/ }));
    expect(dialog.getByRole('alert').textContent).toBe('Choose a folder for the agent first.');

    await user.click(dialog.getByRole('button', { name: 'Choose folder…' }));
    await user.clear(dialog.getByRole('textbox', { name: 'First message' }));
    await user.type(dialog.getByRole('textbox', { name: 'First message' }), 'Fix the build');
    fake.api.startAgent.mockRejectedValueOnce(
      new Error("Claude didn't start in Herdr, so mboard closed the tab it opened."),
    );
    await user.click(dialog.getByRole('button', { name: /^Start/ }));
    expect((await dialog.findByRole('alert')).textContent).toContain("Claude didn't start in Herdr");
    expect(fake.api.startAgent).toHaveBeenCalledTimes(1);
  });

  it('can’t be cancelled while Claude starts, since starting goes on in Herdr', async () => {
    const { dialog, fake, user } = await openNewAgent();
    let finish = (): void => undefined;
    fake.api.startAgent.mockImplementationOnce(
      () => new Promise((resolve) => (finish = () => resolve({ kind: 'sent' }))),
    );
    await user.click(dialog.getByRole('button', { name: 'Choose folder…' }));
    await user.clear(dialog.getByRole('textbox', { name: 'First message' }));
    await user.type(dialog.getByRole('textbox', { name: 'First message' }), 'Fix the build');
    await user.click(dialog.getByRole('button', { name: /^Start/ }));
    expect(dialog.getByRole('status').textContent).toBe('Starting Claude…');
    expect((dialog.getByRole('button', { name: /^Cancel/ }) as HTMLButtonElement).disabled).toBe(true);
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'New agent' })).toBeTruthy();
    finish();
    expect(await screen.findByText(NEW_AGENT_NOTICES.sent)).toBeTruthy();
  });

  it('says so, and won’t start, when there is no Claude config folder', async () => {
    window.localStorage.setItem(AGENTS_LAYOUT_STORAGE_KEY, 'cards');
    const rendered = await renderBoard({ agentSessions: { now: Date.now(), containers: [], sessions: [] } });
    rendered.fake.api.getAgentStartChoices.mockResolvedValue({
      configDirs: [],
      folder: null,
      configDir: null,
      workspaces: [],
      projects: {},
      defaultWorkspaceId: null,
    });
    await rendered.user.click(screen.getByRole('button', { name: /^Agents/ }));
    await rendered.user.click(await screen.findByRole('button', { name: 'New agent' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'New agent' }));
    expect(await dialog.findByText(/found no Claude config folder/)).toBeTruthy();
    expect((dialog.getByRole('button', { name: /^Start/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});
