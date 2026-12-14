import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { emptyAgentSessionActivity } from '../../domain';
import type { AgentChatSnapshot, AgentSession, AgentSessionsSnapshot } from '../../shared/contract';
import { useDomEnvironment } from '../testing/dom-environment';
import { renderBoard } from '../testing/render-board';
import { FORCE_STOP_AFTER_MS } from './use-agent-session-actions';
import { AGENTS_LAYOUT_STORAGE_KEY } from './use-agents-layout';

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

async function openAgentsView(snapshot: AgentSessionsSnapshot = SESSIONS, layout: 'city' | 'cards' = 'cards') {
  window.localStorage.setItem(AGENTS_LAYOUT_STORAGE_KEY, layout);
  const rendered = await renderBoard({ agentSessions: snapshot });
  await rendered.user.click(screen.getByRole('button', { name: /^Agents/ }));
  await screen.findAllByText(/Looking for agent sessions|No Claude Code sessions|Deploy the API/);
  return rendered;
}

const IDLE_CHAT: AgentChatSnapshot = {
  key: '',
  entries: [],
  status: 'idle',
  screen: null,
  handoff: null,
  continuedAs: null,
  isHerdrAnswering: true,
  unsentNote: null,
};

function card(name: string): HTMLElement {
  return screen.getByRole('article', { name: new RegExp(`^${name},`) });
}

describe('the Agents view', () => {
  it('replaces the board with a card for every session, its activity and its subagents, and hides search', async () => {
    const { fake } = await openAgentsView();

    expect(fake.api.watchAgentSessions).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^Agents/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('searchbox', { name: 'Search tasks' })).toBeNull();
    const deploy = within(card('Deploy the API'));
    expect(deploy.getByText('Working')).toBeTruthy();
    expect(deploy.getByText('Terminal')).toBeTruthy();
    expect(deploy.getByText('opus-5-5')).toBeTruthy();
    expect(deploy.getByText('up 1h 5m')).toBeTruthy();
    expect(deploy.getByText('pid 4242')).toBeTruthy();
    expect(deploy.getByText('~/Projects/api')).toBeTruthy();
    expect(deploy.getByText('12s ago')).toBeTruthy();
    expect(deploy.getByText('fix the build')).toBeTruthy();
    expect(within(deploy.getByRole('region', { name: 'Subagents' })).getByText('Find callers')).toBeTruthy();
  });

  it('says when an idle session is still waiting on background work', async () => {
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
    await user.click(screen.getByRole('button', { name: 'City' }));
    expect(
      within(screen.getByRole('list', { name: 'Agents in the city' })).getByRole('button', {
        name: 'Deploy the API, executing, waiting on background work',
      }),
    ).toBeTruthy();
  });

  it('shows the agents in the HQ room when asked, and remembers it', async () => {
    const { user } = await openAgentsView({
      now: NOW,
      containers: [],
      sessions: [session({ name: 'Deploy the API', pid: 2001 })],
    });
    await user.click(screen.getByRole('button', { name: 'HQ' }));
    expect(screen.getByRole('button', { name: 'HQ' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('region', { name: 'Agents HQ' })).toBeTruthy();
    expect(
      within(screen.getByRole('list', { name: 'Agents in the HQ' })).getByRole('button', { name: /^Deploy the API/ }),
    ).toBeTruthy();
    expect(window.localStorage.getItem(AGENTS_LAYOUT_STORAGE_KEY)).toBe('hq');

    await user.click(screen.getByRole('button', { name: 'City' }));
    expect(screen.getByRole('list', { name: 'Agents in the city' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'HQ' }));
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

  it('opens a session from its name and says where', async () => {
    const { fake, user } = await openAgentsView();
    await user.click(within(card('Deploy the API')).getByRole('button', { name: 'Deploy the API' }));
    expect(fake.api.openAgentSession).toHaveBeenCalledWith('/Users/me/.claude:Deploy the API');
    expect(await screen.findByText('Brought forward in Herdr.')).toBeTruthy();
  });

  it("shows main's reason when a session can't be opened", async () => {
    const { fake, user } = await openAgentsView();
    fake.api.openAgentSession.mockRejectedValueOnce(new Error("Process 4242 isn't running in a Herdr pane."));
    await user.click(within(card('Deploy the API')).getByRole('button', { name: 'Deploy the API' }));
    expect(await screen.findByText("Process 4242 isn't running in a Herdr pane.")).toBeTruthy();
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

describe('the agents city', () => {
  const cityEntry = (name: RegExp) =>
    within(screen.getByRole('list', { name: 'Agents in the city' })).getByRole('button', { name });

  it('shows the city first, and remembers Cards once chosen', async () => {
    const { user } = await openAgentsView(SESSIONS, 'city');
    window.localStorage.removeItem(AGENTS_LAYOUT_STORAGE_KEY);
    expect(screen.getByRole('region', { name: 'Agents city' })).toBeTruthy();
    expect(screen.queryByRole('article')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Cards' }));
    expect(card('Deploy the API')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Agents city' })).toBeNull();
    expect(window.localStorage.getItem(AGENTS_LAYOUT_STORAGE_KEY)).toBe('cards');
  });

  it('lists every agent and what it is doing for screen readers', async () => {
    await openAgentsView(SESSIONS, 'city');
    expect(cityEntry(/^Deploy the API, executing$/)).toBeTruthy();
    expect(cityEntry(/^Explore of Deploy the API, researching$/)).toBeTruthy();
    expect(cityEntry(/^Plan the release, idle$/)).toBeTruthy();
  });

  it("shows a session's card from the city, and stops it after asking", async () => {
    const { fake, user } = await openAgentsView(SESSIONS, 'city');
    await user.click(cityEntry(/^Deploy the API,/));
    const popover = screen.getByRole('dialog', { name: 'Deploy the API' });
    expect(within(popover).getByText('pid 4242')).toBeTruthy();

    await user.click(within(popover).getByRole('button', { name: 'Stop Deploy the API' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: /^Stop/ }));
    expect(fake.api.stopAgentSession).toHaveBeenCalledWith('/Users/me/.claude:Deploy the API', 4242, false);
  });

  it("shows a subagent's details without actions and its session's chat, closing each on Escape", async () => {
    const { user } = await openAgentsView(SESSIONS, 'city');
    await user.click(cityEntry(/^Explore of Deploy the API,/));
    const popover = screen.getByRole('dialog', { name: 'Explore of Deploy the API' });
    expect(within(popover).getByText('Find callers')).toBeTruthy();
    expect(within(popover).queryByRole('button')).toBeNull();
    expect(await screen.findByRole('complementary', { name: 'Chat with Deploy the API' })).toBeTruthy();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('complementary', { name: 'Chat with Deploy the API' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Explore of Deploy the API' })).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Explore of Deploy the API' })).toBeNull();
  });

  it('opens the chat on an agent clicked, ready to type to, and gives focus back to its entry', async () => {
    window.localStorage.setItem(AGENTS_LAYOUT_STORAGE_KEY, 'city');
    const { fake, user } = await renderBoard({ agentSessions: SESSIONS, agentChat: IDLE_CHAT });
    await user.click(screen.getByRole('button', { name: /^Agents/ }));
    const entry = await screen.findByRole('button', { name: /^Deploy the API,/ });
    await user.click(entry);
    expect(entry.getAttribute('aria-expanded')).toBe('true');
    expect(fake.api.watchAgentChat).toHaveBeenCalledWith('/Users/me/.claude:Deploy the API');
    const chat = within(await screen.findByRole('complementary', { name: 'Chat with Deploy the API' }));
    const replyBox = await chat.findByRole('textbox', { name: 'Message' });
    await waitFor(() => expect(document.activeElement).toBe(replyBox));

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('complementary', { name: 'Chat with Deploy the API' })).toBeNull();
    expect(document.activeElement).toBe(entry);
    await user.keyboard('{Escape}');
    expect(entry.getAttribute('aria-expanded')).toBe('false');
  });

  it("keeps the agent's card open while the person types in its chat, and switches the chat with the agent", async () => {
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
    expect(screen.getByRole('dialog', { name: 'Deploy the API' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /^Plan the release,/ }));
    const next = await screen.findByRole('complementary', { name: 'Chat with Plan the release' });
    const nextBox = await within(next).findByRole('textbox', { name: 'Message' });
    await waitFor(() => expect(document.activeElement).toBe(nextBox));
  });

  it('shows the In progress tasks, then the live agents, each in a box of its own, with the city straight under them', async () => {
    await openAgentsView(SESSIONS, 'city');
    const inProgress = screen.getByRole('region', { name: /^In progress/ });
    const liveAgents = screen.getByRole('region', { name: /^Live agents/ });
    expect(within(liveAgents).getByRole('list', { name: 'Agents in the city' })).toBeTruthy();
    expect(inProgress.compareDocumentPosition(liveAgents) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(liveAgents.textContent).toContain('2');
  });

  it('closes the card of a subagent once it is done', async () => {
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
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Explore of Deploy the API' })).toBeNull());
  });

  it('closes the card of a session that leaves', async () => {
    const { fake, user } = await openAgentsView(SESSIONS, 'city');
    await user.click(cityEntry(/^Deploy the API,/));
    act(() =>
      fake.pushAgentSessions({ now: NOW, containers: [], sessions: [session({ name: 'Brand new', pid: 7777 })] }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Deploy the API' })).toBeNull());
  });
});
