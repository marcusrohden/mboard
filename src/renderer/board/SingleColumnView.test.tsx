import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ProfileList } from '../../shared/contract';
import { BOARD_LAYOUT_STORAGE_KEY } from '../state/use-board-layout';
import { buildTask } from '../testing/builders';
import { useDomEnvironment } from '../testing/dom-environment';
import { answerMoveComment } from '../testing/move-comment';
import { renderBoard } from '../testing/render-board';

useDomEnvironment();

const TASKS = () => [
  buildTask({ title: 'Plan trip', project: 'Home', order: 1 }),
  buildTask({ title: 'Fix login', project: 'Acme', order: 2 }),
  buildTask({ title: 'Going', status: 'In progress', project: 'Acme' }),
  buildTask({ title: 'Asked the team', status: 'Internal' }),
  buildTask({ title: 'Sent the quote', status: 'With client' }),
  buildTask({ title: 'Shipped', status: 'Done' }),
];

const TWO_PROFILES: ProfileList = {
  profiles: [
    { id: 'default', name: 'Work', boardPath: '/vault/Board' },
    { id: 'home', name: 'Personal', boardPath: '/vault/Personal' },
  ],
  activeId: 'default',
};

const SHOW_ONE_COLUMN = 'Show one column';
const SHOW_ALL_COLUMNS = 'Show all columns';

function shownColumns(): string[] {
  return screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent ?? '');
}

function tab(column: string): HTMLElement {
  return screen.getByRole('tab', { name: new RegExp(`^${column} `) });
}

function tabNames(): string[] {
  return screen.getAllByRole('tab').map((element) => element.textContent ?? '');
}

function selectedTab(): string {
  return screen.getByRole('tab', { selected: true }).textContent ?? '';
}

function stepButton(name: 'Previous column' | 'Next column'): HTMLButtonElement {
  return screen.getByRole('button', { name }) as HTMLButtonElement;
}

function titlesIn(column: string): string[] {
  return within(screen.getByRole('region', { name: column }))
    .queryAllByRole('article')
    .map((article) => article.getAttribute('aria-label') ?? '');
}

describe('the single column view', () => {
  it('is turned on by the button just before the Settings gear, which shows ⌘\\ and the view it switches to', async () => {
    await renderBoard({ tasks: TASKS() });
    expect(shownColumns()).toEqual(['To do', 'In progress', 'Internal', 'With client', 'Done']);
    expect(screen.queryByRole('tablist', { name: 'Columns' })).toBeNull();

    const toggle = screen.getByRole('button', { name: SHOW_ONE_COLUMN });
    expect(toggle.nextElementSibling).toBe(screen.getByRole('button', { name: 'Settings' }));
    expect(toggle.getAttribute('title')).toBe('Show one column (⌘\\)');
    expect(toggle.getAttribute('aria-keyshortcuts')).toBe('Meta+\\');
    expect(toggle.getAttribute('aria-pressed')).toBeNull();
    expect(toggle.querySelector('kbd')?.textContent).toBe('⌘\\');
  });

  it('shows one column at a time, In progress to start, under a tab with the count of each column', async () => {
    const { user } = await renderBoard({ tasks: TASKS() });
    await user.click(screen.getByRole('button', { name: SHOW_ONE_COLUMN }));

    expect(shownColumns()).toEqual(['In progress']);
    expect(titlesIn('In progress')).toEqual(['Going']);
    expect(tabNames()).toEqual(['To do 2', 'In progress 1', 'Internal 1', 'With client 1', 'Done 1']);
    expect(selectedTab()).toBe('In progress 1');
    expect(screen.getByRole('tabpanel', { name: 'In progress 1' })).toBe(
      screen.getByRole('region', { name: 'In progress' }).parentElement,
    );
    expect(screen.getByRole('button', { name: SHOW_ALL_COLUMNS }).getAttribute('title')).toBe('Show all columns (⌘\\)');

    await user.click(screen.getByRole('button', { name: SHOW_ALL_COLUMNS }));
    expect(shownColumns()).toEqual(['To do', 'In progress', 'Internal', 'With client', 'Done']);
    expect(screen.getByRole('button', { name: SHOW_ONE_COLUMN })).toBeTruthy();
  });

  it('switches between the views with ⌘\\', async () => {
    const { user } = await renderBoard({ tasks: TASKS() });
    await user.keyboard('{Meta>}[Backslash]{/Meta}');
    expect(shownColumns()).toEqual(['In progress']);
    await user.keyboard('{Meta>}[Backslash]{/Meta}');
    expect(shownColumns()).toHaveLength(5);
  });

  it('shows another column from its tab, Previous and Next column, ⇧⌘[ and ⇧⌘], and the arrow keys', async () => {
    const { user } = await renderBoard({ tasks: TASKS() });
    await user.click(screen.getByRole('button', { name: SHOW_ONE_COLUMN }));
    expect(stepButton('Previous column').getAttribute('title')).toBe('Previous column (⇧⌘[)');
    expect(stepButton('Next column').getAttribute('title')).toBe('Next column (⇧⌘])');

    await user.click(tab('Done'));
    expect(shownColumns()).toEqual(['Done']);
    expect(stepButton('Next column').disabled).toBe(true);

    await user.keyboard('{Meta>}{Shift>}[BracketLeft]{/Shift}{/Meta}');
    expect(shownColumns()).toEqual(['With client']);
    await user.click(stepButton('Previous column'));
    expect(shownColumns()).toEqual(['Internal']);
    await user.keyboard('{Meta>}{Shift>}[BracketRight]{/Shift}{/Meta}');
    expect(shownColumns()).toEqual(['With client']);
    await user.click(stepButton('Next column'));
    expect(shownColumns()).toEqual(['Done']);

    tab('Done').focus();
    await user.keyboard('{ArrowRight}');
    expect(shownColumns()).toEqual(['To do']);
    expect(document.activeElement).toBe(tab('To do'));
    expect(stepButton('Previous column').disabled).toBe(true);
    await user.keyboard('{Meta>}{Shift>}[BracketLeft]{/Shift}{/Meta}');
    expect(shownColumns()).toEqual(['To do']);
    await user.keyboard('{End}');
    expect(shownColumns()).toEqual(['Done']);
  });

  it('counts "shown of total" on the tabs while filtered', async () => {
    const { user } = await renderBoard({ tasks: TASKS() });
    await user.click(screen.getByRole('button', { name: SHOW_ONE_COLUMN }));
    await user.type(screen.getByRole('searchbox', { name: 'Search tasks' }), 'login');
    expect(tabNames()).toEqual([
      'To do 1 of 2',
      'In progress 0 of 1',
      'Internal 0 of 1',
      'With client 0 of 1',
      'Done 0 of 1',
    ]);
    expect(screen.getByText('No matching tasks')).toBeTruthy();
  });

  it('keeps showing the column when its task moves elsewhere, and the tabs follow the counts', async () => {
    const { user } = await renderBoard({ tasks: TASKS() });
    await user.click(screen.getByRole('button', { name: SHOW_ONE_COLUMN }));
    await user.click(within(screen.getByRole('article', { name: 'Going' })).getByRole('button', { name: 'Complete' }));
    await answerMoveComment(user, 'Done');

    await waitFor(() =>
      expect(tabNames()).toEqual(['To do 2', 'In progress 0', 'Internal 1', 'With client 1', 'Done 2']),
    );
    expect(shownColumns()).toEqual(['In progress']);
    expect(titlesIn('In progress')).toEqual([]);
  });

  it('asks to archive all done tasks with ⌥⌘A while another column is shown, and only while Done has any', async () => {
    const { user, fake } = await renderBoard({ tasks: TASKS() });
    await user.click(screen.getByRole('button', { name: SHOW_ONE_COLUMN }));
    await user.keyboard('{Meta>}{Alt>}a{/Alt}{/Meta}');
    expect(screen.getByRole('alertdialog', { name: 'Archive all done tasks?' })).toBeTruthy();
    const kept = fake.viewPreferences();
    cleanup();

    const empty = await renderBoard({ tasks: [buildTask({ title: 'Plan trip' })], viewPreferences: kept });
    expect(shownColumns()).toEqual(['In progress']);
    await empty.user.keyboard('{Meta>}{Alt>}a{/Alt}{/Meta}');
    expect(screen.queryByRole('alertdialog', { name: 'Archive all done tasks?' })).toBeNull();
  });

  it('is off in the archived view, and back on with the board', async () => {
    const { user } = await renderBoard({ tasks: TASKS() });
    await user.click(screen.getByRole('button', { name: 'Archived' }));
    const toggle = screen.getByRole('button', { name: SHOW_ONE_COLUMN }) as HTMLButtonElement;
    expect(toggle.disabled).toBe(true);
    await user.keyboard('{Meta>}[Backslash]{/Meta}');
    expect(screen.getByRole('button', { name: SHOW_ONE_COLUMN })).toBe(toggle);

    await user.click(screen.getByRole('button', { name: 'Archived' }));
    expect(toggle.disabled).toBe(false);
    expect(shownColumns()).toHaveLength(5);
  });

  it('remembers the view and the column shown for the next launch', async () => {
    const first = await renderBoard({ tasks: TASKS() });
    await first.user.click(screen.getByRole('button', { name: SHOW_ONE_COLUMN }));
    await first.user.click(tab('With client'));
    const kept = first.fake.viewPreferences();
    expect(Object.keys(kept)).toEqual([BOARD_LAYOUT_STORAGE_KEY]);
    cleanup();

    await renderBoard({ tasks: TASKS(), viewPreferences: kept });
    expect(shownColumns()).toEqual(['With client']);
    expect(screen.getByRole('button', { name: SHOW_ALL_COLUMNS })).toBeTruthy();
  });

  it('keeps the view and the column shown through a switch of profile', async () => {
    const { user } = await renderBoard({
      profiles: TWO_PROFILES,
      tasks: [buildTask({ title: 'Fix login' })],
      profileTasks: { home: [buildTask({ title: 'Book dentist' })] },
    });
    await user.click(screen.getByRole('button', { name: SHOW_ONE_COLUMN }));
    await user.click(tab('To do'));
    await user.keyboard('{Control>}{Meta>}2{/Meta}{/Control}');

    expect(await screen.findByRole('article', { name: 'Book dentist' })).toBeTruthy();
    expect(shownColumns()).toEqual(['To do']);
    expect(screen.getByRole('button', { name: SHOW_ALL_COLUMNS })).toBeTruthy();
  });

  it('moves the layout an earlier mboard kept in local storage to the app folder, once', async () => {
    window.localStorage.setItem(
      BOARD_LAYOUT_STORAGE_KEY,
      JSON.stringify({ layout: 'singleColumn', shownColumn: 'To do' }),
    );
    const { fake } = await renderBoard({ tasks: TASKS() });
    expect(shownColumns()).toEqual(['To do']);
    expect(fake.viewPreferences()[BOARD_LAYOUT_STORAGE_KEY]).toContain('singleColumn');
    expect(window.localStorage.getItem(BOARD_LAYOUT_STORAGE_KEY)).toBeNull();
  });

  it('keeps what the app folder holds over what local storage still holds', async () => {
    window.localStorage.setItem(
      BOARD_LAYOUT_STORAGE_KEY,
      JSON.stringify({ layout: 'singleColumn', shownColumn: 'To do' }),
    );
    await renderBoard({
      tasks: TASKS(),
      viewPreferences: { [BOARD_LAYOUT_STORAGE_KEY]: JSON.stringify({ layout: 'allColumns', shownColumn: 'Done' }) },
    });
    expect(shownColumns()).toHaveLength(5);
    expect(window.localStorage.getItem(BOARD_LAYOUT_STORAGE_KEY)).toBeNull();
  });

  it('opens in all columns when what was remembered can’t be read', async () => {
    window.localStorage.setItem(BOARD_LAYOUT_STORAGE_KEY, '{not json');
    await renderBoard({ tasks: TASKS() });
    expect(shownColumns()).toHaveLength(5);
  });
});
