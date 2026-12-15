import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AGENTS_LAYOUT_STORAGE_KEY } from '../agent-sessions/use-agents-layout';
import { useDomEnvironment } from '../testing/dom-environment';
import { renderBoard } from '../testing/render-board';

useDomEnvironment();

async function openOrchestrator() {
  const rendered = await renderBoard({
    agentSessions: { now: Date.now(), containers: [], sessions: [] },
    viewPreferences: { [AGENTS_LAYOUT_STORAGE_KEY]: 'cards' },
  });
  await rendered.user.click(screen.getByRole('button', { name: /^Agents/ }));
  const box = within(await screen.findByRole('region', { name: 'Orchestrator' }));
  return { ...rendered, box };
}

describe('the orchestrator', () => {
  it('plans agents from a request, lets a project get its folder, and starts them only on Start all', async () => {
    const { fake, user, box } = await openOrchestrator();
    fake.api.planAgents.mockResolvedValueOnce({
      note: 'Planned two; CBP is not on the board.',
      unknown: ['CBP'],
      agents: [
        {
          project: 'mboard',
          message: 'Update the README.',
          folder: '/Users/me/mboard',
          workspace: 'Personal',
          config: '~/.claude-personal',
        },
        { project: '3D_models', message: 'Update the README.', folder: null, workspace: null, config: '~/.claude' },
      ],
    });
    await user.type(box.getByRole('textbox'), 'Update the READMEs in CBP, mboard and 3D models');
    await user.click(box.getByRole('button', { name: /^Plan agents/ }));
    expect(fake.api.planAgents).toHaveBeenCalledWith('Update the READMEs in CBP, mboard and 3D models');

    const planned = within(await box.findByRole('list', { name: 'Agents to start' }));
    expect(box.getByText('Not on the board, so not planned: CBP.')).toBeTruthy();
    expect(planned.getByText('/Users/me/mboard · Personal · ~/.claude-personal')).toBeTruthy();
    expect(fake.api.startPlannedAgents).not.toHaveBeenCalled();

    await user.click(planned.getByRole('button', { name: 'Choose folder… for 3D_models' }));
    expect(fake.api.chooseProjectFolder).toHaveBeenCalledWith('3D_models');
    await waitFor(() => expect(planned.getByText('/Users/me/Projects/3D_models', { exact: false })).toBeTruthy());

    await user.click(box.getByRole('button', { name: /^Start all/ }));
    expect(fake.api.startPlannedAgents).toHaveBeenCalledWith([
      { project: 'mboard', message: 'Update the README.' },
      { project: '3D_models', message: 'Update the README.' },
    ]);
    const started = within(await box.findByRole('list', { name: 'Agents started' }));
    expect(started.getAllByText('Started')).toHaveLength(2);
    expect(await screen.findByRole('complementary', { name: /^Chat with/ })).toBeTruthy();
  });

  it('keeps the request when Claude can’t plan, saying why', async () => {
    const { fake, user, box } = await openOrchestrator();
    fake.api.planAgents.mockRejectedValueOnce(new Error('Claude couldn’t plan that: Not logged in'));
    await user.type(box.getByRole('textbox'), 'Update mboard');
    await user.click(box.getByRole('button', { name: /^Plan agents/ }));
    expect(await screen.findByText('Claude couldn’t plan that: Not logged in')).toBeTruthy();
    expect((box.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Update mboard');
  });
});
