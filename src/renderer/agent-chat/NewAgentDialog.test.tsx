import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AGENTS_LAYOUT_STORAGE_KEY } from '../agent-sessions/use-agents-layout';
import { useDomEnvironment } from '../testing/dom-environment';
import { renderBoard } from '../testing/render-board';
import { buildTask } from '../testing/builders';
import { ProfileConfigMessage, type AgentProfile } from '../../domain';
import { NEW_AGENT_NOTICES } from './NewAgentDialog';

useDomEnvironment();

async function openNewAgent(options: Parameters<typeof renderBoard>[0] = {}) {
  window.localStorage.setItem(AGENTS_LAYOUT_STORAGE_KEY, 'cards');
  const rendered = await renderBoard({ agentSessions: { now: Date.now(), containers: [], sessions: [] }, ...options });
  await rendered.user.click(screen.getByRole('button', { name: /^Agents/ }));
  await rendered.user.click(await screen.findByRole('button', { name: 'New agent' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'New agent' }));
  await waitFor(() => expect(dialog.queryByText('Loading…')).toBeNull());
  return { ...rendered, dialog };
}

const NO_PROJECT = 'No project: the default folder or one you choose';

function optionTexts(parent: ParentNode): string[] {
  return [...parent.querySelectorAll('option')].map((option) => option.text);
}

const APRIL9: AgentProfile = {
  id: 'april9',
  name: 'April9',
  claudeConfigDir: '/Users/me/.claude-work',
  projects: { BSA: { folder: '/Users/me/April9/BSA' } },
};
const PERSONAL: AgentProfile = { id: 'default', name: 'Personal', claudeConfigDir: '/Users/me/.claude', projects: {} };

/** Opens New agent on the Personal board, with April9's projects beside its own. */
function openWithTwoProfiles(april9: Partial<AgentProfile> = {}) {
  return openNewAgent({
    tasks: [buildTask({ title: 'Ship', project: 'mboard' }), buildTask({ title: 'Write', project: 'Notes' })],
    agentStart: { profiles: [{ ...APRIL9, ...april9 }, PERSONAL] },
    profileProjects: [{ profileId: 'april9', projects: ['Shop', 'BSA'] }],
  });
}

describe('the New agent dialog', () => {
  it('lists every profile’s projects under its name, in the profiles’ order, each sorted by name', async () => {
    const { dialog } = await openWithTwoProfiles();
    const project = dialog.getByRole('combobox', { name: 'Project' });
    await waitFor(() => expect(project.querySelectorAll('optgroup')).toHaveLength(2));
    const groups = [...project.querySelectorAll('optgroup')];
    expect(groups.map((group) => group.label)).toEqual(['April9', 'Personal']);
    expect(groups.map((group) => optionTexts(group))).toEqual([
      ['BSA', 'Shop'],
      ['mboard', 'Notes'],
    ]);
    expect(optionTexts(project)[0]).toBe(NO_PROJECT);
  });

  it('starts an agent on another profile’s project in its folder, under that profile’s Claude config', async () => {
    const { dialog, fake, user } = await openWithTwoProfiles();
    const project = dialog.getByRole('combobox', { name: 'Project' });
    await waitFor(() => expect(project.querySelectorAll('optgroup')).toHaveLength(2));
    expect(dialog.getByText('~/.claude')).toBeTruthy();
    await user.selectOptions(project, 'BSA');
    expect(dialog.getByText('/Users/me/April9/BSA')).toBeTruthy();
    expect(dialog.getByText('~/.claude-work (April9)')).toBeTruthy();
    await user.type(dialog.getByRole('textbox', { name: 'First message' }), 'Ship it');
    await user.click(dialog.getByRole('button', { name: /^Start/ }));

    expect(fake.api.startAgent).toHaveBeenCalledWith({
      folder: '/Users/me/April9/BSA',
      message: 'Ship it',
      taskTitle: null,
      project: 'BSA',
      profileId: 'april9',
    });
  });

  it('heads another profile’s projects with its name even when they are the only ones', async () => {
    const { dialog } = await openNewAgent({
      agentStart: { profiles: [APRIL9, PERSONAL] },
      profileProjects: [{ profileId: 'april9', projects: ['BSA'] }],
    });
    const project = dialog.getByRole('combobox', { name: 'Project' });
    await waitFor(() => expect(project.querySelectorAll('optgroup')).toHaveLength(1));
    expect(project.querySelector('optgroup')?.label).toBe('April9');
  });

  it('tells apart projects named alike in two profiles, and names with a colon', async () => {
    const { dialog, fake, user } = await openNewAgent({
      tasks: [buildTask({ title: 'Ship', project: 'Shop: web' })],
      agentStart: {
        profiles: [{ ...APRIL9, projects: { 'Shop: web': { folder: '/Users/me/April9/Shop' } } }, PERSONAL],
        projects: { 'Shop: web': { folder: '/Users/me/Projects/Shop' } },
      },
      profileProjects: [{ profileId: 'april9', projects: ['Shop: web'] }],
    });
    const project = dialog.getByRole('combobox', { name: 'Project' }) as HTMLSelectElement;
    await waitFor(() => expect(project.querySelectorAll('optgroup')).toHaveLength(2));
    const [april9Option, personalOption] = [...project.querySelectorAll('option')].slice(1);
    await user.selectOptions(project, april9Option as HTMLOptionElement);
    expect(dialog.getByText('/Users/me/April9/Shop')).toBeTruthy();
    await user.selectOptions(project, personalOption as HTMLOptionElement);
    expect(dialog.getByText('/Users/me/Projects/Shop')).toBeTruthy();
    await user.type(dialog.getByRole('textbox', { name: 'First message' }), 'Ship it');
    await user.click(dialog.getByRole('button', { name: /^Start/ }));
    expect(fake.api.startAgent).toHaveBeenCalledWith(
      expect.objectContaining({ project: 'Shop: web', profileId: 'default', folder: '/Users/me/Projects/Shop' }),
    );
  });

  it('drops a project whose profile was deleted once starting says so, keeping the reason', async () => {
    const { dialog, fake, user } = await openWithTwoProfiles();
    const project = dialog.getByRole('combobox', { name: 'Project' }) as HTMLSelectElement;
    await waitFor(() => expect(project.querySelectorAll('optgroup')).toHaveLength(2));
    await user.selectOptions(project, 'BSA');
    await user.type(dialog.getByRole('textbox', { name: 'First message' }), 'Ship it');
    fake.api.getAgentStartChoices.mockResolvedValue({
      ...(await fake.api.getAgentStartChoices()),
      profiles: [PERSONAL],
    });
    fake.api.startAgent.mockRejectedValueOnce(new Error('That profile no longer exists. It may have been deleted.'));
    await user.click(dialog.getByRole('button', { name: /^Start/ }));

    expect((await dialog.findByRole('alert')).textContent).toBe(
      'That profile no longer exists. It may have been deleted.',
    );
    await waitFor(() => expect(project.selectedOptions[0]?.text).toBe(NO_PROJECT));
  });

  it('asks for the folder of another profile’s project without one, and keeps it in that profile', async () => {
    const { dialog, fake, user } = await openWithTwoProfiles();
    const project = dialog.getByRole('combobox', { name: 'Project' });
    await waitFor(() => expect(project.querySelectorAll('optgroup')).toHaveLength(2));
    await user.selectOptions(project, 'Shop');
    expect(dialog.getByText('Shop has no folder yet. Choose it once, and mboard keeps it.')).toBeTruthy();

    await user.click(dialog.getByRole('button', { name: 'Choose folder…' }));
    expect(fake.api.chooseProjectFolder).toHaveBeenCalledWith('Shop', 'april9');
    expect(await dialog.findByText('/Users/me/Projects/Shop')).toBeTruthy();
  });

  it.each([
    ['no Claude config', null, ProfileConfigMessage.otherNone('April9')],
    [
      'a Claude config mboard no longer reads',
      '/Users/me/.claude-gone',
      ProfileConfigMessage.otherGone('April9', '/Users/me/.claude-gone'),
    ],
  ])('says so, and won’t start, for another profile’s project with %s', async (_case, claudeConfigDir, problem) => {
    const { dialog, user } = await openWithTwoProfiles({ claudeConfigDir });
    const project = dialog.getByRole('combobox', { name: 'Project' });
    await waitFor(() => expect(project.querySelectorAll('optgroup')).toHaveLength(2));
    await user.selectOptions(project, 'BSA');
    expect(dialog.getByText(problem)).toBeTruthy();
    expect((dialog.getByRole('button', { name: /^Start/ }) as HTMLButtonElement).disabled).toBe(true);
    await user.selectOptions(project, 'Notes');
    expect(dialog.queryByText(problem)).toBeNull();
  });

  it('starts Claude in the chosen folder under the profile’s Claude config, which it names, then opens its chat', async () => {
    const { dialog, fake, user } = await openNewAgent({ agentStart: { claudeConfigDir: '/Users/me/.claude-work' } });
    expect(dialog.getByText('~/.claude-work')).toBeTruthy();
    expect(dialog.queryByRole('combobox', { name: 'Claude config' })).toBeNull();
    await user.click(dialog.getByRole('button', { name: 'Choose folder…' }));
    expect(dialog.getByText('/Users/me/Projects/mboard')).toBeTruthy();
    await user.clear(dialog.getByRole('textbox', { name: 'First message' }));
    await user.type(dialog.getByRole('textbox', { name: 'First message' }), 'Fix the build');
    await user.click(dialog.getByRole('button', { name: /^Start/ }));

    expect(fake.api.startAgent).toHaveBeenCalledWith({
      folder: '/Users/me/Projects/mboard',
      message: 'Fix the build',
      taskTitle: null,
      project: null,
      profileId: null,
    });
    expect(await screen.findByRole('complementary', { name: /^Chat with/ })).toBeTruthy();
    await waitFor(() => expect(fake.api.watchAgentChat).toHaveBeenCalledWith('/Users/me/.claude:new'));
    expect(screen.queryByRole('dialog', { name: 'New agent' })).toBeNull();
  });

  it('starts an agent tagged with a project in its folder, choosing it the first time', async () => {
    const { dialog, fake, user } = await openNewAgent({ tasks: [buildTask({ title: 'Ship', project: 'mboard' })] });
    await user.selectOptions(dialog.getByRole('combobox', { name: 'Project' }), 'mboard');
    expect(dialog.getByText('mboard has no folder yet. Choose it once, and mboard keeps it.')).toBeTruthy();
    const message = dialog.getByRole('textbox', { name: 'First message' }) as HTMLTextAreaElement;
    expect(message.value).toBe('');
    await user.type(message, 'Ship it');

    await user.click(dialog.getByRole('button', { name: 'Choose folder…' }));
    expect(fake.api.chooseProjectFolder).toHaveBeenCalledWith('mboard', 'default');
    expect(await dialog.findByText('/Users/me/Projects/mboard')).toBeTruthy();
    await user.click(dialog.getByRole('button', { name: /^Start/ }));

    expect(fake.api.startAgent).toHaveBeenCalledWith({
      folder: '/Users/me/Projects/mboard',
      message: 'Ship it',
      taskTitle: null,
      project: 'mboard',
      profileId: 'default',
    });
  });

  it('lists the board’s projects by name, without dividers when no other profile has projects, with an empty message', async () => {
    const { dialog, user } = await openNewAgent({
      tasks: [
        buildTask({ title: 'One', project: 'mboard' }),
        buildTask({ title: 'Two', project: 'BSA' }),
        buildTask({ title: 'Three', project: 'Notes' }),
      ],
      agentStart: { projects: { mboard: { folder: '/Users/me/Projects/mboard' } } },
    });
    const project = dialog.getByRole('combobox', { name: 'Project' });
    expect(project.querySelectorAll('optgroup')).toHaveLength(0);
    expect(optionTexts(project)).toEqual([NO_PROJECT, 'BSA', 'mboard', 'Notes']);
    await user.selectOptions(project, 'mboard');
    expect((dialog.getByRole('textbox', { name: 'First message' }) as HTMLTextAreaElement).value).toBe('');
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

  it.each([
    ['no Claude config', null, ProfileConfigMessage.none],
    [
      'a Claude config mboard no longer reads',
      '/Users/me/.claude-gone',
      ProfileConfigMessage.gone('/Users/me/.claude-gone'),
    ],
  ])('says so, and won’t start, for a profile with %s', async (_case, claudeConfigDir, problem) => {
    const { dialog } = await openNewAgent({ agentStart: { claudeConfigDir } });
    expect(dialog.getByText(problem)).toBeTruthy();
    expect((dialog.getByRole('button', { name: /^Start/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});
