import { appendFile, writeFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  openQuestionsOf,
  type AgentChatSnapshot,
  type AskedQuestion,
  type QuestionChoice,
  type QuestionHookStatus,
  type AgentSessionRecord,
  type HerdrAgentStatus,
} from '../../domain';
import { HERDR_TIMED_OUT, HerdrCommandError, HerdrNotFoundError } from '../agent-sessions/herdr';
import { createClaudeConfig, prompt, type ClaudeConfigFixture } from '../test-support/claude-config';
import { AgentChatService, ChatMessage, type AgentChatServiceOptions } from './agent-chat-service';
import { HANDOFF_PROMPT, HandoffMessage, continuationPrompt } from './handoffs';
import type { HerdrAgent } from './herdr-agents';

const SESSION_ID = '11111111-2222-3333-4444-555555555555';
const NEXT_SESSION_ID = '99999999-2222-3333-4444-555555555555';
const CLEAR_TIMEOUT_MS = 5000;

let config: ClaudeConfigFixture;
let elapsed: number;
let transcript: string;

beforeEach(async () => {
  config = await createClaudeConfig();
  elapsed = 0;
  transcript = await config.writeTranscript(SESSION_ID, [prompt('build the thing')]);
});

afterEach(() => config.remove());

const line = (entry: unknown) => `${JSON.stringify(entry)}\n`;

const reply = (text: string, stopReason: string | null = 'end_turn') => ({
  type: 'assistant',
  uuid: `a-${text}`,
  timestamp: new Date().toISOString(),
  message: { model: 'claude-opus-5-5', stop_reason: stopReason, content: [{ type: 'text', text }] },
});

/**
 * A Herdr with one pane running the session. What it is asked to type is recorded and, like Claude Code, written to
 * the transcript as a paste; what it is asked to press is recorded. Any command can be made to fail.
 */
function fakeHerdr(status: HerdrAgentStatus = 'idle') {
  const pane: HerdrAgent = { paneId: 'w1:p1', status, sessionId: SESSION_ID };
  const typed: string[] = [];
  const pressed: string[][] = [];
  const calls = { list: 0, get: 0 };
  const terminal: { screen?: string; onKeys?: (keys: readonly string[]) => void } = {};
  const screenNow = (): string => terminal.screen ?? (pane.status === 'blocked' ? PERMISSION_SCREEN : IDLE_SCREEN);
  const failures: Partial<Record<'prompt' | 'get' | 'list' | 'sendKeys', Error>> = {};
  const failIfAsked = (command: keyof typeof failures): void => {
    const failure = failures[command];
    if (failure !== undefined) throw failure;
  };
  return {
    pane,
    typed,
    pressed,
    calls,
    failures,
    terminal,
    herdr: {
      findBySession: async (sessionId: string) => {
        calls.list++;
        failIfAsked('list');
        return pane.sessionId === sessionId ? { ...pane } : null;
      },
      get: async (paneId: string) => {
        calls.get++;
        failIfAsked('get');
        return paneId === pane.paneId ? { ...pane } : null;
      },
      prompt: async (_paneId: string, text: string) => {
        failIfAsked('prompt');
        if (pane.status === 'blocked') throw new HerdrCommandError('agent_blocked');
        typed.push(text);
        if (!text.startsWith('/')) {
          await appendFile(transcript, line(prompt(`<pasted_content id="p${typed.length}">${text}</pasted_content>`)));
        }
      },
      sendKeys: async (_paneId: string, keys: readonly string[]) => {
        failIfAsked('sendKeys');
        pressed.push([...keys]);
        terminal.onKeys?.(keys);
      },
      typeText: async (_paneId: string, text: string) => {
        pressed.push([`text:${text}`]);
      },
      screen: async () => screenNow(),
    },
  };
}

function record(): AgentSessionRecord {
  return {
    configDir: config.root,
    pid: 4242,
    sessionId: SESSION_ID,
    name: null,
    cwd: '/Users/me/proj',
    status: 'idle',
    entrypoint: 'cli',
    procStart: null,
    startedAt: null,
    statusUpdatedAt: null,
    hostSessionId: null,
    spare: false,
    alive: true,
  };
}

const RULE = '─'.repeat(60);

/** A permission prompt, what the fake terminal shows by default while Herdr says the session is blocked. */
const PERMISSION_SCREEN = 'Do you want to proceed?\n❯ 1. Yes\n  2. No';

/** The bottom of a Claude Code 2.1 pane while Claude works, as Herdr read it, under a numbered list in its text. */
const WORKING_SCREEN = [
  'Steps:',
  '  ❯ 1. Read the file',
  '    2. Fix it',
  '· Bootstrapping… (38s · ↓ 3.3k tokens)',
  RULE,
  '❯',
  RULE,
  '  Opus 5.5 | [█████░░░░░░░░░░░░░░░] 28% | 5h: 18% / 7d: 10%',
  '  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt · ← 1 agent',
].join('\n');

/** The bottom of an idle Claude Code 2.1 pane, as Herdr read it, its input box empty after Esc. */
const IDLE_SCREEN = [
  '⏺ Declined to answer Claude’s questions:',
  RULE,
  '❯',
  RULE,
  '  Opus 5.5 | [█░░░░░░░░░░░░░░░░░░░] 9% | 5h: 2% / 7d: 8%',
  '  ⏵⏵ auto mode on (shift+tab to cycle) · ← 1 agent',
].join('\n');

/** A question Claude Code 2.1 shows at the bottom of its pane, offering `labels`, as Herdr read one. */
function questionScreen(question: string, labels: readonly string[]): string {
  const rows = labels.map((label, index) => `  ${index === 0 ? '❯' : ' '} ${index + 1}. ${label}`);
  return [
    RULE,
    '  Ask · Question',
    '',
    `  ${question}`,
    ...rows,
    `    ${labels.length + 1}. Type something else`,
    '',
    '  ↑/↓ to navigate · enter to select · esc to cancel',
  ].join('\n');
}

const KEY = () => `${config.root}:${SESSION_ID}`;
const NEXT_KEY = () => `${config.root}:${NEXT_SESSION_ID}`;

let notices: string[];

function createService(
  fake: ReturnType<typeof fakeHerdr>,
  recordOf = (key: string) => (key === KEY() ? record() : undefined),
  extra: Pick<AgentChatServiceOptions, 'askedQuestions' | 'questionHook' | 'escapeGapMs'> = {},
) {
  const chat = new AgentChatService({
    herdr: fake.herdr,
    recordOf,
    elapsed: () => elapsed,
    handoffTimeoutMs: 1000,
    handoffClearTimeoutMs: CLEAR_TIMEOUT_MS,
    handoffStepMs: 60_000,
    answerStepMs: 0,
    escapeGapMs: 0,
    ...extra,
  });
  notices = [];
  chat.onNotice((notice) => notices.push(notice));
  return chat;
}

/** Has Claude take a turn writing `note`, after a handoff started, then moves the handoff on. */
async function writeNote(chat: AgentChatService, fake: ReturnType<typeof fakeHerdr>, note: string) {
  fake.pane.status = 'working';
  await chat.stepHandoffs();
  await appendFile(transcript, line(reply(note)));
  fake.pane.status = 'idle';
  await chat.stepHandoffs();
}

/** Starts a handoff on an idle session, and has Claude write `note` until the pane is cleared. */
async function clearWithNote(chat: AgentChatService, fake: ReturnType<typeof fakeHerdr>, note: string) {
  await chat.command(KEY(), 'handoff');
  await writeNote(chat, fake, note);
}

/** The transcript line of Claude asking `question` with its question tool, offering `labels`. */
function askLine(question: string, labels: readonly string[], multiSelect = false): string {
  return line({
    type: 'assistant',
    uuid: 'a-ask',
    timestamp: new Date().toISOString(),
    message: {
      model: 'claude-opus-5-5',
      stop_reason: 'tool_use',
      content: [
        {
          type: 'tool_use',
          id: 'toolu_q',
          name: 'AskUserQuestion',
          input: {
            questions: [
              {
                question,
                header: 'Layout',
                multiSelect,
                options: labels.map((label) => ({ label, description: null })),
              },
            ],
          },
        },
      ],
    },
  });
}

const TWO_QUESTIONS = [
  {
    header: 'Colour',
    question: 'Which colour do you prefer?',
    isMultiSelect: false,
    options: [
      { label: 'Red', description: null },
      { label: 'Blue', description: null },
    ],
  },
  {
    header: 'Size',
    question: 'Which size do you prefer?',
    isMultiSelect: false,
    options: [
      { label: 'Small', description: null },
      { label: 'Large', description: null },
    ],
  },
];

/** The review step Claude Code 2.1 shows once both of `TWO_QUESTIONS` are answered. */
const TWO_QUESTIONS_REVIEW =
  '  Ask  Colour ✔   Size ✔   Submit\n\n  Colour:  Red\n  Size:    Large\n\n  ❯ 1. Submit answers\n    2. Cancel\n\n  ↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel';

/** Submitting the answers `TWO_QUESTIONS_REVIEW` lists. */
const SUBMIT_SEEN: QuestionChoice = { kind: 'submit', answers: ['Red', 'Large'] };

function askTwoLine(): string {
  return line({
    type: 'assistant',
    uuid: 'a-ask-two',
    timestamp: new Date().toISOString(),
    message: {
      model: 'claude-opus-5-5',
      stop_reason: 'tool_use',
      content: [
        {
          type: 'tool_use',
          id: 'toolu_q',
          name: 'AskUserQuestion',
          input: {
            questions: TWO_QUESTIONS.map(({ header, question, isMultiSelect, options }) => ({
              header,
              question,
              multiSelect: isMultiSelect,
              options,
            })),
          },
        },
      ],
    },
  });
}

describe('AgentChatService', () => {
  it('shows the conversation from the transcript, and what Herdr says the session is doing', async () => {
    const fake = fakeHerdr('working');
    await appendFile(transcript, line(reply('On it.')));
    const chat = createService(fake);
    const snapshot = await chat.watch(KEY());
    expect(snapshot.entries.map((entry) => entry.kind)).toEqual(['you', 'claude']);
    expect(snapshot.status).toBe('working');
    chat.close();
  });

  it('starts afresh when the transcript is rewritten from the start', async () => {
    const chat = createService(fakeHerdr());
    await appendFile(transcript, line(reply('first')));
    await chat.watch(KEY());
    await writeFile(transcript, line(reply('new')));
    await chat.poll();
    expect((await chat.watch(KEY())).entries.map((entry) => ('text' in entry ? entry.text : ''))).toEqual(['new']);
    chat.close();
  });

  it('reads the session asked for, even while reading another', async () => {
    const other = '22222222-2222-3333-4444-555555555555';
    await config.writeTranscript(other, [prompt('the other one')]);
    const otherRecord = { ...record(), sessionId: other };
    const chat = createService(fakeHerdr(), (key) =>
      key === KEY() ? record() : key.endsWith(other) ? otherRecord : undefined,
    );
    const first = chat.watch(KEY());
    const second = await chat.watch(`${config.root}:${other}`);
    await first;
    expect(second.entries).toMatchObject([{ kind: 'you', text: 'the other one' }]);
    chat.close();
  });

  it('shows the conversation, read only, as not in Herdr when Herdr isn’t installed', async () => {
    const fake = fakeHerdr();
    fake.failures.list = new HerdrNotFoundError();
    fake.failures.get = new HerdrNotFoundError();
    const chat = createService(fake);
    const snapshot = await chat.watch(KEY());
    expect(snapshot).toMatchObject({
      status: null,
      isHerdrAnswering: true,
      entries: [{ kind: 'you', text: 'build the thing' }],
    });
    await expect(chat.send(KEY(), 'hi')).rejects.toBeInstanceOf(HerdrNotFoundError);
    chat.close();
  });

  it('asks a Herdr that isn’t answering again only now and then, and picks up when it answers', async () => {
    const fake = fakeHerdr();
    fake.failures.list = new HerdrCommandError(HERDR_TIMED_OUT);
    const chat = createService(fake);
    expect((await chat.watch(KEY())).isHerdrAnswering).toBe(false);
    await chat.poll();
    expect(fake.calls.list).toBe(1);
    delete fake.failures.list;
    elapsed += 10_001;
    await chat.poll();
    expect(await chat.watch(KEY())).toMatchObject({ status: 'idle', isHerdrAnswering: true });
    chat.close();
  });

  it('asks Herdr for a session it doesn’t run only now and then', async () => {
    const fake = fakeHerdr();
    fake.pane.sessionId = 'someone-else';
    const chat = createService(fake);
    await chat.watch(KEY());
    await chat.poll();
    await chat.poll();
    expect(fake.calls.list).toBe(1);
    elapsed += 10_001;
    await chat.poll();
    expect(fake.calls.list).toBe(2);
    chat.close();
  });

  it('types a message into the session’s pane, trimmed, after --', async () => {
    const fake = fakeHerdr();
    const chat = createService(fake);
    await chat.watch(KEY());
    await chat.send(KEY(), '  --wait please  ');
    expect(fake.typed).toEqual(['--wait please']);
    chat.close();
  });

  it.each([
    ['an empty message', '   ', ChatMessage.empty],
    ['a message that is too long', 'x'.repeat(20_001), ChatMessage.tooLong],
    ['a message with control characters', 'clear \u001b[2J', ChatMessage.controlCharacters],
  ])('refuses %s', async (_case, text, message) => {
    const fake = fakeHerdr();
    await expect(createService(fake).send(KEY(), text)).rejects.toThrow(message);
    expect(fake.typed).toEqual([]);
  });

  it('says why it can’t send to a session outside Herdr, or one Herdr says is blocked as it types', async () => {
    const outside = fakeHerdr();
    outside.pane.sessionId = 'someone-else';
    await expect(createService(outside).send(KEY(), 'hi')).rejects.toThrow(ChatMessage.notInHerdr);

    const racing = fakeHerdr();
    racing.failures.prompt = new HerdrCommandError('agent_blocked');
    await expect(createService(racing).send(KEY(), 'hi')).rejects.toThrow(ChatMessage.blocked);
  });

  it('says a message may have gone through when Herdr didn’t answer in time', async () => {
    const fake = fakeHerdr();
    fake.failures.prompt = new HerdrCommandError(HERDR_TIMED_OUT);
    await expect(createService(fake).send(KEY(), 'hi')).rejects.toThrow(ChatMessage.timedOut);
  });

  it('shows the terminal while blocked, and answers with one key, only while blocked', async () => {
    const fake = fakeHerdr('blocked');
    const chat = createService(fake);
    const shown = (await chat.watch(KEY())).screen ?? '';
    expect(shown).toContain('Do you want to proceed?');
    await expect(chat.answer(KEY(), ['1', 'enter'], shown)).rejects.toThrow(ChatMessage.oneKey);
    await chat.answer(KEY(), ['up'], `${shown}  \n\n`);
    await chat.answer(KEY(), ['up'], shown);
    fake.pane.status = 'idle';
    await expect(chat.answer(KEY(), ['2'], shown)).rejects.toThrow(ChatMessage.notBlocked);
    expect(fake.pressed).toEqual([['up'], ['up']]);
    chat.close();
  });

  it('lets an answer through when only a timer or spinner on the screen has moved, but never against a blank one', async () => {
    const fake = fakeHerdr('blocked');
    fake.terminal.screen = '✻ Waiting… (12s · 3.4k tokens)\nAllow Bash?\n❯ 1. Yes';
    const chat = createService(fake);
    const shown = (await chat.watch(KEY())).screen ?? '';
    fake.terminal.screen = '✶ Waiting… (13s · 3.5k tokens)\nAllow Bash?\n❯ 1. Yes';
    await chat.answer(KEY(), ['1'], shown);
    await expect(chat.answer(KEY(), ['1'], '  ')).rejects.toThrow(ChatMessage.screenChanged);
    expect(fake.pressed).toEqual([['1']]);
    chat.close();
  });

  it('presses an answer key only while the terminal shows what the person saw, but Esc always', async () => {
    const fake = fakeHerdr('blocked');
    const chat = createService(fake);
    const shown = (await chat.watch(KEY())).screen ?? '';
    fake.terminal.screen = 'Run rm -rf build?\n❯ 1. Yes\n  2. No';
    await expect(chat.answer(KEY(), ['1'], shown)).rejects.toThrow(ChatMessage.screenChanged);
    await chat.answer(KEY(), ['esc'], shown);
    expect(fake.pressed).toEqual([['esc']]);
    chat.close();
  });

  it('answers the question Claude asked by its number or in the person’s own words, only while the terminal shows it', async () => {
    const fake = fakeHerdr('blocked');
    await appendFile(transcript, askLine('Which layout?', ['City', 'HQ']));
    fake.terminal.screen = 'Which layout?\n❯ 1. City\n  2. HQ\n  3. Type something else';
    const chat = createService(fake);
    await chat.watch(KEY());
    const answer = (choice: { kind: 'option'; index: number } | { kind: 'own'; text: string }, toolUseId = 'toolu_q') =>
      chat.answerQuestion(KEY(), { toolUseId, questionIndex: 0, choice });

    await answer({ kind: 'option', index: 1 });
    await answer({ kind: 'own', text: 'Both' });
    await expect(answer({ kind: 'option', index: 2 })).rejects.toThrow(ChatMessage.noSuchAnswer);
    await expect(answer({ kind: 'option', index: 0 }, 'toolu_other')).rejects.toThrow(ChatMessage.questionGone);
    fake.terminal.screen = 'Review your answers\n❯ 1. Submit answers';
    await expect(answer({ kind: 'option', index: 0 })).rejects.toThrow(ChatMessage.questionNotShown);
    expect(fake.pressed).toEqual([['2'], ['3'], ['text:Both'], ['enter']]);
    chat.close();
  });

  it('submits a call’s answers, or declines the call, only at its review step and while the terminal shows it', async () => {
    const fake = fakeHerdr('blocked');
    await appendFile(transcript, askTwoLine());
    fake.terminal.screen = TWO_QUESTIONS_REVIEW;
    const chat = createService(fake);
    await chat.watch(KEY());
    const review = (choice: QuestionChoice, toolUseId = 'toolu_q') =>
      chat.answerQuestion(KEY(), { toolUseId, questionIndex: 2, choice });

    await review({ kind: 'submit', answers: ['Red', 'Large'] });
    await expect(review({ kind: 'submit', answers: ['Blue', 'Large'] })).rejects.toThrow(ChatMessage.screenChanged);
    await expect(review({ kind: 'submit', answers: ['Red'] })).rejects.toThrow(ChatMessage.screenChanged);
    await review({ kind: 'decline' });
    await expect(review({ kind: 'option', index: 0 })).rejects.toThrow(ChatMessage.noSuchAnswer);
    await expect(review(SUBMIT_SEEN, 'toolu_other')).rejects.toThrow(ChatMessage.questionGone);
    await expect(
      chat.answerQuestion(KEY(), { toolUseId: 'toolu_q', questionIndex: 1, choice: SUBMIT_SEEN }),
    ).rejects.toThrow(ChatMessage.noSuchAnswer);
    await expect(
      chat.answerQuestion(KEY(), { toolUseId: 'toolu_q', questionIndex: 3, choice: SUBMIT_SEEN }),
    ).rejects.toThrow(ChatMessage.questionGone);
    fake.terminal.screen = `${TWO_QUESTIONS_REVIEW}\n\n Bash command\n   rm -rf build\n Do you want to proceed?\n ❯ 1. Yes\n   2. No`;
    await expect(review(SUBMIT_SEEN)).rejects.toThrow(ChatMessage.reviewNotShown);
    fake.terminal.screen = 'Which size do you prefer?\n❯ 1. Small\n  2. Large\n  3. Type something else';
    await expect(review(SUBMIT_SEEN)).rejects.toThrow(ChatMessage.reviewNotShown);
    await expect(review({ kind: 'decline' })).rejects.toThrow(ChatMessage.reviewNotShown);
    expect(fake.pressed).toEqual([['1'], ['esc']]);
    chat.close();
  });

  it('declines the question with Esc only while the terminal shows it, so a late decline can’t stop Claude', async () => {
    const fake = fakeHerdr('blocked');
    await appendFile(transcript, askLine('Which layout?', ['City', 'HQ']));
    fake.terminal.screen = 'Which layout?\n❯ 1. City\n  2. HQ\n  3. Type something else';
    const chat = createService(fake);
    await chat.watch(KEY());
    const decline = (toolUseId = 'toolu_q') =>
      chat.answerQuestion(KEY(), { toolUseId, questionIndex: 0, choice: { kind: 'decline' } });

    await decline();
    await expect(decline('toolu_other')).rejects.toThrow(ChatMessage.questionGone);
    fake.terminal.screen = '❯ ';
    await expect(decline()).rejects.toThrow(ChatMessage.questionNotShown);
    fake.pane.status = 'idle';
    await expect(decline()).rejects.toThrow(ChatMessage.notBlocked);
    expect(fake.pressed).toEqual([['esc']]);
    chat.close();
  });

  it('ticks just the answers chosen for a question that takes several, then moves on, checking the screen each step', async () => {
    const fake = fakeHerdr('blocked');
    await appendFile(transcript, askLine('Which layouts?', ['City', 'HQ', 'Cards'], true));
    const prompt = { ticked: [false, true, false], cursor: 1 };
    const draw = (): void => {
      const row = (number: number, text: string) => `${prompt.cursor === number ? '❯' : ' '} ${number}. ${text}`;
      fake.terminal.screen = [
        'Which layouts?',
        ...['City', 'HQ', 'Cards'].map((label, index) =>
          row(index + 1, `[${prompt.ticked[index] ? '✔' : ' '}] ${label}`),
        ),
        row(4, '[ ] Type something else'),
        `${prompt.cursor === 5 ? '❯' : ' '}    Submit`,
        '',
        '↑/↓ to navigate · space to toggle · esc to cancel',
      ].join('\n');
    };
    fake.terminal.onKeys = ([key]) => {
      if (key === 'down') prompt.cursor = Math.min(5, prompt.cursor + 1);
      if (key !== undefined && /^[1-3]$/.test(key)) prompt.ticked[Number(key) - 1] = !prompt.ticked[Number(key) - 1];
      draw();
    };
    draw();
    const chat = createService(fake);
    await chat.watch(KEY());
    const tick = (indexes: number[]) =>
      chat.answerQuestion(KEY(), { toolUseId: 'toolu_q', questionIndex: 0, choice: { kind: 'options', indexes } });

    await expect(tick([3])).rejects.toThrow(ChatMessage.noSuchAnswer);
    await expect(
      chat.answerQuestion(KEY(), { toolUseId: 'toolu_q', questionIndex: 0, choice: { kind: 'option', index: 0 } }),
    ).rejects.toThrow(ChatMessage.questionNotPickable);
    await tick([0, 2]);
    expect(fake.pressed).toEqual([['1'], ['2'], ['3'], ['down'], ['down'], ['down'], ['down'], ['enter']]);
    expect(prompt).toEqual({ ticked: [true, false, true], cursor: 5 });
    chat.close();
  });

  it('presses nothing while one’s own answer is ticked, or no row shows the cursor', async () => {
    const fake = fakeHerdr('blocked');
    await appendFile(transcript, askLine('Which layouts?', ['City', 'HQ'], true));
    const screen = (rows: [string, string, string]) =>
      [
        'Which layouts?',
        `${rows[0]} 1. [✔] City`,
        `${rows[1]} 2. [ ] HQ`,
        `${rows[2]}`,
        '     Next',
        '',
        '↑/↓ to navigate · space to toggle · esc to cancel',
      ].join('\n');
    const chat = createService(fake);
    await chat.watch(KEY());
    const tick = () =>
      chat.answerQuestion(KEY(), { toolUseId: 'toolu_q', questionIndex: 0, choice: { kind: 'options', indexes: [0] } });

    fake.terminal.screen = screen(['❯', ' ', '  3. [✔] Mango']);
    await expect(tick()).rejects.toThrow(ChatMessage.ownAnswerAtTerminal);
    fake.terminal.screen = screen([' ', ' ', '❯ 3. [✔] Mango']);
    await expect(tick()).rejects.toThrow(ChatMessage.ownAnswerAtTerminal);
    fake.terminal.screen = screen([' ', ' ', '  3. [ ] Type something else']);
    await expect(tick()).rejects.toThrow(ChatMessage.screenChanged);
    expect(fake.pressed).toEqual([]);
    chat.close();
  });

  it('steps off the row for one’s own answer when the cursor rests there with nothing written, then ticks and moves on', async () => {
    const fake = fakeHerdr('blocked');
    await appendFile(transcript, askLine('Which layouts?', ['City', 'HQ'], true));
    const prompt = { ticked: [false, false], cursor: 3 };
    const draw = (): void => {
      const row = (number: number, text: string) => `${prompt.cursor === number ? '❯' : ' '} ${number}. ${text}`;
      fake.terminal.screen = [
        'Which layouts?',
        ...['City', 'HQ'].map((label, index) => row(index + 1, `[${prompt.ticked[index] ? '✔' : ' '}] ${label}`)),
        row(3, '[ ] Type something else'),
        `${prompt.cursor === 4 ? '❯' : ' '}    Next`,
        '',
        '↑/↓ to navigate · enter to confirm · esc to cancel',
      ].join('\n');
    };
    fake.terminal.onKeys = ([key]) => {
      if (key === 'up') prompt.cursor = Math.max(1, prompt.cursor - 1);
      if (key === 'down') prompt.cursor = Math.min(4, prompt.cursor + 1);
      if (key === '1' || key === '2') {
        if (prompt.cursor === 3) throw new Error('a digit on the own row would be typed as text');
        prompt.ticked[Number(key) - 1] = !prompt.ticked[Number(key) - 1];
      }
      draw();
    };
    draw();
    const chat = createService(fake);
    await chat.watch(KEY());

    await chat.answerQuestion(KEY(), {
      toolUseId: 'toolu_q',
      questionIndex: 0,
      choice: { kind: 'options', indexes: [1] },
    });
    expect(fake.pressed).toEqual([['up'], ['2'], ['down'], ['down'], ['enter']]);
    expect(prompt).toEqual({ ticked: [false, true], cursor: 4 });
    chat.close();
  });

  it('presses down again when the terminal let a key go, and still moves on only from Next', async () => {
    const fake = fakeHerdr('blocked');
    await appendFile(transcript, askLine('Which layouts?', ['City', 'HQ'], true));
    const prompt = { ticked: [false, false], cursor: 1, downs: 0 };
    const draw = (): void => {
      const row = (number: number, text: string) => `${prompt.cursor === number ? '❯' : ' '} ${number}. ${text}`;
      fake.terminal.screen = [
        'Which layouts?',
        ...['City', 'HQ'].map((label, index) => row(index + 1, `[${prompt.ticked[index] ? '✔' : ' '}] ${label}`)),
        row(3, '[ ] Type something else'),
        `${prompt.cursor === 4 ? '❯' : ' '}    Next`,
        '',
        '↑/↓ to navigate · space to toggle · esc to cancel',
      ].join('\n');
    };
    fake.terminal.onKeys = ([key]) => {
      if (key === 'down') {
        prompt.downs += 1;
        if (prompt.downs !== 2) prompt.cursor = Math.min(4, prompt.cursor + 1);
      }
      if (key === '1' || key === '2') prompt.ticked[Number(key) - 1] = !prompt.ticked[Number(key) - 1];
      draw();
    };
    draw();
    const chat = createService(fake);
    await chat.watch(KEY());

    await chat.answerQuestion(KEY(), {
      toolUseId: 'toolu_q',
      questionIndex: 0,
      choice: { kind: 'options', indexes: [0] },
    });
    expect(fake.pressed).toEqual([['1'], ['down'], ['down'], ['down'], ['down'], ['enter']]);
    expect(prompt.cursor).toBe(4);
    chat.close();
  });

  describe('ticking from a cursor not on Claude’s answers', () => {
    const setUp = async (
      cursor: number,
      onKey: (prompt: { ticked: boolean[]; cursor: number }, key: string) => void,
    ) => {
      const fake = fakeHerdr('blocked');
      await appendFile(transcript, askLine('Which layouts?', ['City', 'HQ'], true));
      const prompt = { ticked: [false, false], cursor };
      const draw = (): void => {
        const row = (number: number, text: string) => `${prompt.cursor === number ? '❯' : ' '} ${number}. ${text}`;
        fake.terminal.screen = [
          'Which layouts?',
          ...['City', 'HQ'].map((label, index) => row(index + 1, `[${prompt.ticked[index] ? '✔' : ' '}] ${label}`)),
          row(3, '[ ] Type something else'),
          `${prompt.cursor === 4 ? '❯' : ' '}    Next`,
          '',
          '↑/↓ to navigate · enter to confirm · esc to cancel',
        ].join('\n');
      };
      fake.terminal.onKeys = ([key]) => {
        if (key !== undefined) onKey(prompt, key);
        draw();
      };
      draw();
      const chat = createService(fake);
      await chat.watch(KEY());
      const tick = (indexes: number[]) =>
        chat.answerQuestion(KEY(), { toolUseId: 'toolu_q', questionIndex: 0, choice: { kind: 'options', indexes } });
      return { fake, prompt, chat, tick };
    };
    const digitsTick = (prompt: { ticked: boolean[]; cursor: number }, key: string): void => {
      if (key === '1' || key === '2') prompt.ticked[Number(key) - 1] = !prompt.ticked[Number(key) - 1];
    };

    it('ticks and moves on with the cursor already on Next, as after an Enter the terminal let go', async () => {
      const { fake, prompt, chat, tick } = await setUp(4, digitsTick);
      await tick([0, 1]);
      expect(fake.pressed).toEqual([['1'], ['2'], ['enter']]);
      expect(prompt.ticked).toEqual([true, true]);
      chat.close();
    });

    it('stops without a digit when Up didn’t take the cursor off the own row', async () => {
      const { fake, chat, tick } = await setUp(3, digitsTick);
      await expect(tick([0])).rejects.toThrow(ChatMessage.screenChanged);
      expect(fake.pressed).toEqual([['up']]);
      chat.close();
    });

    it('stops ticking when the cursor moves between digits, so no digit lands on the own row', async () => {
      const { fake, chat, tick } = await setUp(2, (prompt, key) => {
        digitsTick(prompt, key);
        if (key === '1') prompt.cursor = 3;
      });
      await expect(tick([0, 1])).rejects.toThrow(ChatMessage.screenChanged);
      expect(fake.pressed).toEqual([['1']]);
      chat.close();
    });

    it('gives up without Enter when Down never moves the cursor', async () => {
      const { fake, chat, tick } = await setUp(1, digitsTick);
      await expect(tick([0])).rejects.toThrow(ChatMessage.screenChanged);
      expect(fake.pressed.at(-1)).toEqual(['down']);
      expect(fake.pressed).not.toContainEqual(['enter']);
      chat.close();
    });
  });

  it('stops ticking, without moving on, when the terminal doesn’t show the ticks it expects', async () => {
    const fake = fakeHerdr('blocked');
    await appendFile(transcript, askLine('Which layouts?', ['City', 'HQ'], true));
    const screen = (ticks: string) =>
      [
        'Which layouts?',
        `❯ 1. [${ticks[0]}] City`,
        `  2. [${ticks[1]}] HQ`,
        '  3. [ ] Type something else',
        '     Submit',
        '',
        '↑/↓ to navigate · space to toggle · esc to cancel',
      ].join('\n');
    fake.terminal.screen = screen('  ');
    fake.terminal.onKeys = () => {
      fake.terminal.screen = screen('✔✔');
    };
    const chat = createService(fake);
    await chat.watch(KEY());
    const tick = (indexes: number[]) =>
      chat.answerQuestion(KEY(), { toolUseId: 'toolu_q', questionIndex: 0, choice: { kind: 'options', indexes } });

    await expect(tick([0])).rejects.toThrow(ChatMessage.screenChanged);
    expect(fake.pressed).toEqual([['1']]);
    fake.terminal.screen = 'Which layouts?\n❯ 1. City\n  2. HQ';
    await expect(tick([0])).rejects.toThrow(ChatMessage.questionNotShown);
    await chat.answerQuestion(KEY(), { toolUseId: 'toolu_q', questionIndex: 0, choice: { kind: 'decline' } });
    expect(fake.pressed).toEqual([['1'], ['esc']]);
    chat.close();
  });

  it('never shows a question on the screen without the transcript entry behind it', async () => {
    const fake = fakeHerdr('working');
    const chat = createService(fake);
    await chat.watch(KEY());
    const seen: AgentChatSnapshot[] = [];
    chat.onChange((snapshot) => seen.push(snapshot));
    const get = fake.herdr.get;
    fake.herdr.get = async (paneId: string) => {
      if (fake.pane.status === 'working') {
        await appendFile(transcript, askLine('Which layout?', ['City', 'HQ']));
        fake.pane.status = 'blocked';
        fake.terminal.screen = 'Which layout?\n❯ 1. City\n  2. HQ\n  3. Type something else';
      }
      return get(paneId);
    };
    await chat.poll();
    const blocked = seen.filter((snapshot) => snapshot.status === 'blocked');
    expect(blocked.length).toBeGreaterThan(0);
    for (const snapshot of blocked) expect(openQuestionsOf(snapshot.entries).at(-1)?.toolUseId).toBe('toolu_q');
    chat.close();
  });

  describe('several question calls in one message (ADR 0063)', () => {
    const CALL_A_SCREEN =
      ' Ask  Colour   Size   Submit\n\n Which colour do you prefer?\n❯ 1. Red\n  2. Blue\n  3. Type something else\n\n↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel';
    const CALL_B_SCREEN = questionScreen('Which fruit?', ['Apple', 'Pear']);

    /** Claude asking `TWO_QUESTIONS` as call A and one question as call B, in the same message. */
    function askBothLine(): string {
      const askTwo = JSON.parse(askTwoLine());
      const call = (id: string, questions: unknown[]) => ({
        type: 'tool_use',
        id,
        name: 'AskUserQuestion',
        input: { questions },
      });
      askTwo.message.content = [
        call('toolu_a', askTwo.message.content[0].input.questions),
        call('toolu_b', [
          {
            header: 'Fruit',
            question: 'Which fruit?',
            multiSelect: false,
            options: [{ label: 'Apple' }, { label: 'Pear' }],
          },
        ]),
      ];
      return line(askTwo);
    }

    const answeredLine = (toolUseId: string) =>
      line({
        type: 'user',
        uuid: `u-${toolUseId}`,
        timestamp: new Date().toISOString(),
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: 'answered' }] },
        toolUseResult: { questions: [], answers: {} },
      });

    it('answers the first call while the terminal shows it, and refuses the second until it does', async () => {
      const fake = fakeHerdr('blocked');
      await appendFile(transcript, askBothLine());
      fake.terminal.screen = CALL_A_SCREEN;
      const chat = createService(fake);
      await chat.watch(KEY());
      const pick = (toolUseId: string) =>
        chat.answerQuestion(KEY(), { toolUseId, questionIndex: 0, choice: { kind: 'option', index: 1 } });

      await pick('toolu_a');
      await expect(pick('toolu_b')).rejects.toThrow(ChatMessage.questionNotShown);

      await appendFile(transcript, answeredLine('toolu_a'));
      fake.terminal.screen = CALL_B_SCREEN;
      await pick('toolu_b');
      await expect(pick('toolu_a')).rejects.toThrow(ChatMessage.questionGone);
      expect(fake.pressed).toEqual([['2'], ['2']]);
      chat.close();
    });

    it('submits the first call at its review step while the second waits behind it', async () => {
      const fake = fakeHerdr('blocked');
      await appendFile(transcript, askBothLine());
      fake.terminal.screen = TWO_QUESTIONS_REVIEW;
      const chat = createService(fake);
      await chat.watch(KEY());

      await chat.answerQuestion(KEY(), { toolUseId: 'toolu_a', questionIndex: 2, choice: SUBMIT_SEEN });

      expect(fake.pressed).toEqual([['1']]);
      chat.close();
    });

    it('counts the session as waiting while the terminal shows an open question, though Herdr says it is working', async () => {
      const fake = fakeHerdr('blocked');
      await appendFile(transcript, askBothLine());
      fake.terminal.screen = CALL_A_SCREEN;
      const chat = createService(fake);
      await chat.watch(KEY());
      await appendFile(transcript, answeredLine('toolu_a'));
      fake.pane.status = 'working';
      fake.terminal.screen = CALL_B_SCREEN;

      await chat.poll();
      const snapshot = await chat.watch(KEY());

      expect(snapshot).toMatchObject({ status: 'blocked', screen: CALL_B_SCREEN });
      await chat.answerQuestion(KEY(), {
        toolUseId: 'toolu_b',
        questionIndex: 0,
        choice: { kind: 'option', index: 0 },
      });
      await chat.answer(KEY(), ['down'], CALL_B_SCREEN);
      expect(fake.pressed).toEqual([['1'], ['down']]);
      expect(fake.typed).toEqual([]);
      chat.close();
    });

    it('reads the terminal afresh before pressing Esc while Herdr says Claude works', async () => {
      const fake = fakeHerdr('blocked');
      await appendFile(transcript, askBothLine());
      fake.terminal.screen = CALL_A_SCREEN;
      const chat = createService(fake);
      await chat.watch(KEY());
      await appendFile(transcript, answeredLine('toolu_a'));
      fake.pane.status = 'working';
      fake.terminal.screen = '✻ Thinking…';
      await chat.poll();

      fake.terminal.screen = CALL_B_SCREEN;
      await chat.poll();
      fake.terminal.screen = '✻ Thinking…';
      await expect(chat.answer(KEY(), ['esc'], CALL_B_SCREEN)).rejects.toThrow(ChatMessage.notBlocked);
      await expect(
        chat.answerQuestion(KEY(), { toolUseId: 'toolu_b', questionIndex: 0, choice: { kind: 'decline' } }),
      ).rejects.toThrow(ChatMessage.notBlocked);
      expect(fake.pressed).toEqual([]);
      chat.close();
    });

    it('presses Esc before a message when a fresh read shows a question the last poll didn’t', async () => {
      const fake = fakeHerdr('blocked');
      await appendFile(transcript, askBothLine());
      fake.terminal.screen = CALL_A_SCREEN;
      const chat = createService(fake);
      await chat.watch(KEY());
      await appendFile(transcript, answeredLine('toolu_a'));
      fake.pane.status = 'working';
      fake.terminal.screen = '✻ Thinking…';
      await chat.poll();
      fake.terminal.screen = CALL_B_SCREEN;
      backsOutOnEsc(fake);

      await chat.send(KEY(), 'hello');

      expect(fake.pressed).toEqual([['esc']]);
      expect(fake.typed).toEqual(['hello']);
      chat.close();
    });

    it('types nothing into an open question the drawer shows, though its footer isn’t one mboard reads', async () => {
      const fake = fakeHerdr('blocked');
      await appendFile(transcript, askBothLine());
      fake.terminal.screen = CALL_A_SCREEN;
      const chat = createService(fake);
      await chat.watch(KEY());
      await appendFile(transcript, answeredLine('toolu_a'));
      fake.pane.status = 'working';
      await chat.poll();

      for (const shown of [
        CALL_B_SCREEN.replace(' · esc to cancel', ''),
        CALL_B_SCREEN.replace('esc to cancel', 'esc\n  to\n  cancel'),
      ]) {
        fake.terminal.screen = shown;
        await expect(chat.send(KEY(), 'hello')).rejects.toThrow(ChatMessage.blocked);
      }
      fake.herdr.screen = async () => {
        throw new HerdrCommandError('timeout');
      };
      await expect(chat.send(KEY(), 'hello')).rejects.toThrow(ChatMessage.blocked);
      expect(fake.pressed).toEqual([]);
      expect(fake.typed).toEqual([]);
      chat.close();
    });

    it('never counts an idle session as waiting, but types nothing into a prompt the terminal shows', async () => {
      const fake = fakeHerdr('idle');
      await appendFile(transcript, askBothLine());
      fake.terminal.screen = CALL_A_SCREEN;
      const chat = createService(fake);

      const snapshot = await chat.watch(KEY());

      expect(snapshot).toMatchObject({ status: 'idle', screen: null });
      await expect(chat.send(KEY(), 'hello')).rejects.toThrow(ChatMessage.blocked);
      expect(fake.pressed).toEqual([]);
      expect(fake.typed).toEqual([]);
      fake.terminal.screen = IDLE_SCREEN;
      await chat.send(KEY(), 'hello');
      expect(fake.typed).toEqual(['hello']);
      chat.close();
    });

    it('answers neither call when the terminal could be showing either', async () => {
      const fake = fakeHerdr('blocked');
      const askTwice = JSON.parse(askBothLine());
      askTwice.message.content[0] = { ...askTwice.message.content[1], id: 'toolu_b_again' };
      await appendFile(transcript, line(askTwice));
      fake.terminal.screen = CALL_B_SCREEN;
      const chat = createService(fake);
      await chat.watch(KEY());

      await expect(
        chat.answerQuestion(KEY(), { toolUseId: 'toolu_b', questionIndex: 0, choice: { kind: 'option', index: 0 } }),
      ).rejects.toThrow(ChatMessage.questionNotShown);
      expect(fake.pressed).toEqual([]);
      chat.close();
    });

    it('shows the question the hook saw that the terminal shows, of several it saved', async () => {
      const fake = fakeHerdr('blocked');
      fake.terminal.screen = CALL_B_SCREEN;
      const question = (toolUseId: string, text: string): AskedQuestion => ({
        sessionId: SESSION_ID,
        toolUseId,
        questions: [
          {
            header: 'Fruit',
            question: text,
            isMultiSelect: false,
            options: [
              { label: 'Apple', description: null },
              { label: 'Pear', description: null },
            ],
          },
        ],
      });
      const saved = [question('toolu_shown', 'Which fruit?'), question('toolu_later', 'Which other fruit?')];
      const chat = createService(fake, undefined, {
        askedQuestions: { open: async () => saved, sweep: async () => undefined },
      });

      const snapshot = await chat.watch(KEY());

      expect(openQuestionsOf(snapshot.entries).map((entry) => entry.toolUseId)).toEqual(['toolu_shown']);
      await chat.answerQuestion(KEY(), {
        toolUseId: 'toolu_shown',
        questionIndex: 0,
        choice: { kind: 'option', index: 1 },
      });
      expect(fake.pressed).toEqual([['2']]);
      chat.close();
    });

    it('goes by Herdr again once the terminal shows none of the open questions', async () => {
      const fake = fakeHerdr('working');
      await appendFile(transcript, askBothLine());
      fake.terminal.screen = '✻ Thinking…';
      const chat = createService(fake);

      const snapshot = await chat.watch(KEY());
      await chat.poll();

      expect((await chat.watch(KEY())).status).toBe('working');
      expect(snapshot.status).toBe('working');
      chat.close();
    });
  });

  it('answers a long question whose start has scrolled off the top of the terminal', async () => {
    const fake = fakeHerdr('blocked');
    const question =
      'Which layout should the Agents view use when the window is narrow, the city or the cards, given what we measured?';
    await appendFile(transcript, askLine(question, ['City', 'Cards']));
    fake.terminal.screen = 'cards, given what we\nmeasured?\n❯ 1. City\n  2. Cards\n  3. Type something else';
    const chat = createService(fake);
    await chat.watch(KEY());
    await chat.answerQuestion(KEY(), { toolUseId: 'toolu_q', questionIndex: 0, choice: { kind: 'option', index: 1 } });
    expect(fake.pressed).toEqual([['2']]);
    fake.terminal.screen = `⏺ About the layout: cards, given what we\nmeasured?\n❯ 1. City\n  2. Cards`;
    await expect(
      chat.answerQuestion(KEY(), { toolUseId: 'toolu_q', questionIndex: 0, choice: { kind: 'option', index: 0 } }),
    ).rejects.toThrow(ChatMessage.questionNotShown);
    expect(fake.pressed).toEqual([['2']]);
    chat.close();
  });

  it('sweeps saved questions when it starts and on its schedule, and stops sweeping once closed', () => {
    vi.useFakeTimers();
    try {
      let sweeps = 0;
      const chat = new AgentChatService({
        herdr: fakeHerdr('idle').herdr,
        recordOf: () => undefined,
        elapsed: () => elapsed,
        askedQuestionsSweepMs: 1000,
        askedQuestions: {
          open: async () => [],
          sweep: async () => {
            sweeps += 1;
          },
        },
      });
      expect(sweeps).toBe(1);
      vi.advanceTimersByTime(2000);
      expect(sweeps).toBe(3);
      chat.close();
      vi.advanceTimersByTime(5000);
      expect(sweeps).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows and answers a question Claude asked on its own, which only the question hook has seen', async () => {
    const fake = fakeHerdr('blocked');
    fake.terminal.screen = 'Which layout?\n❯ 1. City\n  2. HQ\n  3. Type something else';
    const asked: AskedQuestion = {
      sessionId: SESSION_ID,
      toolUseId: 'toolu_q',
      questions: [
        {
          header: 'Layout',
          question: 'Which layout?',
          isMultiSelect: false,
          options: [
            { label: 'City', description: null },
            { label: 'HQ', description: null },
          ],
        },
      ],
    };
    const lookedUp: string[] = [];
    const chat = createService(fake, undefined, {
      askedQuestions: {
        open: async (sessionId, isInTranscript) => {
          lookedUp.push(sessionId);
          return isInTranscript(asked.toolUseId) ? [] : [asked];
        },
        sweep: async () => undefined,
      },
    });

    const snapshot = await chat.watch(KEY());

    expect(lookedUp).toEqual([SESSION_ID]);
    expect(openQuestionsOf(snapshot.entries)).toMatchObject([{ toolUseId: 'toolu_q', questions: asked.questions }]);
    await chat.answerQuestion(KEY(), { toolUseId: 'toolu_q', questionIndex: 0, choice: { kind: 'option', index: 1 } });
    expect(fake.pressed).toEqual([['2']]);

    fake.pane.status = 'working';
    await appendFile(transcript, askLine('Which layout?', ['City', 'HQ']));
    await chat.poll();
    const questions = (await chat.watch(KEY())).entries.filter((entry) => entry.kind === 'question');
    expect(questions).toHaveLength(1);
    expect(questions[0]?.id).not.toBe('asked:toolu_q');
    chat.close();
  });

  it('keeps a question the hook saw through its review step, so its answers can be submitted from the chat', async () => {
    const fake = fakeHerdr('blocked');
    fake.terminal.screen = TWO_QUESTIONS_REVIEW;
    const asked: AskedQuestion = { sessionId: SESSION_ID, toolUseId: 'toolu_q', questions: TWO_QUESTIONS };
    const chat = createService(fake, undefined, {
      askedQuestions: {
        open: async (_sessionId, isInTranscript) => (isInTranscript(asked.toolUseId) ? [] : [asked]),
        sweep: async () => undefined,
      },
    });

    const snapshot = await chat.watch(KEY());

    expect(openQuestionsOf(snapshot.entries)).toMatchObject([{ toolUseId: 'toolu_q', questions: TWO_QUESTIONS }]);
    await chat.answerQuestion(KEY(), { toolUseId: 'toolu_q', questionIndex: 2, choice: SUBMIT_SEEN });
    expect(fake.pressed).toEqual([['1']]);
    chat.close();
  });

  it('never shows a question the hook saw while the terminal shows another prompt, nor answers it', async () => {
    const fake = fakeHerdr('blocked');
    const leftOver: AskedQuestion = {
      sessionId: SESSION_ID,
      toolUseId: 'toolu_old',
      questions: [
        {
          header: null,
          question: 'Which layout?',
          isMultiSelect: false,
          options: [
            { label: 'City', description: null },
            { label: 'HQ', description: null },
          ],
        },
      ],
    };
    const chat = createService(fake, undefined, {
      askedQuestions: { open: async () => [leftOver], sweep: async () => undefined },
    });

    const snapshot = await chat.watch(KEY());

    expect(openQuestionsOf(snapshot.entries)).toEqual([]);
    await expect(
      chat.answerQuestion(KEY(), { toolUseId: 'toolu_old', questionIndex: 0, choice: { kind: 'option', index: 0 } }),
    ).rejects.toThrow(ChatMessage.questionGone);
    expect(fake.pressed).toEqual([]);
    chat.close();
  });

  it('asks the question hook only while the terminal shows a prompt no open question in the transcript accounts for', async () => {
    const fake = fakeHerdr('working');
    const lookedUp: string[] = [];
    const chat = createService(fake, undefined, {
      askedQuestions: {
        open: async (sessionId) => {
          lookedUp.push(sessionId);
          return [];
        },
        sweep: async () => undefined,
      },
    });
    await chat.watch(KEY());
    expect(lookedUp).toEqual([]);

    fake.pane.status = 'blocked';
    fake.terminal.screen = 'Which layout?\n❯ 1. City\n  2. HQ\n  3. Type something else';
    await appendFile(transcript, askLine('Which layout?', ['City', 'HQ']));
    await chat.poll();
    await chat.poll();
    expect(lookedUp).toEqual([]);

    fake.terminal.screen = 'Do you want to proceed?\n❯ 1. Yes\n  2. No';
    await chat.poll();
    expect(lookedUp).toEqual([SESSION_ID]);
    chat.close();
  });

  it('says whether the session’s profile runs the question hook, and reads it again once set up', async () => {
    const fake = fakeHerdr('blocked');
    let status: QuestionHookStatus = 'off';
    const checked: string[] = [];
    const chat = createService(fake, undefined, {
      questionHook: {
        status: async (configDir) => {
          checked.push(configDir);
          return status;
        },
        setUp: async () => {
          status = 'on';
          return { added: [`${config.root}/settings.json`], failed: [] };
        },
      },
    });

    expect((await chat.watch(KEY())).questionHook).toBe('off');
    await chat.poll();
    expect(checked).toEqual([config.root]);

    expect(await chat.setUpQuestionHook()).toEqual({ added: [`${config.root}/settings.json`], failed: [] });
    await chat.poll();
    expect((await chat.watch(KEY())).questionHook).toBe('on');
    chat.close();
  });

  it('lists a session’s slash commands from its record, and refuses for one that has gone', async () => {
    const asked: [string, string][] = [];
    const chat = new AgentChatService({
      herdr: fakeHerdr().herdr,
      recordOf: (key) => (key === KEY() ? record() : undefined),
      elapsed: () => elapsed,
      slashCommandsOf: async (key, found) => {
        asked.push([key, found.sessionId]);
        return [{ name: 'tdd', kind: 'skill', description: null, argumentHint: null }];
      },
    });
    expect((await chat.slashCommands(KEY())).map(({ name }) => name)).toEqual(['tdd']);
    expect(asked).toEqual([[KEY(), SESSION_ID]]);
    await expect(chat.slashCommands(NEXT_KEY())).rejects.toThrow(ChatMessage.gone);
  });

  it('stops Claude’s turn only while it is working', async () => {
    const fake = fakeHerdr('idle');
    const chat = createService(fake);
    await expect(chat.interrupt(KEY())).rejects.toThrow(ChatMessage.notWorking);
    fake.pane.status = 'working';
    await chat.interrupt(KEY());
    expect(fake.pressed).toEqual([['esc']]);
  });

  it('compacts or clears a session only while Claude is idle', async () => {
    const fake = fakeHerdr();
    const chat = createService(fake);
    await chat.command(KEY(), 'compact');
    await chat.command(KEY(), 'clear');
    expect(fake.typed).toEqual(['/compact', '/clear']);
    fake.pane.status = 'working';
    fake.terminal.screen = WORKING_SCREEN;
    await expect(chat.command(KEY(), 'clear')).rejects.toThrow(ChatMessage.busy);
    fake.pane.status = 'unknown';
    await expect(chat.command(KEY(), 'clear')).rejects.toThrow(ChatMessage.busy);
  });

  it('runs one action at a time in a pane', async () => {
    const fake = fakeHerdr();
    let finish = (): void => undefined;
    const typing = fake.herdr.prompt;
    fake.herdr.prompt = (paneId, text) =>
      new Promise<void>((resolve) => {
        finish = () => void typing(paneId, text).then(resolve);
      });
    const chat = createService(fake);
    const clearing = chat.command(KEY(), 'clear');
    await new Promise((resolve) => setTimeout(resolve, 10));
    await expect(chat.command(KEY(), 'handoff')).rejects.toThrow(ChatMessage.actionRunning);
    finish();
    await clearing;
    expect(fake.typed).toEqual(['/clear']);
  });

  it('refuses to follow a session that has ended', async () => {
    await expect(createService(fakeHerdr(), () => undefined).watch(KEY())).rejects.toThrow(ChatMessage.gone);
  });
});

/** Has the fake terminal back out of its prompt on Esc, as Claude Code does, leaving Claude `after`. */
function backsOutOnEsc(fake: ReturnType<typeof fakeHerdr>, after: HerdrAgentStatus = 'idle'): void {
  fake.terminal.onKeys = (keys) => {
    if (keys[0] !== 'esc') return;
    fake.pane.status = after;
    fake.terminal.screen = IDLE_SCREEN;
  };
}

describe('AgentChatService while Claude waits on the person (ADR 0064)', () => {
  const QUESTION_SCREEN = questionScreen('Which layout?', ['City', 'HQ']);
  const FRUIT_SCREEN = questionScreen('Which fruit?', ['Apple', 'Pear']);

  it('presses Esc to back out of the prompt, then sends the message', async () => {
    const fake = fakeHerdr('blocked');
    fake.terminal.screen = QUESTION_SCREEN;
    backsOutOnEsc(fake);
    const chat = createService(fake);

    await chat.send(KEY(), 'do this instead');

    expect(fake.pressed).toEqual([['esc']]);
    expect(fake.typed).toEqual(['do this instead']);
  });

  it('presses Esc, then clears, compacts or hands off once Claude is idle', async () => {
    for (const command of ['clear', 'compact'] as const) {
      const fake = fakeHerdr('blocked');
      fake.terminal.screen = QUESTION_SCREEN;
      backsOutOnEsc(fake);
      await createService(fake).command(KEY(), command);
      expect(fake.pressed).toEqual([['esc']]);
      expect(fake.typed).toEqual([`/${command}`]);
    }
    const fake = fakeHerdr('blocked');
    fake.terminal.screen = QUESTION_SCREEN;
    backsOutOnEsc(fake);
    await createService(fake).command(KEY(), 'handoff');
    expect(fake.pressed).toEqual([['esc']]);
    expect(fake.typed).toEqual([HANDOFF_PROMPT]);
  });

  it('waits for Claude to go idle after Esc before clearing, and says so when it stays busy', async () => {
    const settling = fakeHerdr('blocked');
    settling.terminal.screen = QUESTION_SCREEN;
    let reads = 0;
    settling.terminal.onKeys = () => {
      settling.pane.status = 'working';
      settling.terminal.screen = '✻ Interrupting…';
    };
    const herdrGet = settling.herdr.get;
    settling.herdr.get = async (paneId: string) => {
      reads += 1;
      if (reads === 4) settling.pane.status = 'idle';
      return herdrGet(paneId);
    };
    await createService(settling).command(KEY(), 'clear');
    expect(settling.pressed).toEqual([['esc']]);
    expect(settling.typed).toEqual(['/clear']);

    const busy = fakeHerdr('blocked');
    busy.terminal.screen = QUESTION_SCREEN;
    backsOutOnEsc(busy, 'working');
    await expect(createService(busy).command(KEY(), 'clear')).rejects.toThrow(ChatMessage.busy);
    expect(busy.typed).toEqual([]);
  });

  it('presses Esc once for each prompt in turn, as each question call of a message shows after the last', async () => {
    const fake = fakeHerdr('blocked');
    const prompts = [QUESTION_SCREEN, FRUIT_SCREEN];
    fake.terminal.screen = prompts[0] ?? '';
    fake.terminal.onKeys = () => {
      prompts.shift();
      fake.terminal.screen = prompts[0] ?? IDLE_SCREEN;
      if (prompts.length === 0) fake.pane.status = 'idle';
    };

    await createService(fake).command(KEY(), 'clear');

    expect(fake.pressed).toEqual([['esc'], ['esc']]);
    expect(fake.typed).toEqual(['/clear']);
  });

  it('presses Esc only once on a prompt that stays, and says Claude still waits rather than typing into it', async () => {
    const fake = fakeHerdr('blocked');
    fake.terminal.screen = QUESTION_SCREEN;

    await expect(createService(fake).send(KEY(), 'hi')).rejects.toThrow(ChatMessage.stillWaiting);
    await expect(createService(fake).command(KEY(), 'clear')).rejects.toThrow(ChatMessage.stillWaiting);

    expect(fake.pressed).toEqual([['esc'], ['esc']]);
    expect(fake.typed).toEqual([]);
  });

  it('presses Esc once, and waits to type, while Herdr still says blocked after it as the input box shows', async () => {
    const fake = fakeHerdr('blocked');
    fake.terminal.screen = QUESTION_SCREEN;
    fake.terminal.onKeys = () => {
      fake.terminal.screen = IDLE_SCREEN;
    };
    const herdrGet = fake.herdr.get;
    let reads = 0;
    fake.herdr.get = async (paneId: string) => {
      reads += 1;
      if (reads === 5) fake.pane.status = 'idle';
      return herdrGet(paneId);
    };

    await createService(fake).send(KEY(), 'hi');

    expect(fake.pressed).toEqual([['esc']]);
    expect(fake.typed).toEqual(['hi']);
  });

  it('presses no Esc when Herdr says blocked but the screen shows no prompt, saying to answer first', async () => {
    for (const shown of [WORKING_SCREEN, '', IDLE_SCREEN]) {
      const fake = fakeHerdr('blocked');
      fake.terminal.screen = shown;
      const chat = createService(fake);
      await expect(chat.send(KEY(), 'hi')).rejects.toThrow(ChatMessage.blocked);
      await expect(chat.command(KEY(), 'clear')).rejects.toThrow(ChatMessage.blocked);
      expect(fake.pressed).toEqual([]);
      expect(fake.typed).toEqual([]);
    }
  });

  it('presses Esc at most eight times, then says Claude still waits', async () => {
    const fake = fakeHerdr('blocked');
    let shown = 0;
    const promptNumber = (number: number) => questionScreen(`Question ${'abcdefghijk'.charAt(number)}?`, ['Yes', 'No']);
    fake.terminal.screen = promptNumber(shown);
    fake.terminal.onKeys = () => {
      shown += 1;
      fake.terminal.screen = promptNumber(shown);
    };

    await expect(createService(fake).command(KEY(), 'clear')).rejects.toThrow(ChatMessage.stillWaiting);

    expect(fake.pressed).toHaveLength(8);
    expect(fake.typed).toEqual([]);
  });

  it('backs out of a second question call Herdr says Claude works on, though the drawer follows another session', async () => {
    const fake = fakeHerdr('blocked');
    const prompts = [QUESTION_SCREEN, FRUIT_SCREEN];
    fake.terminal.screen = prompts[0] ?? '';
    fake.terminal.onKeys = () => {
      prompts.shift();
      fake.terminal.screen = prompts[0] ?? IDLE_SCREEN;
      fake.pane.status = prompts.length === 0 ? 'idle' : 'working';
    };

    await createService(fake).command(KEY(), 'clear');

    expect(fake.pressed).toEqual([['esc'], ['esc']]);
    expect(fake.typed).toEqual(['/clear']);
  });

  it('types nothing while a read between two prompts shows neither', async () => {
    const fake = fakeHerdr('blocked');
    const next = FRUIT_SCREEN;
    fake.terminal.screen = QUESTION_SCREEN;
    let escapes = 0;
    fake.terminal.onKeys = () => {
      escapes += 1;
      fake.pane.status = escapes === 1 ? 'working' : 'idle';
      fake.terminal.screen = escapes === 1 ? WORKING_SCREEN : IDLE_SCREEN;
    };
    const herdrGet = fake.herdr.get;
    let reads = 0;
    fake.herdr.get = async (paneId: string) => {
      reads += 1;
      if (reads === 3) fake.terminal.screen = next;
      return herdrGet(paneId);
    };

    await createService(fake).send(KEY(), 'do this instead');

    expect(fake.pressed).toEqual([['esc'], ['esc']]);
    expect(fake.typed).toEqual(['do this instead']);
  });

  it('says nothing was sent when Herdr stops answering after Esc, and that the session ended when it has', async () => {
    const failing = fakeHerdr('blocked');
    failing.terminal.screen = QUESTION_SCREEN;
    failing.herdr.get = async () => {
      throw new HerdrCommandError('timeout');
    };
    await expect(createService(failing).send(KEY(), 'hi')).rejects.toThrow(ChatMessage.escapedNotSent);

    const gone = fakeHerdr('blocked');
    gone.terminal.screen = QUESTION_SCREEN;
    gone.herdr.get = async () => null;
    await expect(createService(gone).send(KEY(), 'hi')).rejects.toThrow(ChatMessage.gone);
    expect(failing.typed).toEqual([]);
    expect(gone.typed).toEqual([]);
  });

  it('presses one Esc when the input box shows below a prompt quoted in Claude’s text, while Herdr still says blocked', async () => {
    const fake = fakeHerdr('blocked');
    fake.terminal.screen = QUESTION_SCREEN;
    fake.terminal.onKeys = () => {
      fake.terminal.screen = `${QUESTION_SCREEN}\n${IDLE_SCREEN}`;
    };
    const herdrGet = fake.herdr.get;
    let reads = 0;
    fake.herdr.get = async (paneId: string) => {
      reads += 1;
      if (reads === 4) fake.pane.status = 'idle';
      return herdrGet(paneId);
    };

    await createService(fake).command(KEY(), 'clear');

    expect(fake.pressed).toEqual([['esc']]);
    expect(fake.typed).toEqual(['/clear']);
  });

  it('refuses, pressing nothing, when Herdr says Claude works but a prompt the drawer can’t place shows', async () => {
    const fake = fakeHerdr('working');
    fake.terminal.screen = FRUIT_SCREEN;
    const chat = createService(fake);

    await expect(chat.send(KEY(), 'hi')).rejects.toThrow(ChatMessage.blocked);
    await expect(chat.command(KEY(), 'clear')).rejects.toThrow(ChatMessage.blocked);

    expect(fake.pressed).toEqual([]);
    expect(fake.typed).toEqual([]);
  });

  it('types nothing while the screen can’t be read after Esc, though the prompt may still be there', async () => {
    const fake = fakeHerdr('blocked');
    fake.terminal.screen = QUESTION_SCREEN;
    let escaped = false;
    fake.terminal.onKeys = () => {
      escaped = true;
      fake.pane.status = 'idle';
    };
    fake.herdr.screen = async () => {
      if (escaped) throw new HerdrCommandError('timeout');
      return fake.terminal.screen ?? '';
    };

    await expect(createService(fake).send(KEY(), 'hi')).rejects.toThrow(ChatMessage.escapedNotSent);

    expect(fake.pressed).toEqual([['esc']]);
    expect(fake.typed).toEqual([]);
  });

  it('presses no second Esc when the next prompt is gone by the end of the wait between them', async () => {
    const fake = fakeHerdr('blocked');
    fake.terminal.screen = QUESTION_SCREEN;
    fake.terminal.onKeys = () => {
      fake.pane.status = 'working';
      fake.terminal.screen = FRUIT_SCREEN;
    };
    const herdrGet = fake.herdr.get;
    let reads = 0;
    fake.herdr.get = async (paneId: string) => {
      reads += 1;
      if (reads === 2) {
        fake.pane.status = 'idle';
        fake.terminal.screen = IDLE_SCREEN;
      }
      return herdrGet(paneId);
    };

    await createService(fake).command(KEY(), 'clear');

    expect(fake.pressed).toEqual([['esc']]);
    expect(fake.typed).toEqual(['/clear']);
  });

  it('keeps Esc presses on a pane the gap apart, across actions', async () => {
    vi.useFakeTimers();
    try {
      const fake = fakeHerdr('blocked');
      fake.terminal.screen = QUESTION_SCREEN;
      const chat = createService(fake, undefined, { escapeGapMs: 1500 });
      await chat.answer(KEY(), ['esc'], QUESTION_SCREEN);
      backsOutOnEsc(fake);

      const sending = chat.send(KEY(), 'hi');
      await vi.advanceTimersByTimeAsync(1400);
      expect(fake.pressed).toEqual([['esc']]);
      await vi.advanceTimersByTimeAsync(200);
      expect(fake.pressed).toEqual([['esc'], ['esc']]);
      await vi.advanceTimersByTimeAsync(1000);
      await sending;
      expect(fake.typed).toEqual(['hi']);
      chat.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it('never presses Esc for a session that isn’t waiting', async () => {
    const fake = fakeHerdr('working');
    fake.terminal.screen = WORKING_SCREEN;
    const chat = createService(fake);
    await chat.send(KEY(), 'queued');
    await expect(chat.command(KEY(), 'clear')).rejects.toThrow(ChatMessage.busy);
    expect(fake.pressed).toEqual([]);
  });
});

describe('AgentChatService handoff', () => {
  it('asks for a note, clears once Claude’s turn has ended with it, and sends it to the fresh session', async () => {
    const fake = fakeHerdr();
    const history = Array.from({ length: 260 }, (_, index) => reply(`earlier ${index}`));
    await appendFile(transcript, history.map(line).join(''));
    const chat = createService(fake);
    await chat.watch(KEY());
    await chat.command(KEY(), 'handoff');
    expect(fake.typed).toEqual([HANDOFF_PROMPT]);
    expect((await chat.watch(KEY())).handoff).toBe('writing');

    await writeNote(chat, fake, '## Goal\nShip it.');
    expect(fake.typed.at(-1)).toBe('/clear');
    expect((await chat.watch(KEY())).handoff).toBe('clearing');
    await chat.stepHandoffs();
    expect(fake.typed.filter((text) => text === '/clear')).toHaveLength(1);

    fake.pane.sessionId = NEXT_SESSION_ID;
    await chat.stepHandoffs();
    expect(fake.typed.at(-1)).toBe(continuationPrompt('## Goal\nShip it.'));
    const snapshot = await chat.watch(KEY());
    expect(snapshot).toMatchObject({ continuedAs: NEXT_KEY(), handoff: null, unsentNote: null });
    expect(notices).toEqual([]);

    await config.writeTranscript(NEXT_SESSION_ID, [prompt('carry on')]);
    expect((await chat.watch(NEXT_KEY())).entries).toMatchObject([{ kind: 'you', text: 'carry on' }]);
    chat.close();
  });

  it('carries on when the drawer closes mid-handoff', async () => {
    const fake = fakeHerdr();
    const chat = createService(fake);
    await chat.watch(KEY());
    await chat.command(KEY(), 'handoff');
    chat.unwatch();
    await writeNote(chat, fake, 'the note');
    fake.pane.sessionId = NEXT_SESSION_ID;
    await chat.stepHandoffs();
    expect(fake.typed).toEqual([HANDOFF_PROMPT, '/clear', continuationPrompt('the note')]);
    chat.close();
  });

  it('never takes a reply from before the ask, or one mid-turn, as the note', async () => {
    const fake = fakeHerdr();
    await appendFile(transcript, line(reply('an old answer')));
    const chat = createService(fake);
    await chat.command(KEY(), 'handoff');
    await chat.stepHandoffs();
    await appendFile(transcript, line(reply('Let me look first.', 'tool_use')));
    await chat.stepHandoffs();
    expect(fake.typed).not.toContain('/clear');
    chat.close();
  });

  it.each([
    ['an interrupt', prompt('[Request interrupted by user]')],
    ['an API error', { ...reply('API Error: overloaded'), isApiErrorMessage: true }],
    ['a message typed in the terminal', prompt('actually, wait')],
  ])('stops, clearing nothing, on %s', async (name, entry) => {
    const fake = fakeHerdr();
    const chat = createService(fake);
    await chat.command(KEY(), 'handoff');
    await appendFile(transcript, line(reply('Let me check git status first.', 'tool_use')) + line(entry));
    await appendFile(transcript, line(reply('ok')));
    await chat.stepHandoffs();
    expect(fake.typed).toEqual([HANDOFF_PROMPT]);
    expect(notices).toEqual([name === 'an API error' ? HandoffMessage.failedTurn : HandoffMessage.stopped]);
    chat.close();
  });

  it('stops, clearing nothing, when the person sends a message after the note', async () => {
    const fake = fakeHerdr();
    const chat = createService(fake);
    await chat.command(KEY(), 'handoff');
    fake.pane.status = 'working';
    await chat.stepHandoffs();
    await appendFile(transcript, line(reply('NOTE')) + line(prompt('also cover X')) + line(reply('ok')));
    fake.pane.status = 'idle';
    await chat.stepHandoffs();
    expect(fake.typed).toEqual([HANDOFF_PROMPT]);
    expect(notices).toEqual([HandoffMessage.stopped]);
    chat.close();
  });

  it('gives up at once when Claude ends its turn without a note', async () => {
    const fake = fakeHerdr();
    const chat = createService(fake);
    await chat.command(KEY(), 'handoff');
    const thinking = {
      ...reply('x'),
      message: { id: 'm1', stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }] },
    };
    const next = { ...reply('y', 'tool_use'), message: { id: 'm2', stop_reason: 'tool_use', content: [] } };
    await appendFile(
      transcript,
      line(thinking) + line({ ...prompt('<task-notification>t</task-notification>') }) + line(next),
    );
    await chat.stepHandoffs();
    expect(notices).toEqual([HandoffMessage.emptyTurn]);
    chat.close();
  });

  it('says the session stayed busy when the note was written but Claude never went idle', async () => {
    const fake = fakeHerdr();
    const chat = createService(fake);
    await chat.command(KEY(), 'handoff');
    fake.pane.status = 'working';
    await appendFile(transcript, line(reply('the note')));
    await chat.stepHandoffs();
    elapsed += 1001;
    await chat.stepHandoffs();
    expect(notices).toEqual([HandoffMessage.busyAfterNote]);
    expect(fake.typed).not.toContain('/clear');
    chat.close();
  });

  it('stops when the person stops Claude’s turn or presses Esc at a prompt, clearing nothing', async () => {
    const fake = fakeHerdr();
    const chat = createService(fake);
    await chat.watch(KEY());
    await chat.command(KEY(), 'handoff');
    fake.pane.status = 'working';
    await chat.interrupt(KEY());
    expect(await chat.watch(KEY())).toMatchObject({ handoff: null });
    expect(notices).toEqual([HandoffMessage.stopped]);

    fake.pane.status = 'idle';
    await chat.command(KEY(), 'handoff');
    fake.pane.status = 'blocked';
    await chat.answer(KEY(), ['esc'], '');
    expect(notices).toEqual([HandoffMessage.stopped, HandoffMessage.stopped]);
    expect(fake.typed).toEqual([HANDOFF_PROMPT, HANDOFF_PROMPT]);
    chat.close();
  });

  it('does nothing more for a handoff stopped while one of its steps waited on Herdr', async () => {
    const fake = fakeHerdr();
    const chat = createService(fake);
    await chat.command(KEY(), 'handoff');
    fake.pane.status = 'working';
    await chat.stepHandoffs();
    await appendFile(transcript, line(reply('the note')));
    let answer = (): void => undefined;
    const reading = fake.herdr.get;
    fake.herdr.get = (paneId) =>
      new Promise((resolve) => {
        answer = () => void reading(paneId).then(resolve);
      });
    const step = chat.stepHandoffs();
    await new Promise((resolve) => setTimeout(resolve, 10));
    fake.herdr.get = reading;
    await chat.interrupt(KEY());
    fake.pane.status = 'idle';
    answer();
    await step;
    expect(fake.typed).toEqual([HANDOFF_PROMPT]);
    expect(notices).toEqual([HandoffMessage.stopped]);

    await chat.command(KEY(), 'handoff');
    expect((await chat.watch(KEY())).handoff).toBe('writing');
    chat.close();
  });

  it('clears nothing when Claude’s note is too long to send on', async () => {
    const fake = fakeHerdr();
    const chat = createService(fake);
    await clearWithNote(chat, fake, 'x'.repeat(20_000));
    expect(fake.typed).toEqual([HANDOFF_PROMPT]);
    expect(notices).toEqual([HandoffMessage.tooLong]);
    chat.close();
  });

  it('refuses Stop once the handoff has cleared the session', async () => {
    const fake = fakeHerdr();
    const chat = createService(fake);
    await clearWithNote(chat, fake, 'the note');
    fake.pane.status = 'working';
    await expect(chat.interrupt(KEY())).rejects.toThrow(ChatMessage.handoffCleared);
    expect(fake.pressed).toEqual([]);
    chat.close();
  });

  it('refuses messages and commands while a handoff is under way', async () => {
    const fake = fakeHerdr();
    const chat = createService(fake);
    await chat.command(KEY(), 'handoff');
    await expect(chat.send(KEY(), 'hi')).rejects.toThrow(ChatMessage.handoffRunning);
    await expect(chat.command(KEY(), 'handoff')).rejects.toThrow(ChatMessage.handoffRunning);
    expect(fake.typed).toEqual([HANDOFF_PROMPT]);
    chat.close();
  });

  it('gives up, clearing nothing, when no note comes in time', async () => {
    const fake = fakeHerdr();
    const chat = createService(fake);
    await chat.watch(KEY());
    await chat.command(KEY(), 'handoff');
    elapsed += 2000;
    await chat.stepHandoffs();
    expect((await chat.watch(KEY())).handoff).toBeNull();
    expect(notices).toEqual([HandoffMessage.noNote]);
    expect(fake.typed).not.toContain('/clear');
    chat.close();
  });

  it('gives up, clearing nothing, when the session moves on before the note', async () => {
    const fake = fakeHerdr();
    const chat = createService(fake);
    await chat.command(KEY(), 'handoff');
    fake.pane.sessionId = NEXT_SESSION_ID;
    await chat.stepHandoffs();
    expect(fake.typed).toEqual([HANDOFF_PROMPT]);
    expect(notices).toEqual([HandoffMessage.movedOn]);
    chat.close();
  });

  it('waits to clear while Herdr can’t say which session the pane runs', async () => {
    const fake = fakeHerdr();
    const chat = createService(fake);
    await chat.command(KEY(), 'handoff');
    fake.pane.sessionId = null;
    await writeNote(chat, fake, 'the note');
    expect(fake.typed).not.toContain('/clear');
    fake.pane.sessionId = SESSION_ID;
    await chat.stepHandoffs();
    expect(fake.typed.at(-1)).toBe('/clear');
    chat.close();
  });

  it('waits out a failed read of the pane, and sends the note once it reads again', async () => {
    const fake = fakeHerdr();
    const chat = createService(fake);
    await clearWithNote(chat, fake, 'the note');
    fake.failures.get = new HerdrCommandError(HERDR_TIMED_OUT);
    fake.pane.sessionId = NEXT_SESSION_ID;
    await chat.stepHandoffs();
    expect(fake.typed.at(-1)).toBe('/clear');
    delete fake.failures.get;
    await chat.stepHandoffs();
    expect(fake.typed.at(-1)).toBe(continuationPrompt('the note'));
    chat.close();
  });

  it('waits to see whether /clear ran when Herdr didn’t answer in time', async () => {
    const fake = fakeHerdr();
    const chat = createService(fake);
    await chat.command(KEY(), 'handoff');
    fake.failures.prompt = new HerdrCommandError(HERDR_TIMED_OUT);
    await writeNote(chat, fake, 'the note');
    delete fake.failures.prompt;
    expect(notices).toEqual([]);
    fake.pane.sessionId = NEXT_SESSION_ID;
    await chat.stepHandoffs();
    expect(fake.typed).toEqual([HANDOFF_PROMPT, continuationPrompt('the note')]);
    chat.close();
  });

  it('keeps the note to send by hand when the pane doesn’t start a fresh session after /clear', async () => {
    const fake = fakeHerdr();
    const chat = createService(fake);
    await chat.watch(KEY());
    await clearWithNote(chat, fake, 'the note');
    elapsed += CLEAR_TIMEOUT_MS + 1;
    await chat.stepHandoffs();
    expect(await chat.watch(KEY())).toMatchObject({ handoff: null, unsentNote: continuationPrompt('the note') });
    expect(notices).toEqual([HandoffMessage.noFreshSession]);

    await chat.send(KEY(), continuationPrompt('the note'));
    expect((await chat.watch(KEY())).unsentNote).toBeNull();
    chat.close();
  });

  it('keeps the note when Herdr refuses it in the fresh session', async () => {
    const fake = fakeHerdr();
    const chat = createService(fake);
    await chat.watch(KEY());
    await clearWithNote(chat, fake, 'the note');
    fake.pane.sessionId = NEXT_SESSION_ID;
    fake.failures.prompt = new HerdrCommandError(null);
    await chat.stepHandoffs();
    expect(notices).toEqual([HandoffMessage.noteFailed]);
    expect((await chat.watch(KEY())).unsentNote).toBeNull();
    expect((await chat.watch(NEXT_KEY())).unsentNote).toBe(continuationPrompt('the note'));
    chat.close();
  });

  it('types /clear at most once when Herdr refuses it, and says so', async () => {
    const fake = fakeHerdr();
    const chat = createService(fake);
    await chat.command(KEY(), 'handoff');
    fake.failures.prompt = new HerdrCommandError(null);
    await writeNote(chat, fake, 'the note');
    await chat.stepHandoffs();
    expect(notices).toEqual([HandoffMessage.clearFailed]);
    delete fake.failures.prompt;
    await chat.stepHandoffs();
    expect(fake.typed).toEqual([HANDOFF_PROMPT]);
    chat.close();
  });
});

describe('AgentChatService with a menu open in the terminal (ADR 0068)', () => {
  /** Claude Code 2.1.347's `/resume` picker, as Herdr read it while it said the session was idle. */
  const RESUME_SCREEN = [
    '❯ /clear',
    '▔'.repeat(60),
    '  Resume session',
    '  ⌕ type to search',
    '  ❯ Career pathways ERD session 10',
    '    52 minutes ago · HEAD · 1.2MB',
    '  ↑/↓ to navigate · space to preview · enter to resume · ctrl+a to show all projects · esc to close',
  ].join('\n');
  const MODEL_SCREEN = [
    '▔'.repeat(60),
    '  Select model',
    '  ❯ 1. Opus',
    '    2. Sonnet',
    '  enter to confirm · esc to exit',
  ].join('\n');

  function withMenu(screen = RESUME_SCREEN) {
    const fake = fakeHerdr('idle');
    fake.terminal.screen = screen;
    const screenReads = { count: 0 };
    const read = fake.herdr.screen;
    fake.herdr.screen = async () => {
      screenReads.count++;
      return read();
    };
    return { fake, screenReads };
  }

  it('shows the menu, its part of the screen and the keys its hint offers, while Herdr says idle', async () => {
    const { fake } = withMenu();
    const chat = createService(fake);

    const snapshot = await chat.watch(KEY());

    expect(snapshot).toMatchObject({ status: 'idle', screen: null });
    expect(snapshot.overlay?.screen).toBe(RESUME_SCREEN);
    expect(snapshot.overlay?.part.split('\n')[0]).toBe('  Resume session');
    expect(snapshot.overlay?.keys.map(({ key }) => key)).toEqual(['up', 'down', 'space', 'enter', 'ctrl+a', 'esc']);
    chat.close();
  });

  it('shows no menu at the input box, nor while Claude works or waits', async () => {
    for (const [status, screen] of [
      ['idle', IDLE_SCREEN],
      ['working', RESUME_SCREEN],
      ['blocked', RESUME_SCREEN],
    ] as const) {
      const fake = fakeHerdr(status);
      fake.terminal.screen = screen;
      const chat = createService(fake);
      expect((await chat.watch(KEY())).overlay).toBeNull();
      chat.close();
    }
  });

  it('reads the terminal at rest at every poll for a while, then every few seconds, and every poll while a menu shows', async () => {
    const { fake, screenReads } = withMenu(IDLE_SCREEN);
    const chat = createService(fake);
    await chat.watch(KEY());
    await chat.poll();
    expect(screenReads.count).toBe(2);

    elapsed += 10_000;
    await chat.poll();
    elapsed += 1000;
    await chat.poll();
    expect(screenReads.count).toBe(3);
    elapsed += 4000;
    await chat.poll();
    expect(screenReads.count).toBe(4);

    fake.terminal.screen = RESUME_SCREEN;
    elapsed += 5000;
    await chat.poll();
    elapsed += 1000;
    await chat.poll();
    expect(screenReads.count).toBe(6);
    chat.close();
  });

  it('shows a menu a command opens at the next poll', async () => {
    const { fake } = withMenu(IDLE_SCREEN);
    const chat = createService(fake);
    await chat.watch(KEY());
    elapsed += 60_000;
    await chat.poll();

    await chat.send(KEY(), '/resume');
    fake.terminal.screen = RESUME_SCREEN;
    elapsed += 1000;
    await chat.poll();

    expect(fake.typed).toEqual(['/resume']);
    expect((await chat.watch(KEY())).overlay?.hint).toContain('esc to close');
    chat.close();
  });

  it('types no message or command into a menu, and says to close it', async () => {
    const { fake } = withMenu();
    const chat = createService(fake);

    await expect(chat.send(KEY(), 'hello')).rejects.toThrow(ChatMessage.menuOpen);
    await expect(chat.command(KEY(), 'clear')).rejects.toThrow(ChatMessage.menuOpen);

    expect(fake.typed).toEqual([]);
    expect(fake.pressed).toEqual([]);
    chat.close();
  });

  it('presses a key the menu offers, typing Space, and Esc as Esc', async () => {
    const { fake } = withMenu();
    const chat = createService(fake);

    for (const key of ['down', 'enter', 'ctrl+a', 'space', 'esc'] as const) {
      await chat.pressTerminalKey(KEY(), key, RESUME_SCREEN);
    }

    expect(fake.pressed).toEqual([['down'], ['enter'], ['ctrl+a'], ['text: '], ['esc']]);
    chat.close();
  });

  it('presses no key the menu doesn’t offer, nor in a menu other than the one seen, nor once it has closed', async () => {
    const { fake } = withMenu();
    const chat = createService(fake);

    await expect(chat.pressTerminalKey(KEY(), 'ctrl+z', RESUME_SCREEN)).rejects.toThrow(ChatMessage.keyNotOffered);
    await expect(chat.pressTerminalKey(KEY(), 'tab', RESUME_SCREEN)).rejects.toThrow(ChatMessage.keyNotOffered);
    fake.terminal.screen = MODEL_SCREEN;
    await expect(chat.pressTerminalKey(KEY(), 'enter', RESUME_SCREEN)).rejects.toThrow(ChatMessage.menuChanged);
    fake.terminal.screen = IDLE_SCREEN;
    await expect(chat.pressTerminalKey(KEY(), 'enter', RESUME_SCREEN)).rejects.toThrow(ChatMessage.menuGone);
    await expect(chat.pressTerminalKey(KEY(), 'enter', IDLE_SCREEN)).rejects.toThrow(ChatMessage.menuGone);

    expect(fake.pressed).toEqual([]);
    chat.close();
  });

  it('follows the cursor moving within the menu the person saw', async () => {
    const { fake } = withMenu();
    const chat = createService(fake);
    fake.terminal.screen = RESUME_SCREEN.replace('  ❯ Career', '    Career');

    await chat.pressTerminalKey(KEY(), 'up', RESUME_SCREEN);

    expect(fake.pressed).toEqual([['up']]);
    chat.close();
  });

  it('presses nothing in a menu while Claude waits, and only moves or backs out while it works (ADR 0069)', async () => {
    const waiting = withMenu();
    waiting.fake.pane.status = 'blocked';
    const chat = createService(waiting.fake);
    await expect(chat.pressTerminalKey(KEY(), 'enter', RESUME_SCREEN)).rejects.toThrow(ChatMessage.blocked);
    await expect(chat.typeIntoTerminal(KEY(), 'BSA', RESUME_SCREEN)).rejects.toThrow(ChatMessage.blocked);
    expect(waiting.fake.pressed).toEqual([]);
    chat.close();

    const working = withMenu();
    working.fake.pane.status = 'working';
    const busy = createService(working.fake);
    await expect(busy.pressTerminalKey(KEY(), 'enter', RESUME_SCREEN)).rejects.toThrow(ChatMessage.keyNotOffered);
    await expect(busy.typeIntoTerminal(KEY(), 'BSA', RESUME_SCREEN)).rejects.toThrow(ChatMessage.terminalNoTyping);
    await busy.pressTerminalKey(KEY(), 'esc', RESUME_SCREEN);
    expect(working.fake.pressed).toEqual([['esc']]);
    busy.close();
  });

  it('types nothing into a menu without a search box, where letters and digits can pick a row', async () => {
    const { fake } = withMenu(MODEL_SCREEN);
    const chat = createService(fake);

    await expect(chat.typeIntoTerminal(KEY(), '1', MODEL_SCREEN)).rejects.toThrow(ChatMessage.noSearchBox);

    expect(fake.pressed).toEqual([]);
    chat.close();
  });

  it('presses nothing in another menu with the same hint, as one level deeper', async () => {
    const deeper = MODEL_SCREEN.replace('Select model', 'Select effort');
    const { fake } = withMenu(deeper);
    const chat = createService(fake);

    await expect(chat.pressTerminalKey(KEY(), 'enter', MODEL_SCREEN)).rejects.toThrow(ChatMessage.menuChanged);

    expect(fake.pressed).toEqual([]);
    chat.close();
  });

  it('keeps showing the menu when a read fails, and types no message into it then', async () => {
    const { fake } = withMenu();
    const chat = createService(fake);
    await chat.watch(KEY());
    fake.herdr.screen = async () => {
      throw new HerdrCommandError('timeout');
    };

    await chat.poll();

    expect((await chat.watch(KEY())).overlay?.title).toBe('Resume session');
    await expect(chat.send(KEY(), 'hello')).rejects.toThrow(ChatMessage.menuOpen);
    expect(fake.typed).toEqual([]);
    chat.close();
  });

  it('types no message when backing out of a prompt leaves a menu open', async () => {
    const fake = fakeHerdr('blocked');
    fake.terminal.screen = questionScreen('Which layout?', ['City', 'HQ']);
    fake.terminal.onKeys = () => {
      fake.pane.status = 'idle';
      fake.terminal.screen = RESUME_SCREEN;
    };
    const chat = createService(fake);

    await expect(chat.send(KEY(), 'hello')).rejects.toThrow(ChatMessage.menuOpen);

    expect(fake.pressed).toEqual([['esc']]);
    expect(fake.typed).toEqual([]);
    chat.close();
  });

  it('types one line into the menu, as into its search box', async () => {
    const { fake } = withMenu();
    const chat = createService(fake);

    await chat.typeIntoTerminal(KEY(), 'career', RESUME_SCREEN);

    expect(fake.pressed).toEqual([['text:career']]);
    chat.close();
  });

  it('types nothing empty, too long, over several lines or with control characters', async () => {
    const { fake } = withMenu();
    const chat = createService(fake);

    await expect(chat.typeIntoTerminal(KEY(), '  ', RESUME_SCREEN)).rejects.toThrow(ChatMessage.terminalTextEmpty);
    await expect(chat.typeIntoTerminal(KEY(), 'x'.repeat(201), RESUME_SCREEN)).rejects.toThrow(
      ChatMessage.terminalTextTooLong,
    );
    for (const text of ['one\ntwo', 'tab\there', 'esc\u001b[2J']) {
      await expect(chat.typeIntoTerminal(KEY(), text, RESUME_SCREEN)).rejects.toThrow(ChatMessage.terminalTextOneLine);
    }
    fake.terminal.screen = IDLE_SCREEN;
    await expect(chat.typeIntoTerminal(KEY(), 'career', RESUME_SCREEN)).rejects.toThrow(ChatMessage.menuGone);

    expect(fake.pressed).toEqual([]);
    chat.close();
  });
});

describe('AgentChatService with a screen it doesn’t recognise (ADR 0069)', () => {
  const VIM_SCREEN = ['fix the build', '~', '~', '~', '"notes.txt" 1L, 14B'].join('\n');
  const MENU_SCREEN = `${'▔'.repeat(60)}\n  Select model\n  ❯ 1. Opus\n  enter to confirm · esc to exit`;

  function showing(screen: string, status: HerdrAgentStatus = 'idle') {
    const fake = fakeHerdr(status);
    fake.terminal.screen = screen;
    let reads = 0;
    const read = fake.herdr.screen;
    fake.herdr.screen = async () => {
      reads++;
      return read();
    };
    return { fake, reads: () => reads };
  }

  /** Watches the session for two polls, as the drawer does once it shows, so a screen read twice can show. */
  async function watchTwice(chat: AgentChatService): Promise<AgentChatSnapshot> {
    await chat.watch(KEY());
    return chat.watch(KEY());
  }

  it('shows the terminal once two reads in a row show it, offering the keypad and typing at rest', async () => {
    for (const status of ['idle', 'done'] as const) {
      const { fake } = showing(VIM_SCREEN, status);
      const chat = createService(fake);
      expect((await chat.watch(KEY())).fallback).toBeNull();
      const { fallback } = await chat.watch(KEY());
      expect(fallback).toMatchObject({ screen: VIM_SCREEN, canType: true });
      expect(fallback?.keys).toContain('enter');
      chat.close();
    }
  });

  it('offers only the arrows and Esc, and no typing, while Claude works, a menu among what it shows', async () => {
    for (const screen of [VIM_SCREEN, MENU_SCREEN]) {
      const { fake } = showing(screen, 'working');
      const chat = createService(fake);
      const { fallback, overlay } = await watchTwice(chat);
      expect(overlay).toBeNull();
      expect(fallback).toMatchObject({ keys: ['up', 'down', 'left', 'right', 'esc'], canType: false });
      chat.close();
    }
  });

  it('offers only Esc on an open question of the session, whatever Herdr says', async () => {
    const question = questionScreen('Which layout?', ['City', 'HQ']).replace('esc to cancel', 'esc to cancel · more');
    await appendFile(transcript, askLine('Which layout?', ['City', 'HQ']));
    const { fake } = showing(question);
    const chat = createService(fake);

    expect((await watchTwice(chat)).fallback).toMatchObject({ keys: ['esc'], canType: false });
    await expect(chat.pressTerminalKey(KEY(), 'enter', question)).rejects.toThrow(ChatMessage.keyNotOffered);
    await expect(chat.typeIntoTerminal(KEY(), '2', question)).rejects.toThrow(ChatMessage.terminalNoTyping);
    expect(fake.pressed).toEqual([]);
    chat.close();
  });

  it('shows nothing of it at the input box, at a menu at rest, or while Claude waits', async () => {
    for (const screen of [IDLE_SCREEN, MENU_SCREEN]) {
      const { fake } = showing(screen);
      const chat = createService(fake);
      expect((await watchTwice(chat)).fallback).toBeNull();
      chat.close();
    }
    const { fake } = showing(VIM_SCREEN, 'blocked');
    const chat = createService(fake);
    expect(await watchTwice(chat)).toMatchObject({ status: 'blocked', screen: VIM_SCREEN, fallback: null });
    chat.close();
  });

  it('reads the terminal every few seconds while Claude works, and at every poll while it shows something else', async () => {
    const { fake, reads } = showing(WORKING_SCREEN, 'working');
    const chat = createService(fake);
    await chat.watch(KEY());
    elapsed += 10_000;
    await chat.poll();
    elapsed += 1000;
    await chat.poll();
    expect(reads()).toBe(2);

    fake.terminal.screen = VIM_SCREEN;
    elapsed += 4000;
    await chat.poll();
    elapsed += 1000;
    await chat.poll();
    expect(reads()).toBe(4);
    chat.close();
  });

  it('drops the screen when a read fails while Claude works, rather than show it stale', async () => {
    const { fake } = showing(VIM_SCREEN, 'working');
    const chat = createService(fake);
    await watchTwice(chat);
    fake.herdr.screen = async () => {
      throw new HerdrCommandError('timeout');
    };

    expect((await chat.watch(KEY())).fallback).toBeNull();
    chat.close();
  });

  it('presses a key it offers and types a line at rest, while the very screen seen still shows', async () => {
    const { fake } = showing(VIM_SCREEN);
    const chat = createService(fake);

    await chat.pressTerminalKey(KEY(), 'esc', VIM_SCREEN);
    await chat.typeIntoTerminal(KEY(), ':wq', VIM_SCREEN);
    await chat.pressTerminalKey(KEY(), 'enter', VIM_SCREEN);

    expect(fake.pressed).toEqual([['esc'], ['text::wq'], ['enter']]);
    chat.close();
  });

  it('neither picks nor types while Claude works, so nothing lands in an input box it doesn’t know', async () => {
    const { fake } = showing(VIM_SCREEN, 'working');
    const chat = createService(fake);

    await expect(chat.pressTerminalKey(KEY(), 'enter', VIM_SCREEN)).rejects.toThrow(ChatMessage.keyNotOffered);
    await expect(chat.typeIntoTerminal(KEY(), 'hello', VIM_SCREEN)).rejects.toThrow(ChatMessage.terminalNoTyping);
    await chat.pressTerminalKey(KEY(), 'down', VIM_SCREEN);

    expect(fake.pressed).toEqual([['down']]);
    chat.close();
  });

  it('presses nothing off the keypad, on a screen changed in any way, once the input box is back, or while Claude waits', async () => {
    const { fake } = showing(VIM_SCREEN);
    const chat = createService(fake);

    await expect(chat.pressTerminalKey(KEY(), 'ctrl+a', VIM_SCREEN)).rejects.toThrow(ChatMessage.keyNotOffered);
    fake.terminal.screen = VIM_SCREEN.replace('1L', '2L');
    await expect(chat.pressTerminalKey(KEY(), 'enter', VIM_SCREEN)).rejects.toThrow(ChatMessage.terminalChanged);
    fake.terminal.screen = IDLE_SCREEN;
    await expect(chat.typeIntoTerminal(KEY(), 'hello', VIM_SCREEN)).rejects.toThrow(ChatMessage.terminalBack);
    fake.terminal.screen = VIM_SCREEN;
    fake.pane.status = 'blocked';
    await expect(chat.pressTerminalKey(KEY(), 'enter', VIM_SCREEN)).rejects.toThrow(ChatMessage.blocked);
    await expect(chat.pressTerminalKey(KEY(), 'enter', IDLE_SCREEN)).rejects.toThrow(ChatMessage.menuGone);

    expect(fake.pressed).toEqual([]);
    chat.close();
  });

  it('waits for two reads of it in a row, whatever showed before: a menu, a prompt Claude waited at, or no read', async () => {
    const { fake } = showing(MENU_SCREEN);
    const chat = createService(fake);
    await watchTwice(chat);
    fake.terminal.screen = VIM_SCREEN;
    expect((await chat.watch(KEY())).fallback).toBeNull();
    expect((await chat.watch(KEY())).fallback).not.toBeNull();

    fake.pane.status = 'blocked';
    await watchTwice(chat);
    fake.pane.status = 'idle';
    expect((await chat.watch(KEY())).fallback).toBeNull();
    chat.close();
  });

  it('presses Esc on the prompt it offers only Esc on', async () => {
    const question = questionScreen('Which layout?', ['City', 'HQ']).replace('esc to cancel', 'esc to cancel · more');
    await appendFile(transcript, askLine('Which layout?', ['City', 'HQ']));
    const { fake } = showing(question, 'working');
    const chat = createService(fake);
    await watchTwice(chat);

    await chat.pressTerminalKey(KEY(), 'esc', question);

    expect(fake.pressed).toEqual([['esc']]);
    chat.close();
  });

  it('types no message into it while Claude works', async () => {
    const { fake } = showing(VIM_SCREEN, 'working');
    const chat = createService(fake);

    await expect(chat.send(KEY(), 'hello')).rejects.toThrow(ChatMessage.terminalBusy);

    expect(fake.typed).toEqual([]);
    chat.close();
  });

  it('shows nothing of it and presses nothing during a handoff', async () => {
    const { fake } = showing(IDLE_SCREEN);
    const chat = createService(fake);
    await chat.watch(KEY());
    await chat.command(KEY(), 'handoff');
    fake.terminal.screen = VIM_SCREEN;

    expect((await watchTwice(chat)).fallback).toBeNull();
    await expect(chat.pressTerminalKey(KEY(), 'esc', VIM_SCREEN)).rejects.toThrow(ChatMessage.handoffRunning);
    expect(fake.pressed).toEqual([]);
    chat.close();
  });
});
