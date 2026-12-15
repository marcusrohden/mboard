import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AGENTS_LAYOUT_STORAGE_KEY } from '../agent-sessions/use-agents-layout';
import { useDomEnvironment } from '../testing/dom-environment';
import { renderBoard } from '../testing/render-board';
import { projectAgentMessage } from '../../domain';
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
    expect(fake.api.watchAgentChat).toHaveBeenCalledWith('/Users/me/.claude:new');
    expect(screen.queryByRole('dialog', { name: 'New agent' })).toBeNull();
  });

  it('starts an agent tagged with a project in its folder, choosing it the first time, under its workspace', async () => {
    const { dialog, fake, user } = await openNewAgent({ tasks: [buildTask({ title: 'Ship', project: 'mboard' })] });
    await user.selectOptions(dialog.getByRole('combobox', { name: 'Project' }), 'mboard');
    expect(dialog.getByText('mboard has no folder yet. Choose it once, and mboard keeps it.')).toBeTruthy();
    const message = dialog.getByRole('textbox', { name: 'First message' }) as HTMLTextAreaElement;
    await waitFor(() => expect(message.value).toBe(projectAgentMessage('mboard')));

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
      message: projectAgentMessage('mboard'),
      taskTitle: null,
      project: 'mboard',
    });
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
    });
    await rendered.user.click(screen.getByRole('button', { name: /^Agents/ }));
    await rendered.user.click(await screen.findByRole('button', { name: 'New agent' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'New agent' }));
    expect(await dialog.findByText(/found no Claude config folder/)).toBeTruthy();
    expect((dialog.getByRole('button', { name: /^Start/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});
