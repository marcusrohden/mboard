import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { ProfileList } from '../../shared/contract';
import { App } from '../App';
import { buildTask } from '../testing/builders';
import { useDomEnvironment } from '../testing/dom-environment';
import { createFakeMboard, type FakeMboardOptions } from '../testing/fake-mboard';
import { renderBoard } from '../testing/render-board';

useDomEnvironment();

const TWO_PROFILES: ProfileList = {
  profiles: [
    { id: 'default', name: 'Work', boardPath: '/vault/Board' },
    { id: 'home', name: 'Personal', boardPath: '/vault/Personal' },
  ],
  activeId: 'default',
};

const WORK_TASK = buildTask({ title: 'Fix login' });
const HOME_TASK = buildTask({ title: 'Book dentist' });

function twoProfiles(overrides: FakeMboardOptions = {}): FakeMboardOptions {
  return { profiles: TWO_PROFILES, tasks: [WORK_TASK], profileTasks: { home: [HOME_TASK] }, ...overrides };
}

function profileButton(name: string): HTMLElement {
  return screen.getByRole('button', { name: new RegExp(`^${name}`) });
}

function profileList(): HTMLElement {
  return screen.getByRole('group', { name: 'Profiles' });
}

describe('the profile menu in the header', () => {
  it('shows the active profile as the board heading, with ⌃⌘0 to open it', async () => {
    await renderBoard(twoProfiles());
    expect(screen.getByRole('heading', { level: 1, name: /^Work/ })).toBeTruthy();
    const trigger = profileButton('Work');
    expect(trigger.getAttribute('aria-keyshortcuts')).toBe('Control+Meta+0');
    expect(trigger.getAttribute('title')).toBe('/vault/Board');
  });

  it('lists every profile with a tick on the active one and its shortcut, and switches to another', async () => {
    const { user, fake } = await renderBoard(twoProfiles());
    await user.click(profileButton('Work'));

    const items = within(profileList()).getAllByRole('button');
    expect(items.map((item) => item.textContent)).toEqual(['Work⌃⌘1', 'Personal⌃⌘2', 'New profile…⌃⌘N']);
    expect(items[0]?.getAttribute('aria-current')).toBe('true');
    await user.click(within(profileList()).getByRole('button', { name: /^Personal/ }));

    expect(fake.api.switchProfile).toHaveBeenCalledWith('home');
    expect(await screen.findByRole('article', { name: 'Book dentist' })).toBeTruthy();
    expect(screen.queryByRole('article', { name: 'Fix login' })).toBeNull();
    expect(profileButton('Personal')).toBeTruthy();
  });

  it('does nothing when the active profile is chosen again', async () => {
    const { user, fake } = await renderBoard(twoProfiles());
    await user.click(profileButton('Work'));
    await user.click(within(profileList()).getByRole('button', { name: /^Work/ }));
    expect(fake.api.switchProfile).not.toHaveBeenCalled();
    expect(screen.queryByRole('group', { name: 'Profiles' })).toBeNull();
  });

  it('opens with ⌃⌘0 and closes with Esc', async () => {
    const { user } = await renderBoard(twoProfiles());
    await user.keyboard('{Control>}{Meta>}0{/Meta}{/Control}');
    expect(profileList()).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: 'Profiles' })).toBeNull();
  });

  it('starts the board afresh on a switch, dropping the search and filters', async () => {
    const { user } = await renderBoard(twoProfiles());
    await user.type(screen.getByRole('searchbox', { name: 'Search tasks' }), 'login');
    await user.keyboard('{Control>}{Meta>}2{/Meta}{/Control}');
    expect(await screen.findByRole('article', { name: 'Book dentist' })).toBeTruthy();
    expect((screen.getByRole('searchbox', { name: 'Search tasks' }) as HTMLInputElement).value).toBe('');
  });

  it('switches with ⌃⌘1 to ⌃⌘9, but not while a task is open', async () => {
    const { user, fake } = await renderBoard(twoProfiles());
    await user.click(screen.getByRole('article', { name: 'Fix login' }));
    expect(screen.getByRole('complementary', { name: 'Task details' })).toBeTruthy();

    await user.keyboard('{Control>}{Meta>}2{/Meta}{/Control}');
    expect(fake.api.switchProfile).not.toHaveBeenCalled();
    expect((profileButton('Work') as HTMLButtonElement).disabled).toBe(true);
    expect(profileButton('Work').getAttribute('title')).toBe('Close the task to switch profile.');

    await user.keyboard('{Escape}');
    await user.keyboard('{Control>}{Meta>}2{/Meta}{/Control}');
    expect(fake.api.switchProfile).toHaveBeenCalledWith('home');
  });

  it('takes the board off the screen while a switch runs, so nothing reaches the board being left', async () => {
    const { user, fake } = await renderBoard(twoProfiles());
    let finishSwitch: () => void = () => undefined;
    const switchProfile = fake.api.switchProfile.getMockImplementation();
    fake.api.switchProfile.mockImplementationOnce(
      (id) =>
        new Promise((resolve) => {
          finishSwitch = () => void switchProfile?.(id).then(resolve);
        }),
    );

    await user.keyboard('{Control>}{Meta>}2{/Meta}{/Control}');

    expect(screen.getByRole('status').textContent).toBe('Switching profile…');
    expect(screen.queryByRole('article', { name: 'Fix login' })).toBeNull();
    await act(async () => finishSwitch());
    expect(await screen.findByRole('article', { name: 'Book dentist' })).toBeTruthy();
  });

  it('turns switching off in Settings too while a task is open', async () => {
    const { user, fake } = await renderBoard(twoProfiles());
    await user.click(screen.getByRole('article', { name: 'Fix login' }));
    act(() => fake.requestSettings());
    const settings = await screen.findByRole('dialog', { name: 'Settings' });
    await user.click(within(settings).getByRole('tab', { name: 'Profiles' }));
    const profiles = within(settings).getByRole('region', { name: 'Profiles' });

    const newProfile = within(profiles).getByRole('button', { name: /^New profile/ }) as HTMLButtonElement;
    expect(newProfile.disabled).toBe(true);
    expect(newProfile.getAttribute('title')).toBe('Close the task to switch profile.');
    expect((within(profiles).getByRole('button', { name: /^Delete/ }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(within(profiles).getByRole('radio', { name: /Personal/ }));
    expect((within(profiles).getByRole('button', { name: /^Delete/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('makes a new profile from the menu, then shows its setup screen', async () => {
    const { user, fake } = await renderBoard(twoProfiles());
    await user.click(profileButton('Work'));
    await user.click(within(profileList()).getByRole('button', { name: /^New profile/ }));
    const dialog = screen.getByRole('dialog', { name: 'New profile' });

    await user.type(within(dialog).getByLabelText('Name'), 'Side project{Enter}');

    expect(fake.api.createProfile).toHaveBeenCalledWith('Side project');
    expect(await screen.findByRole('heading', { name: 'Choose a board folder for Side project' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'New profile' })).toBeNull();
  });

  it('explains a name it cannot use, without sending it', async () => {
    const { user, fake } = await renderBoard(twoProfiles());
    await user.keyboard('{Control>}{Meta>}n{/Meta}{/Control}');
    const dialog = screen.getByRole('dialog', { name: 'New profile' });

    await user.type(within(dialog).getByLabelText('Name'), 'personal');
    await user.click(within(dialog).getByRole('button', { name: /^Create/ }));

    expect(within(dialog).getByRole('alert').textContent).toBe("There's already a profile called “Personal”.");
    expect(fake.api.createProfile).not.toHaveBeenCalled();
  });
});

describe('profiles on the setup and unavailable screens', () => {
  it('offers the profile list to go back from a profile with no board folder yet', async () => {
    const profiles: ProfileList = {
      profiles: [
        { id: 'home', name: 'Personal', boardPath: null },
        { id: 'default', name: 'Work', boardPath: '/vault/Board' },
      ],
      activeId: 'home',
    };
    const fake = createFakeMboard({
      appState: { kind: 'needsSetup' },
      profiles,
      profileTasks: { default: [WORK_TASK] },
    });
    fake.install();
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Choose a board folder for Personal' })).toBeTruthy();
    await user.keyboard('{Control>}{Meta>}2{/Meta}{/Control}');

    expect(fake.api.switchProfile).toHaveBeenCalledWith('default');
    expect(await screen.findByRole('searchbox', { name: 'Search tasks' })).toBeTruthy();
  });

  it('keeps the first-run screen as it was with only one profile', async () => {
    createFakeMboard({ appState: { kind: 'needsSetup' } }).install();
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Choose your board folder' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Board/ })).toBeNull();
  });

  it('offers the profile list when the board folder cannot be opened', async () => {
    createFakeMboard(
      twoProfiles({ appState: { kind: 'unavailable', path: '/vault/Board', reason: 'notFound' } }),
    ).install();
    render(<App />);
    expect(await screen.findByRole('heading', { name: "Can't open your board" })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Work/ })).toBeTruthy();
  });
});
