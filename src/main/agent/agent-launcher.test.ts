import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentPromptMessage, type AgentSettings, type AgentStartResult } from '../../domain';
import { makeTask } from '../../domain/testHelpers';
import { FakeBoard, FakeClock, FakeSettings } from '../platform/testing/fakes';
import type { AgentStarting } from '../ports';
import { AgentMessage, OpenAgentLauncher } from './agent-launcher';

const BOARD_PATH = '/Users/me/Vault/Board';
const NOW = '2026-11-18T10:00:00';
const AGENT: AgentSettings = { columns: ['Done'] };
const PROMPT_ID = 'timesheet';
const STARTED: AgentStartResult = { kind: 'started', key: '/Users/me/.claude:new' };

const SHIPPED = makeTask({
  id: 'tasks/Acme/Shipped.md',
  title: 'Shipped',
  project: 'Acme',
  status: 'Done',
  description: 'Released v2.',
});
const ARCHIVED = makeTask({ id: 'archive/Old.md', title: 'Old', status: 'Done', isArchived: true });
const DOING = makeTask({ id: 'tasks/Doing.md', title: 'Doing', status: 'In progress' });

describe('OpenAgentLauncher', () => {
  let board: FakeBoard;
  let settings: FakeSettings;
  let boardPath: string | null;
  let savedPrompts: Map<string, string>;
  let startInFolder: ReturnType<typeof vi.fn<AgentStarting['startInFolder']>>;

  function launcher(): OpenAgentLauncher {
    return new OpenAgentLauncher({
      settings,
      prompts: {
        promptText: async (id) => {
          const text = savedPrompts.get(id);
          if (text === undefined) throw new Error(AgentPromptMessage.missing);
          return text;
        },
      },
      board,
      boardPath: async () => boardPath,
      starter: { startInFolder },
      clock: new FakeClock(NOW),
    });
  }

  function sentMessage(call = 0): string {
    return startInFolder.mock.calls[call]?.[1] ?? '';
  }

  beforeEach(() => {
    board = new FakeBoard();
    board.tasks = [SHIPPED, ARCHIVED, DOING];
    settings = new FakeSettings({ agent: AGENT });
    boardPath = BOARD_PATH;
    savedPrompts = new Map([
      [PROMPT_ID, 'List my work by project.'],
      ['empty', ''],
      ['tagged', 'Chase anything {{age:Stale}} in {{column:in progress}}.'],
    ]);
    startInFolder = vi.fn<AgentStarting['startInFolder']>(async () => STARTED);
  });

  it('starts the agent through Herdr in the board folder, with the saved prompt and only the live tasks in Done', async () => {
    await expect(launcher().open(PROMPT_ID)).resolves.toEqual(STARTED);

    expect(startInFolder).toHaveBeenCalledTimes(1);
    expect(startInFolder.mock.calls[0]?.[0]).toBe(BOARD_PATH);
    expect(startInFolder.mock.calls[0]?.[2]).toBe('Board');
    expect(sentMessage()).toMatch(/^List my work by project\.\n\n---\n\nThe 1 task in Done/);
    expect(sentMessage()).toContain('### Shipped');
    expect(sentMessage()).not.toContain('Old');
    expect(sentMessage()).not.toContain('Doing');
  });

  it('hands over the tasks of every column the settings choose', async () => {
    await settings.update({ agent: { columns: ['In progress', 'Done'] } });
    await launcher().open(PROMPT_ID);

    expect(sentMessage()).toMatch(/The 2 tasks in In progress and Done/);
    expect(sentMessage()).toContain('### Doing');
    expect(sentMessage()).not.toContain('### Old');
  });

  it("adds the tasks of the columns the prompt's tags name, and reads its tags as words", async () => {
    await launcher().open('tagged');

    expect(sentMessage()).toMatch(/^Chase anything Stale in In progress\.\n\n---\n\nSome words in the prompt are tags/);
    expect(sentMessage()).toContain('- In progress: a task whose Column is In progress');
    expect(sentMessage()).toContain('### Doing\n- Column: In progress');
    expect(sentMessage()).toContain('- Age: Stale, 13 working days since the last update');
  });

  it('reads the settings and the prompt at every start, so a change applies straight away', async () => {
    await launcher().open(PROMPT_ID);
    await settings.update({ agent: { columns: ['In progress'] } });
    await launcher().open('empty');

    expect(sentMessage(1)).toMatch(/^The 1 task in In progress/);
  });

  it('passes on why the agent could not start', async () => {
    startInFolder.mockRejectedValueOnce(new Error('Too long.'));

    await expect(launcher().open(PROMPT_ID)).rejects.toThrow('Too long.');
  });

  it.each<[string, () => void, string]>([
    ['no board is open', () => (boardPath = null), AgentMessage.noBoard],
    ['the prompt was deleted', () => savedPrompts.delete(PROMPT_ID), AgentPromptMessage.missing],
    ['Done is empty', () => (board.tasks = [ARCHIVED, DOING]), AgentMessage.nothingInColumns(['Done'])],
    [
      'the columns the prompt tags are empty too',
      () => {
        board.tasks = [ARCHIVED];
        savedPrompts.set(PROMPT_ID, '{{column:In progress}}');
      },
      AgentMessage.nothingInColumns(['In progress', 'Done']),
    ],
  ])('refuses when %s, without starting anything', async (_case, arrange, message) => {
    arrange();

    await expect(launcher().open(PROMPT_ID)).rejects.toThrow(message);
    expect(startInFolder).not.toHaveBeenCalled();
  });

  it('reads and saves the settings, in board order, and refuses ones that cannot be saved', async () => {
    const launcherUnderTest = launcher();
    await expect(launcherUnderTest.settings()).resolves.toEqual(AGENT);

    const heard: AgentSettings[] = [];
    launcherUnderTest.onSettingsChange((saved) => heard.push(saved));
    const expected: AgentSettings = { columns: ['In progress', 'Done'] };

    await expect(launcherUnderTest.saveSettings({ columns: ['Done', 'In progress'] })).resolves.toEqual(expected);
    expect(settings.value.agent).toEqual(expected);
    expect(heard).toEqual([expected]);

    await expect(launcherUnderTest.saveSettings({ columns: [] })).rejects.toThrow(/Choose at least one column/);
    expect(settings.updates).toHaveLength(1);
  });

  it('keeps the system prompt as written without control characters, and a blank one as none', async () => {
    const launcherUnderTest = launcher();
    await expect(launcherUnderTest.systemPrompt()).resolves.toBeNull();

    await expect(launcherUnderTest.saveSystemPrompt('Use pnpm.\nNever push.\u0007')).resolves.toBe(
      'Use pnpm.\nNever push.',
    );
    await expect(launcherUnderTest.systemPrompt()).resolves.toBe('Use pnpm.\nNever push.');

    await expect(launcherUnderTest.saveSystemPrompt('   ')).resolves.toBeNull();
    expect(settings.updates.at(-1)).toEqual({ agentSystemPrompt: null });
  });

  it('tells listeners the settings it reads again after a switch of profile', async () => {
    const launcherUnderTest = launcher();
    const heard: AgentSettings[] = [];
    launcherUnderTest.onSettingsChange((current) => heard.push(current));
    const personal: AgentSettings = { columns: ['Internal'] };
    settings.value = { ...settings.value, agent: personal };

    await expect(launcherUnderTest.reloadSettings()).resolves.toEqual(personal);

    expect(heard).toEqual([personal]);
    expect(settings.updates).toHaveLength(0);
  });
});
