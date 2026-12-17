import { act, screen, waitFor, within } from '@testing-library/react';
import { viewPreferences } from '../view-preferences/view-preferences';
import { describe, expect, it, vi } from 'vitest';
import { emptyAgentSessionActivity } from '../../domain';
import type { AgentChatSnapshot, AgentSession, AgentSessionsSnapshot } from '../../shared/contract';
import { useDomEnvironment } from '../testing/dom-environment';
import { renderBoard } from '../testing/render-board';
import { OPEN_AGENT_RING } from './agent-layout';
import { INACTIVE_AFTER_STORAGE_KEY, INACTIVE_OPEN_STORAGE_KEY } from './inactive-after';
import { FORCE_STOP_AFTER_MS } from './use-agent-session-actions';
import { AGENTS_LAYOUT_STORAGE_KEY } from './use-agents-layout';
import { PROFILE_FILTER_KEY } from './use-profile-filter';

useDomEnvironment();

const NOW = Date.parse('2026-12-12T09:00:00.000Z');

function session(overrides: Partial<AgentSession> & { name: string; pid: number; entrypoint?: string }): AgentSession {
  const { name, pid, entrypoint = 'cli', ...rest } = overrides;
  return {
    key: `/Users/me/.claude:${name}`,
    label: name,
    state: 'working',
    activity: {
      ...emptyAgentSessionActivity(),
      lastTool: 'Bash',
      lastToolSummary: 'Run tests',
      lastPrompt: 'fix the build',
      model: 'claude-opus-5-5',
      lastEventAt: NOW - 12_000,
      toolCalls: 3,
    },
    projectFolder: null,
    systemPromptHint: null,
    herdrStatus: null,
    subagents: [],
    record: {
      configDir: '/Users/me/.claude',
      pid,
      sessionId: '11111111-2222-3333-4444-555555555555',
      name,
      cwd: '/Users/me/Projects/api',
      status: 'busy',
      entrypoint,
      procStart: 'Sat Dec 12 08:00:00 2026',
      startedAt: NOW - 65 * 60_000,
      statusUpdatedAt: NOW,
      hostSessionId: entrypoint === 'claude-desktop' ? 'local_c0a9deb8-c369-4578-bcd0-b917e58a477a' : null,
      spare: false,
      alive: true,
    },
    ...rest,
  };
}

const SESSIONS: AgentSessionsSnapshot = {
  now: NOW,
  containers: [],
  sessions: [
    session({
      name: 'Deploy the API',
      pid: 4242,
      subagents: [
        {
          id: 'abc',
          agentType: 'Explore',
          description: 'Find callers',
          model: null,
          background: false,
          state: 'running',
          updatedAt: NOW - 3000,
          activity: { ...emptyAgentSessionActivity(), lastTool: 'Grep', lastToolSummary: 'foo' },
        },
      ],
    }),
    session({ name: 'Plan the release', pid: 5151, entrypoint: 'claude-desktop', state: 'idle' }),
  ],
};

const PROFILES = [
  { id: 'default', name: 'Board', claudeConfigDir: '/Users/me/.claude', projects: {} },
  { id: 'work', name: 'Work', claudeConfigDir: '/Users/me/.claude-work', projects: {} },
];

async function openAgentsView(
  snapshot: AgentSessionsSnapshot = SESSIONS,
  layout: 'city' | 'hq' | 'cards' = 'cards',
  filter: string | null = null,
) {
  const rendered = await renderBoard({
    agentSessions: snapshot,
    agentStart: { profiles: PROFILES },
    viewPreferences: {
      [AGENTS_LAYOUT_STORAGE_KEY]: layout,
      ...(filter === null ? {} : { [PROFILE_FILTER_KEY]: filter }),
    },
  });
  await rendered.user.click(screen.getByRole('button', { name: /^Agents/ }));
  await screen.findAllByText(/Looking for agent sessions|No Claude Code sessions|No agents are running|Deploy the API/);
  return rendered;
}

const IDLE_CHAT: AgentChatSnapshot = {
  key: '',
  entries: [],
  status: 'idle',
  screen: null,
  overlay: null,
  fallback: null,
  handoff: null,
  continuedAs: null,
  isHerdrAnswering: true,
  unsentNote: null,
  questionHook: null,
};

function chooseLayout(user: { selectOptions: (element: Element, values: string) => Promise<void> }, label: string) {
  return user.selectOptions(screen.getByRole('combobox', { name: 'Show agents as' }), label);
}

function aboutAgent(name: string): Promise<HTMLElement> {
  return screen.findByRole('region', { name: `About ${name}` });
}

function card(name: string): HTMLElement {
  return screen.getByRole('article', { name: new RegExp(`^${name},`) });
}

/** The agent's card or row among the cards, not the copy of its card above its open chat. */
function listedCard(name: string): HTMLElement {
  const listed = screen
    .getAllByRole('article', { name: new RegExp(`^${name},`) })
    .find((article) => article.closest('aside') === null);
  if (listed === undefined) throw new Error(`No card for ${name} among the cards`);
  return listed;
}

describe('the Agents view', () => {
  it('replaces the board with a card for every session, its activity and its subagents, and hides search', async () => {
    const { fake } = await openAgentsView();

    expect(fake.api.watchAgentSessions).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^Agents/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('searchbox', { name: 'Search tasks' })).toBeNull();
    const deploy = within(card('Deploy the API'));
    expect(deploy.getByText('executing')).toBeTruthy();
    expect(deploy.getByText('Terminal')).toBeTruthy();
    expect(deploy.getByText('opus-5-5')).toBeTruthy();
    expect(deploy.getByText('up 1h 5m')).toBeTruthy();
    expect(deploy.getByText('pid 4242')).toBeTruthy();
    expect(deploy.getByText('~/Projects/api')).toBeTruthy();
    expect(deploy.getByText('12s ago')).toBeTruthy();
    expect(deploy.getByText('fix the build')).toBeTruthy();
    expect(within(deploy.getByRole('region', { name: 'Subagents' })).getByText('Find callers')).toBeTruthy();
  });

  it('shows an idle session left running work in the background as idle, with its work beside it', async () => {
    const { user } = await openAgentsView({
      now: NOW,
      containers: [],
      sessions: [
        session({
          name: 'Deploy the API',
          pid: 2001,
          state: 'idle',
          activity: {
            ...emptyAgentSessionActivity(),
            lastTool: 'Bash',
            backgroundTasks: [{ toolUseId: 'toolu_1', taskId: 'b1', outputPath: null, startedAt: 0 }],
          },
        }),
      ],
    });
    expect(within(card('Deploy the API')).getByText('1 task in background')).toBeTruthy();
    await chooseLayout(user, 'City');
    expect(
      within(screen.getByRole('list', { name: 'Agents in the city' })).getByRole('button', {
        name: 'Deploy the API, idle, waiting on background work',
      }),
    ).toBeTruthy();
  });

  it('shows the agents in the HQ room when asked, and remembers it', async () => {
    const { user, fake } = await openAgentsView({
      now: NOW,
      containers: [],
      sessions: [session({ name: 'Deploy the API', pid: 2001 })],
    });
    await chooseLayout(user, 'HQ');
    expect((screen.getByRole('combobox', { name: 'Show agents as' }) as HTMLSelectElement).value).toBe('hq');
    expect(screen.getByRole('region', { name: 'Agents HQ' })).toBeTruthy();
    expect(
      within(screen.getByRole('list', { name: 'Agents in the HQ' })).getByRole('button', { name: /^Deploy the API/ }),
    ).toBeTruthy();
    expect(viewPreferences.getItem(AGENTS_LAYOUT_STORAGE_KEY)).toBe('hq');
    await waitFor(() => expect(fake.viewPreferences()[AGENTS_LAYOUT_STORAGE_KEY]).toBe('hq'));

    await chooseLayout(user, 'City');
    expect(screen.getByRole('list', { name: 'Agents in the city' })).toBeTruthy();
    await chooseLayout(user, 'HQ');
    expect(screen.getByRole('list', { name: 'Agents in the HQ' })).toBeTruthy();
  });

  it('shows how much context each session has used, flagged past 30%', async () => {
    const usage = (contextTokens: number) => ({
      ...emptyAgentSessionActivity(),
      model: 'claude-opus-5-5',
      contextTokens,
    });
    await openAgentsView({
      now: NOW,
      containers: [],
      sessions: [
        session({ name: 'Deploy the API', pid: 2001, activity: usage(120_000) }),
        session({ name: 'Heavy', pid: 2002, activity: usage(450_000) }),
      ],
    });
    expect(within(card('Deploy the API')).getByText('12% context').getAttribute('data-high')).toBe('false');
    const heavy = within(card('Heavy')).getByText(/45% context/);
    expect(heavy.getAttribute('data-high')).toBe('true');
    expect(heavy.getAttribute('title')).toBe('Context is past 30% of the window');
  });

  it('follows the sessions main pushes', async () => {
    const { fake } = await openAgentsView();
    act(() =>
      fake.pushAgentSessions({ now: NOW, containers: [], sessions: [session({ name: 'Brand new', pid: 7777 })] }),
    );
    expect(await screen.findByRole('article', { name: /^Brand new,/ })).toBeTruthy();
    expect(screen.queryByRole('article', { name: /^Deploy the API,/ })).toBeNull();
  });

  it('says what it cannot show when nothing runs', async () => {
    await openAgentsView({ now: NOW, containers: [], sessions: [] });
    expect(await screen.findByText(/No Claude Code sessions are running on this Mac/)).toBeTruthy();
  });

  it('is turned on and off with ⇧⌘K, and keeps watching when it closes, for the Agents button’s dot', async () => {
    window.localStorage.setItem(AGENTS_LAYOUT_STORAGE_KEY, 'cards');
    const { fake, user } = await renderBoard({ agentSessions: SESSIONS });
    await user.keyboard('{Meta>}{Shift>}k{/Shift}{/Meta}');
    expect(await screen.findByRole('article', { name: /^Deploy the API,/ })).toBeTruthy();
    await user.keyboard('{Meta>}{Shift>}k{/Shift}{/Meta}');
    expect(await screen.findByRole('searchbox', { name: 'Search tasks' })).toBeTruthy();
    expect(fake.api.unwatchAgentSessions).not.toHaveBeenCalled();
  });

  it('stops watching while the window is hidden, and watches again when it shows', async () => {
    const { fake } = await openAgentsView();
    const setVisibility = (state: DocumentVisibilityState) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    try {
      const watchesBefore = fake.api.watchAgentSessions.mock.calls.length;
      act(() => setVisibility('hidden'));
      expect(fake.api.unwatchAgentSessions).toHaveBeenCalledOnce();
      act(() => setVisibility('visible'));
      expect(fake.api.watchAgentSessions.mock.calls.length).toBe(watchesBefore + 1);
    } finally {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    }
  });

  it('opens an agent’s chat from its name or anywhere on its card, but not from its controls or a selection', async () => {
    const { user } = await openAgentsView();
    const deploy = card('Deploy the API');
    await user.click(within(deploy).getByRole('button', { name: 'Chat with Deploy the API' }));
    expect(await screen.findByRole('complementary', { name: 'Chat with Deploy the API' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Close chat' }));

    await user.click(within(deploy).getByText('~/Projects/api'));
    expect(await screen.findByRole('complementary', { name: 'Chat with Deploy the API' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Close chat' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(within(deploy).getByRole('button', { name: 'Chat with Deploy the API' })),
    );

    await user.click(within(deploy).getByRole('button', { name: 'Stop Deploy the API' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('complementary', { name: 'Chat with Deploy the API' })).toBeNull();

    const elsewhere = screen.getByRole('heading', { name: /Live agents/ });
    const outside = vi
      .spyOn(window, 'getSelection')
      .mockReturnValue({ toString: () => 'Live', anchorNode: elsewhere.firstChild } as Selection);
    try {
      await user.click(within(deploy).getByText('~/Projects/api'));
      expect(await screen.findByRole('complementary', { name: 'Chat with Deploy the API' })).toBeTruthy();
      await user.click(screen.getByRole('button', { name: 'Close chat' }));
    } finally {
      outside.mockRestore();
    }

    const path = within(deploy).getByText('~/Projects/api');
    const selection = vi
      .spyOn(window, 'getSelection')
      .mockReturnValue({ toString: () => '~/Projects', anchorNode: path.firstChild } as Selection);
    try {
      await user.click(within(deploy).getByText('~/Projects/api'));
      expect(screen.queryByRole('complementary', { name: 'Chat with Deploy the API' })).toBeNull();
    } finally {
      selection.mockRestore();
    }
  });

  it('ignores Next Agent from the menu on the board', async () => {
    const { fake } = await renderBoard({ agentSessions: SESSIONS });
    act(() => fake.pressMenuShortcut('nextAgent'));
    expect(screen.queryByRole('complementary', { name: /^Chat with/ })).toBeNull();
  });

  it('takes Next Agent from the menu only with nothing open over the Agents view, once per press', async () => {
    const { user, fake } = await openAgentsView();
    await user.click(screen.getByRole('button', { name: 'Stop Deploy the API' }));
    await screen.findByRole('alertdialog', { name: 'Stop Deploy the API?' });
    act(() => fake.pressMenuShortcut('nextAgent'));
    expect(screen.queryByRole('complementary', { name: /^Chat with/ })).toBeNull();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

    act(() => {
      fake.pressMenuShortcut('nextAgent');
      fake.pressMenuShortcut('nextAgent');
    });
    expect(await screen.findByRole('complementary', { name: 'Chat with Deploy the API' })).toBeTruthy();
  });

  it('has no key of its own for each agent, and steps to the next with ⌘`, Next agent or the menu', async () => {
    const { user, fake } = await openAgentsView();
    expect(card('Plan the release').querySelector('kbd')).toBeNull();
    expect(
      within(card('Plan the release'))
        .getByRole('button', { name: 'Chat with Plan the release' })
        .getAttribute('aria-keyshortcuts'),
    ).toBeNull();
    const chatWith = (name: string) => screen.findByRole('complementary', { name: `Chat with ${name}` });

    await user.keyboard('{Meta>}2{/Meta}');
    expect(screen.queryByRole('complementary', { name: /^Chat with/ })).toBeNull();
    await user.keyboard('{Meta>}[Backquote]{/Meta}');
    expect(await chatWith('Deploy the API')).toBeTruthy();
    act(() => fake.pressMenuShortcut('nextAgent'));
    expect(await chatWith('Plan the release')).toBeTruthy();
    const next = screen.getByRole('button', { name: /^Next agent/ });
    expect(next.getAttribute('aria-keyshortcuts')).toBe('Meta+`');
    await user.click(next);
    expect(await chatWith('Deploy the API')).toBeTruthy();
  });

  it('marks the card or row of the agent whose chat is open, in that agent’s own colour, as the chat moves', async () => {
    const { user } = await openAgentsView();
    const isMarked = (name: string) => listedCard(name).getAttribute('aria-current') === 'true';
    const hueOf = (element: HTMLElement) => element.style.getPropertyValue('--agent-hue');
    expect(isMarked('Deploy the API') || isMarked('Plan the release')).toBe(false);

    await user.keyboard('{Meta>}[Backquote]{/Meta}');
    const deployChat = await screen.findByRole('complementary', { name: 'Chat with Deploy the API' });
    expect(isMarked('Deploy the API')).toBe(true);
    expect(isMarked('Plan the release')).toBe(false);
    expect(hueOf(listedCard('Deploy the API'))).not.toBe('');
    expect(hueOf(listedCard('Deploy the API'))).toBe(hueOf(deployChat));

    await user.keyboard('{Meta>}[Backquote]{/Meta}');
    const releaseChat = await screen.findByRole('complementary', { name: 'Chat with Plan the release' });
    expect(isMarked('Plan the release')).toBe(true);
    expect(isMarked('Deploy the API')).toBe(false);
    expect(hueOf(listedCard('Plan the release'))).toBe(hueOf(releaseChat));
    expect(hueOf(listedCard('Plan the release'))).not.toBe(hueOf(listedCard('Deploy the API')));

    await user.click(within(releaseChat).getByRole('button', { name: 'Close chat' }));
    await waitFor(() => expect(screen.queryByRole('complementary', { name: /^Chat with/ })).toBeNull());
    expect(isMarked('Deploy the API') || isMarked('Plan the release')).toBe(false);
    expect(hueOf(listedCard('Plan the release'))).toBe('');
  });

  it('keeps what was typed to an agent while another’s chat shows, and puts it back', async () => {
    window.localStorage.setItem(AGENTS_LAYOUT_STORAGE_KEY, 'cards');
    const { user } = await renderBoard({ agentSessions: SESSIONS, agentChat: IDLE_CHAT });
    await user.click(screen.getByRole('button', { name: /^Agents/ }));
    await screen.findByText('Deploy the API');
    await user.click(screen.getByRole('button', { name: 'Chat with Deploy the API' }));
    const first = await screen.findByRole('complementary', { name: 'Chat with Deploy the API' });
    await user.type(within(first).getByRole('textbox', { name: 'Message' }), 'half a thought');
    await user.click(screen.getByRole('button', { name: 'Chat with Plan the release' }));
    const second = await screen.findByRole('complementary', { name: 'Chat with Plan the release' });
    expect(
      (within(second).queryByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement | null)?.value ?? '',
    ).toBe('');
    await user.click(screen.getByRole('button', { name: 'Chat with Deploy the API' }));
    const back = await screen.findByRole('complementary', { name: 'Chat with Deploy the API' });
    expect((within(back).getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement).value).toBe(
      'half a thought',
    );
  });

  it('says what an agent is doing in its district’s words and colour, edged and dotted in that colour', async () => {
    await openAgentsView();
    const deploy = card('Deploy the API');
    expect(deploy.getAttribute('aria-label')).toBe('Deploy the API, executing');
    expect(within(deploy).getByText('executing')).toBeTruthy();
    expect(deploy.style.getPropertyValue('--stage-colour')).not.toBe('');
    expect(deploy.style.getPropertyValue('--agent-hue')).toBe('');
    expect(deploy.querySelector('[data-working="true"]')).not.toBeNull();
    expect(within(deploy).getByText('~/Projects/api')).toBeTruthy();
    expect(card('Plan the release').getAttribute('aria-label')).toBe('Plan the release, idle');
  });

  it('groups the cards by stage, waiting on the person first, with a bar and a count of each stage', async () => {
    const waiting = session({
      name: 'Tidy the list',
      pid: 6161,
      state: 'idle',
      activity: {
        ...emptyAgentSessionActivity(),
        lastTool: 'Bash',
        lastPrompt: 'tidy the list',
        latestReplyLine: 'Shall I add those three points to the client list?',
        toolCalls: 23,
      },
    });
    const asking = { ...waiting, record: { ...waiting.record, status: 'waiting' } };
    await openAgentsView({ ...SESSIONS, sessions: [...SESSIONS.sessions, asking] });

    const groups = screen
      .getAllByRole('region')
      .filter((region) => /, \d+$/.test(region.getAttribute('aria-label') ?? ''));
    expect(groups.map((group) => group.getAttribute('aria-label'))).toEqual([
      'Waiting on you, 1',
      'Executing, 1',
      'Idle, 1',
    ]);
    const legend = screen.getByRole('list', { name: 'Agents by stage' });
    expect(
      within(legend)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Waiting on you 1',
      'Executing 1',
      'Researching 0',
      'Planning 0',
      'Orchestrating 0',
      'Idle 1',
      'Not active 0',
    ]);
    const tidy = card('Tidy the list');
    expect(within(tidy).getByText('Shall I add those three points to the client list?')).toBeTruthy();
    expect(within(tidy).queryByText('tidy the list')).toBeNull();
    expect(within(card('Deploy the API')).getByText('fix the build')).toBeTruthy();
  });

  it('gives focus back to the agent’s name when its chat closes, though its card moved to another group', async () => {
    const [deploy] = SESSIONS.sessions;
    if (deploy === undefined) throw new Error('missing fixture');
    const asking = { ...deploy, record: { ...deploy.record, status: 'waiting' } };
    const { user, fake } = await openAgentsView({ ...SESSIONS, sessions: [asking] });
    await user.click(screen.getByRole('button', { name: 'Reply to Deploy the API' }));
    const chat = await screen.findByRole('complementary', { name: 'Chat with Deploy the API' });
    act(() => fake.pushAgentSessions({ ...SESSIONS, sessions: [deploy] }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Reply to Deploy the API' })).toBeNull());
    await user.click(within(chat).getByRole('button', { name: 'Close chat' }));
    expect(document.activeElement).toBe(
      within(card('Deploy the API')).getByRole('button', { name: 'Chat with Deploy the API' }),
    );
  });

  it('tags each agent with its profile, and shows one profile’s agents when the filter asks, remembered', async () => {
    const [deploy, plan] = SESSIONS.sessions;
    if (deploy === undefined || plan === undefined) throw new Error('missing fixture');
    const atWork = {
      ...plan,
      key: '/Users/me/.claude-work:plan',
      record: { ...plan.record, configDir: '/Users/me/.claude-work' },
    };
    const { fake, user } = await openAgentsView({ ...SESSIONS, sessions: [deploy, atWork] });
    await waitFor(() => expect(within(card('Deploy the API')).getByTitle('In the Board profile')).toBeTruthy());
    expect(within(card('Plan the release')).getByTitle('In the Work profile').textContent).toBe('Work');
    expect(screen.queryByRole('button', { name: /^Show hidden/ })).toBeNull();
    expect(within(card('Deploy the API')).queryByRole('button', { name: /^Hide/ })).toBeNull();

    const filter = screen.getByRole('combobox', { name: 'Show the agents of' });
    expect([...(filter as HTMLSelectElement).options].map((option) => option.text)).toEqual([
      'Show all',
      'Board',
      'Work',
    ]);
    await user.selectOptions(filter, 'Work');
    expect(screen.queryByRole('article', { name: /^Deploy the API,/ })).toBeNull();
    await waitFor(() => expect(fake.viewPreferences()[PROFILE_FILTER_KEY]).toBe('work'));

    await user.selectOptions(filter, 'Show all');
    expect(card('Deploy the API')).toBeTruthy();
  });

  it('says when the filter leaves no agents', async () => {
    await openAgentsView(SESSIONS, 'cards', 'work');
    expect(
      await screen.findByText(/No agents are running in Work\. Choose Show all to see the 2 running elsewhere\./),
    ).toBeTruthy();
    expect(screen.queryByRole('article', { name: /^Deploy the API,/ })).toBeNull();
  });

  it('shows every agent when the profile the filter kept is gone', async () => {
    await openAgentsView(SESSIONS, 'cards', 'gone');
    expect(await screen.findByRole('article', { name: /^Deploy the API,/ })).toBeTruthy();
    expect((screen.getByRole('combobox', { name: 'Show the agents of' }) as HTMLSelectElement).value).toBe('');
  });

  it('hints at the system prompt an agent started with in its details above the chat, not on its card', async () => {
    const [deploy, plan] = SESSIONS.sessions;
    if (deploy === undefined || plan === undefined) throw new Error('missing fixture');
    const prompted = { ...deploy, systemPromptHint: 'Use pnpm. Never push.' };
    const { user } = await openAgentsView({ ...SESSIONS, sessions: [prompted, plan] });
    expect(within(card('Deploy the API')).queryByText('Use pnpm. Never push.')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Chat with Deploy the API' }));
    const chat = await screen.findByRole('complementary', { name: 'Chat with Deploy the API' });
    expect(within(chat).getByText('Use pnpm. Never push.')).toBeTruthy();
    expect(within(chat).getByText('System prompt')).toBeTruthy();
  });

  it('opens the chat of an agent waiting on the person from Reply', async () => {
    const [deploy] = SESSIONS.sessions;
    if (deploy === undefined) throw new Error('missing fixture');
    const asking = { ...deploy, record: { ...deploy.record, status: 'waiting' } };
    const { user } = await openAgentsView({ ...SESSIONS, sessions: [asking] });
    expect(within(card('Deploy the API')).queryByRole('button', { name: 'Stop Deploy the API' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Reply to Deploy the API' }));
    expect(await screen.findByRole('complementary', { name: 'Chat with Deploy the API' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reply to Plan the release' })).toBeNull();
  });

  it('shows an idle agent on one line, with its uptime, tool calls and bin, opening its chat on a click', async () => {
    const { user } = await openAgentsView();
    const release = card('Plan the release');
    expect(release.textContent).toContain('up 1h 5m · 3 tool calls');
    expect(within(release).getByRole('button', { name: 'Stop Plan the release' })).toBeTruthy();
    expect(within(release).queryByText('fix the build')).toBeNull();
    await user.click(within(release).getByText('up 1h 5m · 3 tool calls'));
    expect(await screen.findByRole('complementary', { name: 'Chat with Plan the release' })).toBeTruthy();
  });

  it('shows the project Claude moved into on the card and when stopping, not the folder it started in', async () => {
    const [deploy] = SESSIONS.sessions;
    if (deploy === undefined) throw new Error('missing fixture');
    const moved = {
      ...deploy,
      projectFolder: '/Users/me/Projects/web',
      record: { ...deploy.record, cwd: '/Users/me/Projects' },
    };
    const { user } = await openAgentsView({ ...SESSIONS, sessions: [moved] });
    expect(within(card('Deploy the API')).getByText('~/Projects/web')).toBeTruthy();
    await user.click(within(card('Deploy the API')).getByRole('button', { name: 'Stop Deploy the API' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Stop Deploy the API?' });
    expect(dialog.textContent).toContain('Process 4242, in ~/Projects/web.');
  });

  it('says a stop closes the agent’s Herdr pane too, for one Herdr runs', async () => {
    const inHerdr = {
      ...SESSIONS,
      sessions: SESSIONS.sessions.map((each) => ({ ...each, herdrStatus: 'idle' as const })),
    };
    const { user } = await openAgentsView(inHerdr);
    await user.click(within(card('Deploy the API')).getByRole('button', { name: 'Stop Deploy the API' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Stop Deploy the API?' });
    expect(dialog.textContent).toContain('Its Herdr pane closes once it has, with anything still running in it.');
  });

  it('asks before stopping, then sends the pid it showed', async () => {
    const { fake, user } = await openAgentsView();
    await user.click(within(card('Deploy the API')).getByRole('button', { name: 'Stop Deploy the API' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Stop Deploy the API?' });
    expect(dialog.textContent).toContain('Process 4242, in ~/Projects/api.');

    await user.click(within(dialog).getByRole('button', { name: /^Stop/ }));
    expect(fake.api.stopAgentSession).toHaveBeenCalledWith('/Users/me/.claude:Deploy the API', 4242, false);
    expect(
      (within(card('Deploy the API')).getByRole('button', { name: 'Stopping…' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('warns that the Claude app may start its own sessions again', async () => {
    const { user } = await openAgentsView();
    await user.click(within(card('Plan the release')).getByRole('button', { name: 'Stop Plan the release' }));
    expect((await screen.findByRole('alertdialog')).textContent).toContain('The Claude app owns this process');
  });

  it('offers a force stop when the session is still running five seconds after SIGTERM', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { fake, user } = await openAgentsView();
      await user.click(within(card('Deploy the API')).getByRole('button', { name: 'Stop Deploy the API' }));
      await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: /^Stop/ }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(FORCE_STOP_AFTER_MS);
      });

      await user.click(within(card('Deploy the API')).getByRole('button', { name: 'Force stop Deploy the API' }));
      const dialog = await screen.findByRole('alertdialog', { name: 'Force stop Deploy the API?' });
      expect(dialog.textContent).toContain("Claude Code can't save or clean up");
      await user.click(within(dialog).getByRole('button', { name: /^Force stop/ }));
      expect(fake.api.stopAgentSession).toHaveBeenLastCalledWith('/Users/me/.claude:Deploy the API', 4242, true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows main's reason when a stop is refused, and offers Stop again", async () => {
    const { fake, user } = await openAgentsView();
    fake.api.stopAgentSession.mockRejectedValueOnce(new Error('That session has already ended.'));
    await user.click(within(card('Deploy the API')).getByRole('button', { name: 'Stop Deploy the API' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: /^Stop/ }));
    expect(await screen.findByText('That session has already ended.')).toBeTruthy();
    expect(
      (within(card('Deploy the API')).getByRole('button', { name: 'Stop Deploy the API' }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });
});

describe('agents not active', () => {
  const HOUR = 3_600_000;
  const started = session({ name: 'Old chore', pid: 6161 });
  const oldChore = {
    ...started,
    state: 'idle' as const,
    activity: { ...emptyAgentSessionActivity(), lastEventAt: NOW - 9 * HOUR, toolCalls: 2 },
    record: { ...started.record, status: 'idle', startedAt: NOW - 10 * HOUR },
  };
  const WITH_OLD_CHORE: AgentSessionsSnapshot = { ...SESSIONS, sessions: [...SESSIONS.sessions, oldChore] };
  const toggle = () => screen.getByRole('button', { name: /^not active/ });

  it('sit in a last group, closed until opened, which is remembered', async () => {
    const { user, fake } = await openAgentsView(WITH_OLD_CHORE);
    const groups = screen
      .getAllByRole('region')
      .filter((region) => /, \d+$/.test(region.getAttribute('aria-label') ?? ''));
    expect(groups.at(-1)?.getAttribute('aria-label')).toBe('Not active, 1');
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('article', { name: /^Old chore,/ })).toBeNull();
    expect(screen.getByRole('article', { name: 'Plan the release, idle' })).toBeTruthy();

    await user.click(toggle());
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(listedCard('Old chore').getAttribute('aria-label')).toBe('Old chore, not active');
    await waitFor(() => expect(fake.viewPreferences()[INACTIVE_OPEN_STORAGE_KEY]).toBe('true'));
  });

  it('keep their group open while one has its chat open, and are skipped by Next agent', async () => {
    const { user } = await openAgentsView(WITH_OLD_CHORE);
    await user.click(toggle());
    await user.click(within(listedCard('Old chore')).getByRole('button', { name: 'Chat with Old chore' }));
    const chat = await screen.findByRole('complementary', { name: 'Chat with Old chore' });
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(toggle().getAttribute('aria-disabled')).toBe('true');
    expect(toggle().getAttribute('aria-describedby')).not.toBeNull();
    await user.click(toggle());
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(listedCard('Old chore').getAttribute('aria-current')).toBe('true');

    await user.click(within(chat).getByRole('button', { name: 'Close chat' }));
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(
      within(listedCard('Old chore')).getByRole('button', { name: 'Chat with Old chore' }),
    );

    await user.keyboard('{Meta>}[Backquote]{/Meta}');
    expect(await screen.findByRole('complementary', { name: 'Chat with Deploy the API' })).toBeTruthy();
    await user.keyboard('{Meta>}[Backquote]{/Meta}');
    expect(await screen.findByRole('complementary', { name: 'Chat with Plan the release' })).toBeTruthy();
    await user.keyboard('{Meta>}[Backquote]{/Meta}');
    expect(await screen.findByRole('complementary', { name: 'Chat with Deploy the API' })).toBeTruthy();
  });

  it('leave Next agent nothing to step to when every agent is not active', async () => {
    const { user } = await renderBoard({
      agentSessions: { ...SESSIONS, sessions: [oldChore] },
      viewPreferences: { [AGENTS_LAYOUT_STORAGE_KEY]: 'cards' },
    });
    await user.click(screen.getByRole('button', { name: /^Agents/ }));
    await screen.findByRole('button', { name: /^not active/ });
    expect((screen.getByRole('button', { name: /^Next agent/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('stay idle when the limit is never', async () => {
    window.localStorage.setItem(INACTIVE_AFTER_STORAGE_KEY, 'never');
    await openAgentsView(WITH_OLD_CHORE);
    expect(screen.queryByRole('button', { name: /^not active/ })).toBeNull();
    expect(screen.getByRole('article', { name: 'Old chore, idle' })).toBeTruthy();
  });

  it('go to the pool in the city, named not active', async () => {
    await openAgentsView(WITH_OLD_CHORE, 'city');
    const list = within(screen.getByRole('list', { name: 'Agents in the city' }));
    expect(list.getByRole('button', { name: 'Old chore, not active' })).toBeTruthy();
    expect(list.getByRole('button', { name: /^Plan the release, idle/ })).toBeTruthy();
  });
});

describe.each(['cards', 'city', 'hq'] as const)('the open agent in the %s layout', (layout) => {
  const markedEntries = () =>
    [...document.querySelectorAll<HTMLElement>('[aria-current="true"]')].filter(
      (element) => element.closest('aside') === null,
    );
  const hueOf = (element: HTMLElement | undefined) => element?.style.getPropertyValue('--agent-hue');

  it('is the one entry marked and ringed in its own colour, following the chat as it moves and closes', async () => {
    const { user } = await openAgentsView(SESSIONS, layout);
    expect(markedEntries()).toEqual([]);

    await user.keyboard('{Meta>}[Backquote]{/Meta}');
    const deployChat = await screen.findByRole('complementary', { name: 'Chat with Deploy the API' });
    const [deploy, ...othersWithDeploy] = markedEntries();
    expect(othersWithDeploy).toEqual([]);
    expect(deploy?.getAttribute('aria-label')).toMatch(/^Deploy the API,/);
    expect(deploy?.classList.contains(OPEN_AGENT_RING)).toBe(true);
    expect(hueOf(deploy)).not.toBe('');
    expect(hueOf(deploy)).toBe(hueOf(deployChat));

    await user.keyboard('{Meta>}[Backquote]{/Meta}');
    const releaseChat = await screen.findByRole('complementary', { name: 'Chat with Plan the release' });
    const [release, ...othersWithRelease] = markedEntries();
    expect(othersWithRelease).toEqual([]);
    expect(release?.getAttribute('aria-label')).toMatch(/^Plan the release,/);
    expect(hueOf(release)).toBe(hueOf(releaseChat));
    expect(hueOf(release)).not.toBe(hueOf(deploy));

    await user.click(within(releaseChat).getByRole('button', { name: 'Close chat' }));
    await waitFor(() => expect(screen.queryByRole('complementary', { name: /^Chat with/ })).toBeNull());
    expect(markedEntries()).toEqual([]);
  });
});

describe('the agents city', () => {
  const cityEntry = (name: RegExp) =>
    within(screen.getByRole('list', { name: 'Agents in the city' })).getByRole('button', { name });

  it('shows the city first, and remembers Cards once chosen', async () => {
    const { user } = await openAgentsView(SESSIONS, 'city');
    window.localStorage.removeItem(AGENTS_LAYOUT_STORAGE_KEY);
    expect(screen.getByRole('region', { name: 'Agents city' })).toBeTruthy();
    expect(screen.queryByRole('article')).toBeNull();

    await chooseLayout(user, 'Cards');
    expect(card('Deploy the API')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Agents city' })).toBeNull();
    expect(viewPreferences.getItem(AGENTS_LAYOUT_STORAGE_KEY)).toBe('cards');
  });

  it('lists every agent and what it is doing for screen readers', async () => {
    await openAgentsView(SESSIONS, 'city');
    expect(cityEntry(/^Deploy the API, executing$/)).toBeTruthy();
    expect(cityEntry(/^Explore of Deploy the API, researching$/)).toBeTruthy();
    expect(cityEntry(/^Plan the release, idle$/)).toBeTruthy();
  });

  it("shows a session's details above its chat, with no popup over the city, and stops it after asking", async () => {
    const { fake, user } = await openAgentsView(SESSIONS, 'city');
    await user.click(cityEntry(/^Deploy the API,/));
    const details = await aboutAgent('Deploy the API');
    expect(screen.getByRole('complementary', { name: 'Chat with Deploy the API' }).contains(details)).toBe(true);
    expect(within(details).getByText('pid 4242')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(within(details).getByRole('button', { name: 'Stop Deploy the API' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: /^Stop/ }));
    expect(fake.api.stopAgentSession).toHaveBeenCalledWith('/Users/me/.claude:Deploy the API', 4242, false);
  });

  it("shows a subagent's details, then its session's, above the session's chat, and keeps it open on Escape", async () => {
    const { user } = await openAgentsView(SESSIONS, 'city');
    await user.click(cityEntry(/^Explore of Deploy the API,/));
    const details = await aboutAgent('Deploy the API');
    const subagent = within(details).getByRole('article', { name: 'Explore of Deploy the API' });
    expect(within(subagent).getByText('Find callers')).toBeTruthy();
    expect(within(subagent).queryByRole('button')).toBeNull();
    expect(within(details).getByRole('article', { name: /^Deploy the API,/ })).toBeTruthy();

    await user.keyboard('{Escape}');
    expect(screen.getByRole('complementary', { name: 'Chat with Deploy the API' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Close chat' }));
    expect(screen.queryByRole('complementary', { name: 'Chat with Deploy the API' })).toBeNull();
  });

  it("rings a subagent's own box while its chat is open, and its session's card once Cards are chosen", async () => {
    const { user } = await openAgentsView(SESSIONS, 'city');
    await user.click(cityEntry(/^Explore of Deploy the API,/));
    await screen.findByRole('complementary', { name: 'Chat with Deploy the API' });
    expect(cityEntry(/^Explore of Deploy the API,/).getAttribute('aria-current')).toBe('true');
    expect(cityEntry(/^Deploy the API,/).getAttribute('aria-current')).toBeNull();

    await chooseLayout(user, 'Cards');
    expect(listedCard('Deploy the API').getAttribute('aria-current')).toBe('true');
    expect(listedCard('Plan the release').getAttribute('aria-current')).toBeNull();
  });

  it('opens the chat on an agent clicked, ready to type to, and gives focus back to its entry', async () => {
    window.localStorage.setItem(AGENTS_LAYOUT_STORAGE_KEY, 'city');
    const { fake, user } = await renderBoard({ agentSessions: SESSIONS, agentChat: IDLE_CHAT });
    await user.click(screen.getByRole('button', { name: /^Agents/ }));
    const entry = await screen.findByRole('button', { name: /^Deploy the API,/ });
    await user.click(entry);
    expect(entry.getAttribute('aria-current')).toBe('true');
    expect(fake.api.watchAgentChat).toHaveBeenCalledWith('/Users/me/.claude:Deploy the API');
    const chat = within(await screen.findByRole('complementary', { name: 'Chat with Deploy the API' }));
    const replyBox = await chat.findByRole('textbox', { name: 'Message' });
    await waitFor(() => expect(document.activeElement).toBe(replyBox));

    await user.click(screen.getByRole('button', { name: 'Close chat' }));
    expect(screen.queryByRole('complementary', { name: 'Chat with Deploy the API' })).toBeNull();
    expect(document.activeElement).toBe(entry);
    expect(entry.getAttribute('aria-current')).toBeNull();
  });

  it("keeps the agent's details above its chat while the person types, and switches both with the agent", async () => {
    window.localStorage.setItem(AGENTS_LAYOUT_STORAGE_KEY, 'city');
    const { user } = await renderBoard({ agentSessions: SESSIONS, agentChat: IDLE_CHAT });
    await user.click(screen.getByRole('button', { name: /^Agents/ }));
    await user.click(await screen.findByRole('button', { name: /^Deploy the API,/ }));
    const replyBox = await within(
      await screen.findByRole('complementary', { name: 'Chat with Deploy the API' }),
    ).findByRole('textbox', { name: 'Message' });
    await user.click(replyBox);
    await user.type(replyBox, 'hello');
    expect((replyBox as HTMLTextAreaElement).value).toBe('hello');
    expect(await aboutAgent('Deploy the API')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /^Plan the release,/ }));
    const next = await screen.findByRole('complementary', { name: 'Chat with Plan the release' });
    const nextBox = await within(next).findByRole('textbox', { name: 'Message' });
    await waitFor(() => expect(document.activeElement).toBe(nextBox));
    expect(await aboutAgent('Plan the release')).toBeTruthy();
  });

  it('puts New agent and the choice of layout in the Live agents box', async () => {
    const { user } = await openAgentsView(SESSIONS, 'city');
    const liveAgents = within(screen.getByRole('region', { name: /^Live agents/ }));
    expect(liveAgents.getByRole('button', { name: /^New agent/ })).toBeTruthy();
    await user.selectOptions(liveAgents.getByRole('combobox', { name: 'Show agents as' }), 'Cards');
    expect(card('Deploy the API')).toBeTruthy();
    expect(
      within(screen.getByRole('region', { name: /^Live agents/ })).getByRole('combobox', { name: 'Show agents as' }),
    ).toBeTruthy();
  });

  it('shows the tasks, then the live agents, each in a box of its own, with the city straight under them', async () => {
    await openAgentsView(SESSIONS, 'city');
    const inProgress = screen.getByRole('region', { name: /^Tasks/ });
    const liveAgents = screen.getByRole('region', { name: /^Live agents/ });
    expect(within(liveAgents).getByRole('list', { name: 'Agents in the city' })).toBeTruthy();
    expect(inProgress.compareDocumentPosition(liveAgents) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(liveAgents.textContent).toContain('2');
  });

  it("drops a subagent's details once it is done, keeping its session's, which stays ringed", async () => {
    const { fake, user } = await openAgentsView(SESSIONS, 'city');
    await user.click(cityEntry(/^Explore of Deploy the API,/));
    const [deploy, plan] = SESSIONS.sessions;
    const subagent = deploy?.subagents[0];
    if (deploy === undefined || plan === undefined || subagent === undefined) throw new Error('fixture changed');
    act(() =>
      fake.pushAgentSessions({
        now: NOW,
        containers: [],
        sessions: [{ ...deploy, subagents: [{ ...subagent, state: 'done' }] }, plan],
      }),
    );
    await waitFor(() => expect(screen.queryByRole('article', { name: 'Explore of Deploy the API' })).toBeNull());
    expect(within(await aboutAgent('Deploy the API')).getByRole('article', { name: /^Deploy the API,/ })).toBeTruthy();
    expect(cityEntry(/^Deploy the API,/).getAttribute('aria-current')).toBe('true');

    await chooseLayout(user, 'Cards');
    expect(listedCard('Deploy the API').getAttribute('aria-current')).toBe('true');
  });

  it('drops the details of a session that leaves', async () => {
    const { fake, user } = await openAgentsView(SESSIONS, 'city');
    await user.click(cityEntry(/^Deploy the API,/));
    act(() =>
      fake.pushAgentSessions({ now: NOW, containers: [], sessions: [session({ name: 'Brand new', pid: 7777 })] }),
    );
    await waitFor(() => expect(screen.queryByRole('region', { name: 'About Deploy the API' })).toBeNull());
  });
});
