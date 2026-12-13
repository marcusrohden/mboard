import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { emptyAgentSessionActivity } from '../../domain';
import type { AgentChatSnapshot, AgentSession } from '../../shared/contract';
import { AGENTS_LAYOUT_STORAGE_KEY } from '../agent-sessions/use-agents-layout';
import { useDomEnvironment } from '../testing/dom-environment';
import { renderBoard } from '../testing/render-board';

useDomEnvironment();

const NOW = Date.parse('2026-12-13T09:00:00.000Z');
const KEY = '/Users/me/.claude:11111111-2222-3333-4444-555555555555';

const session: AgentSession = {
  key: KEY,
  label: 'mboard',
  state: 'working',
  activity: { ...emptyAgentSessionActivity(), model: 'claude-opus-5-5', contextTokens: 420_000 },
  subagents: [],
  record: {
    configDir: '/Users/me/.claude',
    pid: 4242,
    sessionId: '11111111-2222-3333-4444-555555555555',
    name: null,
    cwd: '/Users/me/Projects/mboard',
    status: 'busy',
    entrypoint: 'cli',
    procStart: null,
    startedAt: NOW - 60_000,
    statusUpdatedAt: NOW,
    hostSessionId: null,
    spare: false,
    alive: true,
  },
};

function chat(overrides: Partial<AgentChatSnapshot> = {}): AgentChatSnapshot {
  return {
    key: KEY,
    entries: [
      { kind: 'you', id: 'u1', text: 'fix the build', at: NOW },
      { kind: 'claude', id: 'a1', text: 'Looking at **it**.', at: NOW },
      { kind: 'tool', id: 'a2', name: 'Bash', summary: 'Run tests', at: NOW },
    ],
    status: 'idle',
    screen: null,
    handoff: null,
    continuedAs: null,
    notice: null,
    ...overrides,
  };
}

async function openChat(snapshot: AgentChatSnapshot = chat()) {
  window.localStorage.setItem(AGENTS_LAYOUT_STORAGE_KEY, 'cards');
  const rendered = await renderBoard({ agentSessions: { now: NOW, sessions: [session] }, agentChat: snapshot });
  await rendered.user.click(screen.getByRole('button', { name: /^Agents/ }));
  await rendered.user.click(await screen.findByRole('button', { name: 'Chat with mboard' }));
  const drawer = await screen.findByRole('complementary', { name: 'Chat with mboard' });
  await within(drawer).findByRole('list', { name: 'Conversation' });
  return { ...rendered, drawer: within(drawer) };
}

describe('the chat drawer', () => {
  it('shows the conversation, what the session is doing and its context use', async () => {
    const { drawer, fake } = await openChat();
    expect(fake.api.watchAgentChat).toHaveBeenCalledWith(KEY);
    expect(drawer.getByText('fix the build')).toBeTruthy();
    expect(drawer.getByText('it').tagName).toBe('STRONG');
    expect(drawer.getByText('Bash')).toBeTruthy();
    expect(drawer.getByText('Idle')).toBeTruthy();
    expect(drawer.getByText('42% context').getAttribute('data-high')).toBe('true');
  });

  it('sends a message on Enter, shows it as sending until the transcript has it, and keeps Shift+Enter for new lines', async () => {
    const { drawer, fake, user } = await openChat();
    const box = drawer.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'first line{Shift>}{Enter}{/Shift}second line{Enter}');
    expect(fake.api.sendAgentChat).toHaveBeenCalledWith(KEY, 'first line\nsecond line');
    expect(drawer.getByText('Sending…')).toBeTruthy();
    expect((box as HTMLTextAreaElement).value).toBe('');

    const entries = [...chat().entries, { kind: 'you' as const, id: 'u2', text: 'first line\nsecond line', at: NOW }];
    act(() => fake.pushAgentChat(chat({ entries })));
    await waitFor(() => expect(drawer.queryByText('Sending…')).toBeNull());
  });

  it('keeps what was typed and says why when a message can’t be sent', async () => {
    const { drawer, fake, user } = await openChat();
    fake.api.sendAgentChat.mockRejectedValueOnce(
      new Error('Claude is waiting at a prompt in the terminal. Answer it first.'),
    );
    await user.type(drawer.getByRole('textbox', { name: 'Message' }), 'hello{Enter}');
    expect(await screen.findByText('Claude is waiting at a prompt in the terminal. Answer it first.')).toBeTruthy();
    expect((drawer.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement).value).toBe('hello');
  });

  it('shows the terminal while Claude waits on a prompt, and answers with a key', async () => {
    const { drawer, fake, user } = await openChat(
      chat({ status: 'blocked', screen: 'Do you want to proceed?\n❯ 1. Yes' }),
    );
    expect(drawer.getByText(/Do you want to proceed\?/)).toBeTruthy();
    expect((drawer.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement).disabled).toBe(true);
    await user.click(drawer.getByRole('button', { name: 'Press 1' }));
    expect(fake.api.answerAgentChat).toHaveBeenCalledWith(KEY, ['1']);
  });

  it('stops Claude’s turn while it works', async () => {
    const { drawer, fake, user } = await openChat(chat({ status: 'working' }));
    await user.click(drawer.getByRole('button', { name: 'Stop turn' }));
    expect(fake.api.interruptAgentChat).toHaveBeenCalledWith(KEY);
  });

  it('hands off after asking, and follows the conversation to the fresh session', async () => {
    const { drawer, fake, user } = await openChat();
    await user.click(drawer.getByRole('button', { name: 'Hand off & clear' }));
    await user.click(
      within(await screen.findByRole('alertdialog', { name: 'Hand off and clear?' })).getByRole('button', {
        name: /^Hand off/,
      }),
    );
    expect(fake.api.commandAgentChat).toHaveBeenCalledWith(KEY, 'handoff');

    const next = '/Users/me/.claude:99999999-2222-3333-4444-555555555555';
    act(() => fake.pushAgentChat(chat({ continuedAs: next })));
    await waitFor(() => expect(fake.api.watchAgentChat).toHaveBeenLastCalledWith(next));
  });

  it('only shows a session that doesn’t run in Herdr', async () => {
    const { drawer } = await openChat(chat({ status: null }));
    expect(drawer.getByText(/doesn't run in Herdr, so mboard can only show it/)).toBeTruthy();
    expect(drawer.queryByRole('textbox', { name: 'Message' })).toBeNull();
    expect(drawer.queryByRole('button', { name: 'Hand off & clear' })).toBeNull();
  });

  it('closes, and stops following the conversation', async () => {
    const { drawer, fake, user } = await openChat();
    await user.click(drawer.getByRole('button', { name: 'Close chat' }));
    expect(screen.queryByRole('complementary', { name: 'Chat with mboard' })).toBeNull();
    expect(fake.api.unwatchAgentChat).toHaveBeenCalled();
  });
});
