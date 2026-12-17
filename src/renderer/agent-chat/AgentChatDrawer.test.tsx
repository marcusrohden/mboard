import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { viewPreferences } from '../view-preferences/view-preferences';
import { describe, expect, it, vi } from 'vitest';
import { emptyAgentSessionActivity, terminalFallbackOf, terminalOverlayOf } from '../../domain';
import type { AgentChatSnapshot, AgentSession } from '../../shared/contract';
import { AGENTS_LAYOUT_STORAGE_KEY } from '../agent-sessions/use-agents-layout';
import { FALLBACK_PRESS_WAIT_MS, PENDING_MESSAGE_MS, SETTLED_QUESTION_MS } from './AgentChatDrawer';
import { CHAT_WATCH_RENEW_MS } from './use-agent-chat';
import { CHAT_WIDTH_STORAGE_KEY, DEFAULT_CHAT_WIDTH, MIN_CHAT_WIDTH } from './use-chat-width';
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
  projectFolder: null,
  systemPromptHint: null,
  herdrStatus: null,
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
    overlay: null,
    fallback: null,
    handoff: null,
    continuedAs: null,
    isHerdrAnswering: true,
    unsentNote: null,
    questionHook: 'on',
    ...overrides,
  };
}

async function openChat(snapshot: AgentChatSnapshot = chat()) {
  window.localStorage.setItem(AGENTS_LAYOUT_STORAGE_KEY, 'cards');
  const rendered = await renderBoard({
    agentSessions: { now: NOW, containers: [], sessions: [session] },
    agentChat: snapshot,
  });
  await rendered.user.click(screen.getByRole('button', { name: /^Agents/ }));
  await rendered.user.click(await screen.findByRole('button', { name: 'Chat with mboard' }));
  const drawer = await screen.findByRole('complementary', { name: 'Chat with mboard' });
  await within(drawer).findByRole('log', { name: 'Conversation' });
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
    expect(drawer.getByRole('region', { name: 'About mboard' }).textContent).not.toContain('% context');
    const meter = drawer.getByRole('meter', { name: 'Context used' });
    expect(meter.getAttribute('aria-valuenow')).toBe('42');
    expect(meter.getAttribute('aria-valuetext')).toBe('42% of the context window, high');
    const composer = drawer.getByRole('textbox', { name: 'Message' }).closest('form');
    expect(meter.compareDocumentPosition(composer as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      drawer.getByRole('log', { name: 'Conversation' }).compareDocumentPosition(meter) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('sends a message on Enter, shows it as sending until the transcript has it, and keeps Shift+Enter for new lines', async () => {
    const { drawer, fake, user } = await openChat();
    const box = drawer.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'first line{Shift>}{Enter}{/Shift}second line{Enter}');
    expect(fake.api.sendAgentChat).toHaveBeenCalledWith(KEY, 'first line\nsecond line');
    expect(drawer.getByText('Sending…')).toBeTruthy();
    expect((box as HTMLTextAreaElement).value).toBe('');

    const entries = [...chat().entries, { kind: 'you' as const, id: 'u2', text: 'first line second line', at: NOW }];
    act(() => fake.pushAgentChat(chat({ entries })));
    await waitFor(() => expect(drawer.queryByText('Sending…')).toBeNull());
  });

  it('stops showing a message as sending after a minute, when Claude has queued it', async () => {
    const { drawer, user } = await openChat(chat({ status: 'working' }));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await user.type(drawer.getByRole('textbox', { name: 'Message' }), 'also the docs{Enter}');
      expect(drawer.getByText('Sending…')).toBeTruthy();
      act(() => vi.advanceTimersByTime(PENDING_MESSAGE_MS));
      expect(drawer.queryByText('Sending…')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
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

  it('shows the terminal while Claude waits on a prompt, and answers with one key at a time', async () => {
    const { drawer, fake, user } = await openChat(
      chat({ status: 'blocked', screen: 'Do you want to proceed?\n❯ 1. Yes' }),
    );
    expect(drawer.getByText(/Do you want to proceed\?/)).toBeTruthy();
    let finish = (): void => undefined;
    fake.api.answerAgentChat.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    await user.click(drawer.getByRole('button', { name: 'Press 1' }));
    expect(fake.api.answerAgentChat).toHaveBeenCalledWith(KEY, ['1'], 'Do you want to proceed?\n❯ 1. Yes');
    expect((drawer.getByRole('button', { name: 'Press Enter' }) as HTMLButtonElement).disabled).toBe(true);
    act(() => finish());
    await waitFor(() =>
      expect((drawer.getByRole('button', { name: 'Press Enter' }) as HTMLButtonElement).disabled).toBe(false),
    );
  });

  describe('a screen mboard doesn’t recognise (ADR 0069)', () => {
    const VIM_SCREEN = ['fix the build', '~', '~', '"notes.txt" 1L, 14B'].join('\n');
    const showing = (isWorking = false, screen = VIM_SCREEN) =>
      chat({ fallback: terminalFallbackOf(screen, { isWorking, isPrompt: false }) });

    it('shows the terminal as it is, with a keypad and a box to type into it, against the screen shown', async () => {
      const { drawer, fake, user } = await openChat(showing());
      const terminal = within(drawer.getByRole('region', { name: 'Terminal' }));
      expect(terminal.getByText(/notes\.txt/)).toBeTruthy();
      const names = terminal
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label') ?? button.textContent);
      expect(names).toEqual([
        'Press Up',
        'Press Down',
        'Press Left',
        'Press Right',
        'Press Enter',
        'Press Esc',
        'Press Tab',
        'Press Space',
        'Press Backspace',
        'Type',
      ]);

      await user.click(terminal.getByRole('button', { name: 'Press Esc' }));
      await user.type(terminal.getByRole('textbox', { name: 'Type into the terminal' }), ':wq{Enter}');

      expect(fake.api.pressAgentTerminalKey).toHaveBeenCalledWith(KEY, 'esc', VIM_SCREEN);
      expect(fake.api.typeIntoAgentTerminal).toHaveBeenCalledWith(KEY, ':wq', VIM_SCREEN);
    });

    it('asks before sending a message, keeping it when the person says no and sending it when they say yes', async () => {
      const { drawer, fake, user } = await openChat(showing());
      const box = drawer.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
      expect(box.placeholder).toBe('The terminal shows something mboard doesn’t recognise. Sending asks first.');

      await user.type(box, 'carry on{Enter}');
      let dialog = await screen.findByRole('alertdialog', { name: 'Send anyway?' });
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(fake.api.sendAgentChat).not.toHaveBeenCalled();
      expect(box.value).toBe('carry on');

      await user.type(box, '{Enter}');
      dialog = await screen.findByRole('alertdialog', { name: 'Send anyway?' });
      await user.click(within(dialog).getByRole('button', { name: 'Send' }));
      expect(fake.api.sendAgentChat).toHaveBeenCalledWith(KEY, 'carry on');
      await waitFor(() => expect(box.value).toBe(''));
    });

    it('offers only moving and backing out, and no typing, while Claude works', async () => {
      const { drawer } = await openChat(showing(true));
      const terminal = within(drawer.getByRole('region', { name: 'Terminal' }));
      expect(terminal.getByText(/While Claude works, you can only move and back out here/)).toBeTruthy();
      expect(terminal.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual([
        'Press Up',
        'Press Down',
        'Press Left',
        'Press Right',
        'Press Esc',
      ]);
      expect(terminal.queryByRole('textbox', { name: 'Type into the terminal' })).toBeNull();
    });

    it.each([
      ['while Claude works', () => showing(true)],
      ['at a prompt', () => chat({ fallback: terminalFallbackOf(VIM_SCREEN, { isWorking: false, isPrompt: true }) })],
    ])('keeps the reply box from typing into it while it offers no Enter, %s', async (_when, snapshot) => {
      const { drawer } = await openChat(snapshot());
      const box = drawer.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
      expect(box.readOnly).toBe(true);
      expect(box.placeholder).toBe('Wait for what the terminal shows to close, or back out with Esc, to reply');
    });

    it('says to answer a prompt it doesn’t recognise in the terminal, offering only Esc', async () => {
      const { drawer } = await openChat(
        chat({ fallback: terminalFallbackOf(VIM_SCREEN, { isWorking: false, isPrompt: true }) }),
      );
      const terminal = within(drawer.getByRole('region', { name: 'Terminal' }));
      expect(terminal.getByText(/shows a prompt mboard doesn’t recognise/)).toBeTruthy();
      expect(terminal.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Press Esc']);
    });

    it('waits for the screen to change after a key before taking the next', async () => {
      const { drawer, fake, user } = await openChat(showing());
      const down = () => drawer.getByRole('button', { name: 'Press Down' }) as HTMLButtonElement;

      await user.click(down());
      expect(down().disabled).toBe(true);
      act(() => fake.pushAgentChat(showing(false, `${VIM_SCREEN}\n-- moved --`)));

      await waitFor(() => expect(down().disabled).toBe(false));
      expect(fake.api.pressAgentTerminalKey).toHaveBeenCalledTimes(1);
    });

    it('takes keys again after a moment when the screen doesn’t change', async () => {
      const { drawer, user } = await openChat(showing());
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        await user.click(drawer.getByRole('button', { name: 'Press Down' }));
        expect((drawer.getByRole('button', { name: 'Press Down' }) as HTMLButtonElement).disabled).toBe(true);
        act(() => vi.advanceTimersByTime(FALLBACK_PRESS_WAIT_MS));
        expect((drawer.getByRole('button', { name: 'Press Down' }) as HTMLButtonElement).disabled).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it('stops showing a message as sending once the terminal shows', async () => {
      const { drawer, fake, user } = await openChat();
      await user.type(drawer.getByRole('textbox', { name: 'Message' }), '/some-skill{Enter}');
      expect(drawer.getByText('Sending…')).toBeTruthy();

      act(() => fake.pushAgentChat(showing()));

      await waitFor(() => expect(drawer.queryByText('Sending…')).toBeNull());
    });

    it('keeps the reply box sending while it asks, so the message goes once', async () => {
      const { drawer, fake, user } = await openChat(showing());

      await user.type(drawer.getByRole('textbox', { name: 'Message' }), 'carry on{Enter}');
      const dialog = await screen.findByRole('alertdialog', { name: 'Send anyway?' });
      const replySend = drawer.getByRole('button', { name: 'Send', hidden: true }) as HTMLButtonElement;
      expect(replySend.disabled).toBe(true);
      await user.click(within(dialog).getByRole('button', { name: 'Send' }));

      await waitFor(() => expect(fake.api.sendAgentChat).toHaveBeenCalledTimes(1));
    });

    it('says a command is typed into what the terminal shows', async () => {
      const { drawer, user } = await openChat(showing());
      await user.click(drawer.getByRole('button', { name: 'Clear' }));
      const dialog = await screen.findByRole('alertdialog', { name: 'Clear the session?' });
      expect(within(dialog).getByText(/typed into whatever it shows/)).toBeTruthy();
    });
  });

  describe('a menu open in the terminal (ADR 0068)', () => {
    const RESUME_SCREEN = [
      '❯ /clear',
      '▔'.repeat(60),
      '  Resume session',
      '  ⌕ type to search',
      '  ❯ Career pathways ERD session 10',
      '  ↑/↓ to navigate · space to preview · enter to resume · ctrl+a to show all projects · esc to close',
    ].join('\n');
    const withMenu = () => chat({ overlay: terminalOverlayOf(RESUME_SCREEN) });

    it('shows the menu with a key for each hint, and presses the one clicked against the screen shown', async () => {
      const { drawer, fake, user } = await openChat(withMenu());
      const menu = within(drawer.getByRole('region', { name: 'Menu open in the terminal' }));
      expect(menu.getByText(/Resume session/)).toBeTruthy();
      expect(menu.queryByText(/▔/)).toBeNull();
      const names = menu
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label') ?? button.textContent);
      expect(names).toEqual([
        'Press Up: navigate',
        'Press Down: navigate',
        'Press Space: preview',
        'Press Enter: resume',
        'Press Ctrl+A: show all projects',
        'Press Esc: close',
        'Type',
      ]);

      await user.click(menu.getByRole('button', { name: 'Press Ctrl+A: show all projects' }));

      expect(fake.api.pressAgentTerminalKey).toHaveBeenCalledWith(KEY, 'ctrl+a', RESUME_SCREEN);
    });

    it('types a line into the menu, then empties the box', async () => {
      const { drawer, fake, user } = await openChat(withMenu());
      const box = drawer.getByRole('textbox', { name: 'Type into the terminal' }) as HTMLInputElement;

      await user.type(box, 'career{Enter}');

      expect(fake.api.typeIntoAgentTerminal).toHaveBeenCalledWith(KEY, 'career', RESUME_SCREEN);
      await waitFor(() => expect(box.value).toBe(''));
    });

    it('offers no typing in a menu without a search box', async () => {
      const model = ['▔'.repeat(60), '  Select model', '  ❯ 1. Opus', '  enter to confirm · esc to exit'].join('\n');
      const { drawer } = await openChat(chat({ overlay: terminalOverlayOf(model) }));
      expect(drawer.getByRole('region', { name: 'Menu open in the terminal' })).toBeTruthy();
      expect(drawer.queryByRole('textbox', { name: 'Type into the terminal' })).toBeNull();
    });

    it('keeps the reply box and the commands from typing into the menu', async () => {
      const { drawer } = await openChat(withMenu());
      const box = drawer.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
      expect(box.readOnly).toBe(true);
      expect(box.placeholder).toBe('Close the menu in the terminal to reply');
      expect((drawer.getByRole('button', { name: 'Clear' }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('stops showing a message as sending once it opened a menu', async () => {
      const { drawer, fake, user } = await openChat();
      await user.type(drawer.getByRole('textbox', { name: 'Message' }), '/resume{Enter}');
      expect(drawer.getByText('Sending…')).toBeTruthy();

      act(() => fake.pushAgentChat(withMenu()));

      await waitFor(() => expect(drawer.queryByText('Sending…')).toBeNull());
    });
  });

  it('offers to set up the question hook below the terminal, after asking, and says how it went', async () => {
    const blocked = chat({ status: 'blocked', screen: 'Which project?\n❯ 1. mboard', questionHook: 'off' });
    const { drawer, fake, user } = await openChat(blocked);
    await user.click(drawer.getByRole('button', { name: 'Show questions as cards…' }));
    await user.click(
      within(await screen.findByRole('alertdialog', { name: 'Show Claude’s questions as cards?' })).getByRole(
        'button',
        {
          name: /^Add the hook/,
        },
      ),
    );
    expect(fake.api.setUpQuestionHook).toHaveBeenCalledOnce();
    expect(await screen.findByText(/Claude’s questions will show as cards/)).toBeTruthy();
  });

  it('says which profiles got the question hook and why the others didn’t', async () => {
    const blocked = chat({ status: 'blocked', screen: 'Which project?\n❯ 1. mboard', questionHook: 'off' });
    const { drawer, fake, user } = await openChat(blocked);
    fake.api.setUpQuestionHook.mockResolvedValueOnce({
      added: ['/Users/me/.claude/settings.json'],
      failed: [{ file: '/Users/me/.claude-work/settings.json', reason: 'It isn’t valid JSON.' }],
    });
    await user.click(drawer.getByRole('button', { name: 'Show questions as cards…' }));
    await user.click(
      within(await screen.findByRole('alertdialog', { name: 'Show Claude’s questions as cards?' })).getByRole(
        'button',
        { name: /^Add the hook/ },
      ),
    );
    expect(
      await screen.findByText(
        'mboard couldn’t add the question hook to every profile. /Users/me/.claude-work/settings.json: It isn’t valid JSON. It was added to /Users/me/.claude/settings.json.',
      ),
    ).toBeTruthy();
  });

  it('offers no question hook set-up once it is on, and says why it can’t when settings can’t be read', async () => {
    const blocked = chat({ status: 'blocked', screen: 'Which project?\n❯ 1. mboard' });
    const { drawer, fake } = await openChat(blocked);
    expect(drawer.queryByRole('button', { name: 'Show questions as cards…' })).toBeNull();
    act(() => fake.pushAgentChat({ ...blocked, questionHook: 'unreadable' }));
    expect(await drawer.findByText(/doesn’t understand this profile’s settings.json/)).toBeTruthy();
    expect(drawer.queryByRole('button', { name: 'Show questions as cards…' })).toBeNull();
  });

  describe('with a question Claude asked on the screen', () => {
    const questionScreen = 'Which project?\n❯ 1. mboard\n  2. tribe\n  3. Type something else';
    const decline = { toolUseId: 'toolu_1', questionIndex: 0, choice: { kind: 'decline' } };
    const asking = chat({
      status: 'blocked',
      screen: questionScreen,
      entries: [
        { kind: 'you', id: 'u1', text: 'fix the build', at: NOW },
        {
          kind: 'question',
          id: 'q1',
          toolUseId: 'toolu_1',
          questions: [
            {
              header: 'Project',
              question: 'Which project?',
              options: [
                { label: 'mboard', description: null },
                { label: 'tribe', description: null },
              ],
              isMultiSelect: false,
            },
          ],
          answer: null,
          at: NOW,
        },
      ],
    });
    const isOpen = (): boolean => screen.queryByRole('complementary', { name: 'Chat with mboard' }) !== null;

    it('declines the question with Cancel, then moves focus to the reply box', async () => {
      const { drawer, fake, user } = await openChat(asking);
      await user.click(drawer.getByRole('button', { name: 'Cancel the question' }));
      expect(fake.api.answerAgentQuestion).toHaveBeenCalledWith(KEY, decline);
      await waitFor(() => expect(document.activeElement).toBe(drawer.getByRole('textbox', { name: 'Message' })));
      expect(fake.api.answerAgentChat).not.toHaveBeenCalled();
      expect(isOpen()).toBe(true);
    });

    it('declines on Esc, unless an answer is being typed, and does nothing on Esc once settled', async () => {
      const { drawer, fake, user } = await openChat(asking);
      await user.type(drawer.getByRole('textbox', { name: 'Your own answer' }), 'neither{Escape}');
      expect(fake.api.answerAgentQuestion).not.toHaveBeenCalled();
      await user.clear(drawer.getByRole('textbox', { name: 'Your own answer' }));
      await user.keyboard('{Escape}');
      expect(fake.api.answerAgentQuestion).toHaveBeenCalledWith(KEY, decline);
      expect(isOpen()).toBe(true);
      await waitFor(() =>
        expect((drawer.getByRole('button', { name: 'Cancel the question' }) as HTMLButtonElement).disabled).toBe(true),
      );
      await user.keyboard('{Escape}');
      expect(fake.api.answerAgentQuestion).toHaveBeenCalledOnce();
      expect(isOpen()).toBe(true);
    });

    it('settles a card once answered, so Esc then neither reaches the terminal nor closes the drawer', async () => {
      const { drawer, fake, user } = await openChat(asking);
      await user.click(drawer.getByRole('button', { name: 'mboard' }));
      await waitFor(() =>
        expect((drawer.getByRole('button', { name: 'Cancel the question' }) as HTMLButtonElement).disabled).toBe(true),
      );
      await user.keyboard('{Escape}');
      expect(fake.api.answerAgentQuestion).toHaveBeenCalledOnce();
      expect(isOpen()).toBe(true);
    });

    it('does nothing on Esc while an answer is under way', async () => {
      const { drawer, fake, user } = await openChat(asking);
      let finish = (): void => undefined;
      fake.api.answerAgentQuestion.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
      await user.click(drawer.getByRole('button', { name: 'mboard' }));
      drawer.getByRole('textbox', { name: 'Your own answer' }).focus();
      await user.keyboard('{Escape}');
      expect(fake.api.answerAgentQuestion).toHaveBeenCalledOnce();
      expect(isOpen()).toBe(true);
      act(() => finish());
    });

    it('does nothing on Esc held down, neither declining nor, once declined, closing', async () => {
      const { drawer, fake, user } = await openChat(asking);
      const ownAnswer = drawer.getByRole('textbox', { name: 'Your own answer' });
      fireEvent.keyDown(ownAnswer, { key: 'Escape', repeat: true });
      expect(fake.api.answerAgentQuestion).not.toHaveBeenCalled();
      expect(isOpen()).toBe(true);

      await user.click(drawer.getByRole('button', { name: 'Cancel the question' }));
      const box = drawer.getByRole('textbox', { name: 'Message' });
      await waitFor(() => expect(document.activeElement).toBe(box));
      fireEvent.keyDown(box, { key: 'Escape', repeat: true });
      expect(isOpen()).toBe(true);
      expect(fake.api.answerAgentQuestion).toHaveBeenCalledOnce();
    });

    it('settles a card only for a few seconds', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const { drawer, user } = await openChat(asking);
        const cancel = drawer.getByRole('button', { name: 'Cancel the question' }) as HTMLButtonElement;
        await user.click(cancel);
        await waitFor(() => expect(cancel.disabled).toBe(true));
        act(() => vi.advanceTimersByTime(SETTLED_QUESTION_MS));
        await waitFor(() => expect(cancel.disabled).toBe(false));
      } finally {
        vi.useRealTimers();
      }
    });

    it('settles only the question answered, so the next question of the same call can be answered at once', async () => {
      const two = {
        ...asking,
        entries: asking.entries.map((entry) =>
          entry.kind === 'question'
            ? {
                ...entry,
                questions: [
                  ...entry.questions,
                  {
                    header: 'Ship',
                    question: 'Ship it now?',
                    options: [
                      { label: 'Yes', description: null },
                      { label: 'No', description: null },
                    ],
                    isMultiSelect: false,
                  },
                ],
              }
            : entry,
        ),
      };
      const { drawer, fake, user } = await openChat(two);
      await user.click(drawer.getByRole('button', { name: 'mboard' }));
      await waitFor(() =>
        expect((drawer.getByRole('button', { name: 'Cancel the question' }) as HTMLButtonElement).disabled).toBe(true),
      );
      expect(document.activeElement).toBe(drawer.getByRole('region', { name: 'Which project?' }));
      act(() => fake.pushAgentChat({ ...two, screen: 'Ship it now?\n❯ 1. Yes\n  2. No\n  3. Type something else' }));
      await waitFor(() =>
        expect((drawer.getByRole('button', { name: 'Cancel the question' }) as HTMLButtonElement).disabled).toBe(false),
      );
    });

    describe('at the review step of two questions', () => {
      const reviewing = {
        ...asking,
        screen:
          '  Ask  Project ✔   Ship   Submit\n\n  Project:  mboard\n  Ship:     Not answered\n\n  ❯ 1. Submit answers\n    2. Cancel\n\n  ↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel',
        entries: asking.entries.map((entry) =>
          entry.kind === 'question'
            ? {
                ...entry,
                questions: [
                  ...entry.questions,
                  {
                    header: 'Ship',
                    question: 'Ship it now?',
                    options: [
                      { label: 'Yes', description: null },
                      { label: 'No', description: null },
                    ],
                    isMultiSelect: false,
                  },
                ],
              }
            : entry,
        ),
      };
      const reviewStep = { toolUseId: 'toolu_1', questionIndex: 2 };

      it('shows the answers as a card and submits them all, not through the terminal', async () => {
        const { drawer, fake, user } = await openChat(reviewing);
        const card = drawer.getByRole('region', { name: 'Submit your answers?' });
        expect(within(card).getByText('Which project?')).toBeTruthy();
        expect(within(card).getByText('mboard')).toBeTruthy();
        expect(within(card).getByText('Not answered')).toBeTruthy();
        await user.click(within(card).getByRole('button', { name: 'Submit answers' }));
        expect(within(card).getByText('1 of 2 answered')).toBeTruthy();
        expect(fake.api.answerAgentQuestion).toHaveBeenCalledWith(KEY, {
          ...reviewStep,
          choice: { kind: 'submit', answers: ['mboard', null] },
        });
        expect(fake.api.answerAgentChat).not.toHaveBeenCalled();
        await waitFor(() =>
          expect((within(card).getByRole('button', { name: 'Submit answers' }) as HTMLButtonElement).disabled).toBe(
            true,
          ),
        );
      });

      it('declines the call with Cancel or Esc, as the terminal’s Esc does, and keeps the terminal folded away', async () => {
        const { drawer, fake, user } = await openChat(reviewing);
        expect((drawer.getByText('Answer in the terminal').closest('details') as HTMLDetailsElement).open).toBe(false);
        await user.keyboard('{Escape}');
        expect(fake.api.answerAgentQuestion).toHaveBeenCalledWith(KEY, { ...reviewStep, choice: { kind: 'decline' } });
        expect(isOpen()).toBe(true);
        await waitFor(() => expect(document.activeElement).toBe(drawer.getByRole('textbox', { name: 'Message' })));
      });

      it('moves focus to the review card once the last answer is taken, where Esc does nothing while it settles', async () => {
        const lastQuestion = { ...reviewing, screen: 'Ship it now?\n❯ 1. Yes\n  2. No\n  3. Type something else' };
        const { drawer, fake, user } = await openChat(lastQuestion);
        await user.click(drawer.getByRole('button', { name: 'Yes' }));
        act(() => fake.pushAgentChat(reviewing));
        const card = await drawer.findByRole('region', { name: 'Submit your answers?' });
        await waitFor(() => expect(document.activeElement).toBe(card));
        await user.keyboard('{Escape}');
        expect(fake.api.answerAgentQuestion).toHaveBeenCalledOnce();
        expect(isOpen()).toBe(true);
      });

      it('declines from the review card on Esc once the last answer has settled', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
          const lastQuestion = { ...reviewing, screen: 'Ship it now?\n❯ 1. Yes\n  2. No\n  3. Type something else' };
          const { drawer, fake, user } = await openChat(lastQuestion);
          await user.click(drawer.getByRole('button', { name: 'Yes' }));
          act(() => fake.pushAgentChat(reviewing));
          const card = await drawer.findByRole('region', { name: 'Submit your answers?' });
          act(() => vi.advanceTimersByTime(SETTLED_QUESTION_MS));
          await waitFor(() => expect(document.activeElement).toBe(card));
          await user.keyboard('{Escape}');
          expect(fake.api.answerAgentQuestion).toHaveBeenLastCalledWith(KEY, {
            ...reviewStep,
            choice: { kind: 'decline' },
          });
          expect(isOpen()).toBe(true);
        } finally {
          vi.useRealTimers();
        }
      });

      it('leaves focus where it is when a call’s first card shows, so a stray Esc can’t decline it', async () => {
        const { drawer, fake } = await openChat({ ...asking, status: 'working', screen: null });
        (document.activeElement as HTMLElement | null)?.blur();
        act(() => fake.pushAgentChat(reviewing));
        await drawer.findByRole('region', { name: 'Submit your answers?' });
        expect(document.activeElement).toBe(document.body);
      });

      it('shows the terminal instead when its rows aren’t this call’s answers', async () => {
        const { drawer } = await openChat({
          ...reviewing,
          screen: '  Colour:  Red\n  Size:    Large\n\n  ❯ 1. Submit answers\n    2. Cancel',
        });
        expect(drawer.queryByRole('region', { name: 'Submit your answers?' })).toBeNull();
        expect(drawer.queryByText('Answer in the terminal')).toBeNull();
      });
    });

    it('gives focus back to the answer picked when main refuses it', async () => {
      const { drawer, fake, user } = await openChat(asking);
      fake.api.answerAgentQuestion.mockRejectedValueOnce(new Error('Claude isn’t waiting on that question any more.'));
      const option = drawer.getByRole('button', { name: 'mboard' });
      await user.click(option);
      expect(await screen.findByText('Claude isn’t waiting on that question any more.')).toBeTruthy();
      await waitFor(() => expect(document.activeElement).toBe(option));
    });

    it('leaves a prompt the card doesn’t show, such as a permission, and the drawer alone on Esc', async () => {
      const { fake, user } = await openChat({ ...asking, screen: 'Allow Bash: rm -rf build?\n❯ 1. Yes\n  2. No' });
      await user.keyboard('{Escape}');
      expect(fake.api.answerAgentQuestion).not.toHaveBeenCalled();
      expect(fake.api.answerAgentChat).not.toHaveBeenCalled();
      expect(isOpen()).toBe(true);
    });

    it('keeps the card when main refuses the decline, and says why', async () => {
      const { drawer, fake, user } = await openChat(asking);
      fake.api.answerAgentQuestion.mockRejectedValueOnce(new Error('Claude isn’t waiting on that question any more.'));
      await user.click(drawer.getByRole('button', { name: 'Cancel the question' }));
      expect(await screen.findByText('Claude isn’t waiting on that question any more.')).toBeTruthy();
      expect((drawer.getByRole('button', { name: 'Cancel the question' }) as HTMLButtonElement).disabled).toBe(false);
      expect(document.activeElement).not.toBe(drawer.getByRole('textbox', { name: 'Message' }));
    });
  });

  it('offers a digit for each row the prompt shows', async () => {
    const rows = [
      '❯ 1. PokeSwap',
      '    Personal/PokeSwap',
      '  2. PokeBinder',
      '  3. mboard',
      '  4. Surf',
      '  5. Type something else',
    ];
    const { drawer } = await openChat(
      chat({ status: 'blocked', screen: ['…the start scrolled off', ...rows].join('\n') }),
    );
    expect(drawer.getByRole('button', { name: 'Press 5' })).toBeTruthy();
    expect(drawer.queryByRole('button', { name: 'Press 6' })).toBeNull();
  });

  it('resizes from its left edge with the keys, remembers the width, and resets on a double click', async () => {
    const { drawer, user } = await openChat();
    const edge = drawer.getByRole('separator', { name: 'Resize chat' });
    expect(edge.getAttribute('aria-valuenow')).toBe(String(DEFAULT_CHAT_WIDTH));
    edge.focus();
    await user.keyboard('{ArrowLeft}{Shift>}{ArrowLeft}{/Shift}');
    expect(edge.getAttribute('aria-valuenow')).toBe(String(DEFAULT_CHAT_WIDTH + 16 + 64));
    expect(viewPreferences.getItem(CHAT_WIDTH_STORAGE_KEY)).toBe(String(DEFAULT_CHAT_WIDTH + 80));
    expect(screen.getByRole('complementary', { name: 'Chat with mboard' }).style.getPropertyValue('--chat-width')).toBe(
      `${DEFAULT_CHAT_WIDTH + 80}px`,
    );
    await user.keyboard('{Home}');
    expect(edge.getAttribute('aria-valuenow')).toBe(String(MIN_CHAT_WIDTH));
    await user.dblClick(edge);
    expect(edge.getAttribute('aria-valuenow')).toBe(String(DEFAULT_CHAT_WIDTH));
  });

  it('previews a drag from its left edge and remembers the width only when it ends', async () => {
    const { drawer } = await openChat();
    const edge = drawer.getByRole('separator', { name: 'Resize chat' });
    fireEvent.pointerDown(edge, { pointerId: 1, button: 0, clientX: 600 });
    fireEvent.pointerMove(edge, { pointerId: 1, clientX: 500 });
    expect(edge.getAttribute('aria-valuenow')).toBe(String(DEFAULT_CHAT_WIDTH + 100));
    expect(viewPreferences.getItem(CHAT_WIDTH_STORAGE_KEY)).toBeNull();
    expect(document.documentElement.hasAttribute('data-chat-resizing')).toBe(true);
    fireEvent.pointerUp(edge, { pointerId: 1, clientX: 500 });
    expect(viewPreferences.getItem(CHAT_WIDTH_STORAGE_KEY)).toBe(String(DEFAULT_CHAT_WIDTH + 100));
    expect(document.documentElement.hasAttribute('data-chat-resizing')).toBe(false);

    fireEvent.pointerDown(edge, { pointerId: 2, button: 0, clientX: 500 });
    fireEvent.pointerMove(edge, { pointerId: 2, clientX: 540 });
    fireEvent.lostPointerCapture(edge, { pointerId: 2 });
    expect(viewPreferences.getItem(CHAT_WIDTH_STORAGE_KEY)).toBe(String(DEFAULT_CHAT_WIDTH + 60));
    fireEvent.doubleClick(edge);
    expect(edge.getAttribute('aria-valuenow')).toBe(String(DEFAULT_CHAT_WIDTH + 60));
  });

  it('keeps the width within what a smaller window allows, and gives it back when the window grows', async () => {
    window.localStorage.setItem(CHAT_WIDTH_STORAGE_KEY, '700');
    const { drawer } = await openChat();
    const edge = drawer.getByRole('separator', { name: 'Resize chat' });
    const resizeTo = (width: number) =>
      act(() => {
        window.innerWidth = width;
        window.dispatchEvent(new Event('resize'));
      });
    const original = window.innerWidth;
    try {
      resizeTo(800);
      expect(edge.getAttribute('aria-valuenow')).toBe('560');
      expect(edge.getAttribute('aria-valuemax')).toBe('560');
      resizeTo(1_400);
      expect(edge.getAttribute('aria-valuenow')).toBe('700');
    } finally {
      resizeTo(original);
    }
  });

  it('stops Claude’s turn from beside the reply box while it works, once at a time', async () => {
    const { drawer, fake, user } = await openChat(chat({ status: 'working' }));
    let finish = (): void => undefined;
    fake.api.interruptAgentChat.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    const stop = drawer.getByRole('button', { name: 'Stop Claude’s turn' }) as HTMLButtonElement;
    expect(stop.closest('form')).toBe(drawer.getByRole('textbox', { name: 'Message' }).closest('form'));
    await user.click(stop);
    expect(fake.api.interruptAgentChat).toHaveBeenCalledWith(KEY);
    expect(stop.disabled).toBe(true);
    act(() => finish());
    await waitFor(() => expect(stop.disabled).toBe(false));
  });

  it('sends a message or clears while Claude waits, saying Esc declines what it asked first', async () => {
    const { drawer, fake, user } = await openChat(
      chat({ status: 'blocked', screen: 'Do you want to proceed?\n❯ 1. Yes' }),
    );
    const box = drawer.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
    expect(box.readOnly).toBe(false);
    expect(box.placeholder).toBe('Sending declines what Claude asked first. Answer above to reply to it.');
    await user.type(box, 'do this instead{Enter}');
    expect(fake.api.sendAgentChat).toHaveBeenCalledWith(KEY, 'do this instead');

    await user.click(drawer.getByRole('button', { name: 'Clear' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Clear the session?' });
    expect(within(dialog).getByText(/presses Esc first, declining what it asked/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Clear' }));
    expect(fake.api.commandAgentChat).toHaveBeenCalledWith(KEY, 'clear');
  });

  it('hands off after asking, and follows the conversation to the fresh session', async () => {
    const { drawer, fake, user } = await openChat();
    await user.click(drawer.getByRole('button', { name: 'Hand off & clear' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Hand off and clear?' });
    expect(within(dialog).queryByText(/presses Esc first/)).toBeNull();
    await user.click(
      within(dialog).getByRole('button', {
        name: /^Hand off/,
      }),
    );
    expect(fake.api.commandAgentChat).toHaveBeenCalledWith(KEY, 'handoff');
    await waitFor(() => expect(document.activeElement).toBe(drawer.getByRole('heading', { name: 'mboard' })));

    const next = '/Users/me/.claude:99999999-2222-3333-4444-555555555555';
    act(() => fake.pushAgentChat(chat({ continuedAs: next })));
    await waitFor(() => expect(fake.api.watchAgentChat).toHaveBeenLastCalledWith(next));
  });

  it('opens the session’s skills and commands on a slash, and puts the one picked in the box', async () => {
    const { drawer, fake, user } = await openChat();
    fake.api.listAgentChatCommands.mockResolvedValue([
      { name: 'code-review', kind: 'skill', description: 'Review the branch', argumentHint: '<base>' },
      { name: 'grilling', kind: 'skill', description: 'Grill me', argumentHint: null },
      { name: 'review', kind: 'command', description: null, argumentHint: null },
      { name: 'review-pr', kind: 'command', description: null, argumentHint: null },
    ]);
    const box = drawer.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
    await user.type(box, '/rev');
    const list = await drawer.findByRole('listbox', { name: 'Skills and commands' });
    expect(fake.api.listAgentChatCommands).toHaveBeenCalledWith(KEY);
    expect(
      within(list)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['/review', '/review-pr', '/code-review <base>Review the branch']);
    expect(box.getAttribute('aria-activedescendant')).toBe(within(list).getAllByRole('option')[0]?.id);

    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(box.value).toBe('/code-review ');
    expect(drawer.queryByRole('listbox')).toBeNull();
    expect(fake.api.sendAgentChat).not.toHaveBeenCalled();

    await user.clear(box);
    await user.type(box, '/review{ArrowDown}{Enter}');
    expect(box.value).toBe('/review-pr ');
    expect(fake.api.sendAgentChat).not.toHaveBeenCalled();
    await user.clear(box);
    await user.type(box, '/review{Enter}');
    expect(fake.api.sendAgentChat).toHaveBeenCalledWith(KEY, '/review');

    await user.type(box, '/g');
    await user.click(await drawer.findByRole('option', { name: /grilling/ }));
    expect(box.value).toBe('/grilling ');
    expect(document.activeElement).toBe(box);
  });

  it('closes the picker on Esc, and sends a slash message as typed', async () => {
    const { drawer, fake, user } = await openChat();
    fake.api.listAgentChatCommands.mockResolvedValue([]);
    const box = drawer.getByRole('textbox', { name: 'Message' });
    await user.type(box, '/zz');
    expect(await drawer.findByText('No skill or command matches.')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(drawer.queryByText('No skill or command matches.')).toBeNull();
    await user.type(box, ' now{Enter}');
    expect(fake.api.sendAgentChat).toHaveBeenCalledWith(KEY, '/zz now');
  });

  it('keeps the newer picture when a renewed watch answers after a push', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { drawer, fake } = await openChat(chat({ status: 'working' }));
      let answerLate = (): void => undefined;
      fake.api.watchAgentChat.mockImplementationOnce(
        (key: string) =>
          new Promise<AgentChatSnapshot>((resolve) => {
            answerLate = () => resolve(chat({ key, status: 'working' }));
          }),
      );
      act(() => vi.advanceTimersByTime(CHAT_WATCH_RENEW_MS));
      act(() => fake.pushAgentChat(chat({ status: 'idle' })));
      await act(async () => answerLate());
      expect(drawer.getByText('Idle', { selector: '[data-status]' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps Stop in place, disabled, once Claude stops working', async () => {
    const { drawer, fake } = await openChat(chat({ status: 'working' }));
    act(() => fake.pushAgentChat(chat({ status: 'idle' })));
    await waitFor(() =>
      expect((drawer.getByRole('button', { name: 'Stop Claude’s turn' }) as HTMLButtonElement).disabled).toBe(true),
    );
  });

  it('disables the session commands while a handoff runs', async () => {
    const { drawer } = await openChat(chat({ handoff: 'writing' }));
    expect((drawer.getByRole('button', { name: 'Compact' }) as HTMLButtonElement).disabled).toBe(true);
    expect(drawer.getByRole('status', { name: '' }).textContent).toContain('writing its handoff note');
  });

  it('offers a handoff note that didn’t reach the fresh session, to send by hand', async () => {
    const { drawer, user } = await openChat(chat({ unsentNote: 'Here is the handoff note… carry on.' }));
    await user.click(drawer.getByRole('button', { name: 'Put the note in the reply box' }));
    expect((drawer.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement).value).toBe(
      'Here is the handoff note… carry on.',
    );
  });

  it('keeps what was typed while Herdr isn’t answering', async () => {
    const { drawer, fake, user } = await openChat();
    await user.type(drawer.getByRole('textbox', { name: 'Message' }), 'half written');
    act(() => fake.pushAgentChat(chat({ status: null, isHerdrAnswering: false })));
    expect(await drawer.findByText(/Herdr isn't answering/)).toBeTruthy();
    expect((drawer.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement).value).toBe('half written');
  });

  it('shows what main says about a handoff, wherever the person is', async () => {
    const { fake } = await openChat();
    act(() => fake.pushAgentChatNotice('The handoff was stopped, and nothing was cleared.'));
    expect(await screen.findByText('The handoff was stopped, and nothing was cleared.')).toBeTruthy();
  });

  it('says so when the session can’t be followed', async () => {
    window.localStorage.setItem(AGENTS_LAYOUT_STORAGE_KEY, 'cards');
    const rendered = await renderBoard({
      agentSessions: { now: NOW, containers: [], sessions: [session] },
      agentChat: chat(),
    });
    rendered.fake.api.watchAgentChat.mockRejectedValue(new Error('That session has ended.'));
    await rendered.user.click(screen.getByRole('button', { name: /^Agents/ }));
    await rendered.user.click(await screen.findByRole('button', { name: 'Chat with mboard' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'That session has ended.');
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

  it('puts focus in the reply box when it opens, stays open on Esc, and gives focus back to the agent’s name on ✕', async () => {
    const { drawer, user } = await openChat();
    await waitFor(() => expect(document.activeElement).toBe(drawer.getByRole('textbox', { name: 'Message' })));
    await user.type(drawer.getByRole('textbox', { name: 'Message' }), 'draft{Escape}');
    expect(screen.getByRole('complementary', { name: 'Chat with mboard' })).toBeTruthy();
    expect(fireEvent.keyDown(drawer.getByRole('textbox', { name: 'Message' }), { key: 'Escape' })).toBe(false);
    await user.clear(drawer.getByRole('textbox', { name: 'Message' }));
    await user.keyboard('{Escape}');
    drawer.getByRole('heading', { name: 'mboard' }).focus();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('complementary', { name: 'Chat with mboard' })).toBeTruthy();
    await user.click(drawer.getByRole('button', { name: 'Close chat' }));
    expect(screen.queryByRole('complementary', { name: 'Chat with mboard' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Chat with mboard' }));
  });

  it('focuses its title when the session has no reply box, as one that does not run in Herdr', async () => {
    const { drawer } = await openChat(chat({ status: null }));
    expect(drawer.queryByRole('textbox', { name: 'Message' })).toBeNull();
    expect(document.activeElement).toBe(drawer.getByRole('heading', { name: 'mboard' }));
  });

  it('starts with an empty reply box when it moves to another session, catching focus that fell out', async () => {
    const { drawer, fake, user } = await openChat();
    await user.type(drawer.getByRole('textbox', { name: 'Message' }), 'half written');
    const next = '/Users/me/.claude:99999999-2222-3333-4444-555555555555';
    act(() => fake.pushAgentChat(chat({ continuedAs: next })));
    await waitFor(() => expect(fake.api.watchAgentChat).toHaveBeenLastCalledWith(next));
    const box = (await screen.findByRole('textbox', { name: 'Message' })) as HTMLTextAreaElement;
    expect(box.value).toBe('');
    expect(document.activeElement?.tagName).toBe('H2');
  });

  it('answers a question that takes several answers with the ones ticked, Next off until one is', async () => {
    const asking = chat({
      status: 'blocked',
      screen:
        'Which fruits?\n❯ 1. [ ] Apple\n  2. [ ] Banana\n  3. [ ] Cherry\n  4. [ ] Type something else\n     Next\n\n↑/↓ to navigate · space to toggle · esc to cancel',
      entries: [
        {
          kind: 'question',
          id: 'q1',
          toolUseId: 'toolu_1',
          questions: [
            {
              header: 'Fruits',
              question: 'Which fruits?',
              options: [
                { label: 'Apple', description: 'Crunchy' },
                { label: 'Banana', description: null },
                { label: 'Cherry', description: null },
              ],
              isMultiSelect: true,
            },
            {
              header: 'Size',
              question: 'Which size?',
              options: [{ label: 'Small', description: null }],
              isMultiSelect: false,
            },
          ],
          answer: null,
          at: NOW,
        },
      ],
    });
    const { drawer, fake, user } = await openChat(asking);
    const next = drawer.getByRole('button', { name: 'Next' }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    expect(drawer.queryByRole('textbox', { name: 'Your own answer' })).toBeNull();
    expect((drawer.getByText('Answer in the terminal').closest('details') as HTMLDetailsElement).open).toBe(false);
    await user.click(drawer.getByRole('checkbox', { name: /Cherry/ }));
    await user.click(drawer.getByRole('checkbox', { name: /Apple/ }));
    await user.click(next);
    expect(fake.api.answerAgentQuestion).toHaveBeenCalledWith(KEY, {
      toolUseId: 'toolu_1',
      questionIndex: 0,
      choice: { kind: 'options', indexes: [0, 2] },
    });
  });

  it('declines with Esc from a focused tick box, and lists the answers for the terminal where it can’t read the ticks', async () => {
    const question = {
      header: 'Fruits',
      question: 'Which fruits?',
      options: [
        { label: 'Apple', description: null },
        { label: 'Banana', description: null },
      ],
      isMultiSelect: true,
    };
    const asking = (screenText: string) =>
      chat({
        status: 'blocked',
        screen: screenText,
        entries: [{ kind: 'question', id: 'q1', toolUseId: 'toolu_1', questions: [question], answer: null, at: NOW }],
      });
    const readable =
      'Which fruits?\n❯ 1. [ ] Apple\n  2. [ ] Banana\n  3. [ ] Type something else\n     Submit\n\n↑/↓ to navigate · space to toggle · esc to cancel';
    const { drawer, fake, user } = await openChat(asking(readable));
    expect(drawer.getByRole('button', { name: 'Submit' })).toBeTruthy();
    await user.click(drawer.getByRole('checkbox', { name: /Apple/ }));
    await user.keyboard('{Escape}');
    expect(fake.api.answerAgentQuestion).toHaveBeenCalledWith(KEY, {
      toolUseId: 'toolu_1',
      questionIndex: 0,
      choice: { kind: 'decline' },
    });
  });

  it('lists the answers of a question that takes several for the terminal keys when it can’t read the ticks', async () => {
    const unreadable = chat({
      status: 'blocked',
      screen: 'Which fruits?\n❯ 1. [ ] Apple\n  2. [ ] Banana\n  3. [ ] Type something else',
      entries: [
        {
          kind: 'question',
          id: 'q1',
          toolUseId: 'toolu_1',
          questions: [
            {
              header: 'Fruits',
              question: 'Which fruits?',
              options: [
                { label: 'Apple', description: null },
                { label: 'Banana', description: null },
              ],
              isMultiSelect: true,
            },
          ],
          answer: null,
          at: NOW,
        },
      ],
    });
    const { drawer } = await openChat(unreadable);
    expect(drawer.queryByRole('checkbox')).toBeNull();
    expect(drawer.getByText(/tick them with the terminal keys below/)).toBeTruthy();
    expect((drawer.getByText('Answer in the terminal').closest('details') as HTMLDetailsElement).open).toBe(true);
  });
});
