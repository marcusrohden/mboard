import { describe, expect, it } from 'vitest';
import {
  MAX_CHAT_ENTRIES,
  NO_HANDOFF_NOTE,
  foldChat,
  handoffNoteOf,
  hasControlCharacters,
  herdrAgentForSession,
  herdrStatusesBySession,
  isInputBoxShownOn,
  isSameScreenExactly,
  terminalFallbackOf,
  isPromptShownOn,
  isTerminalKey,
  terminalOverlayOf,
  openQuestionsOf,
  promptPartOf,
  shownQuestionOf,
  readHandoffNote,
  withoutControlCharacters,
  promptDigitKeys,
  promptRowCount,
  type HerdrAgentStatus,
} from './agentChat';

const at = (seconds: number) => new Date(Date.UTC(2026, 11, 13, 9, 0, seconds)).toISOString();

const typed = (uuid: string, content: unknown, extra: Record<string, unknown> = {}) => ({
  type: 'user',
  uuid,
  timestamp: at(0),
  message: { role: 'user', content },
  ...extra,
});
const reply = (uuid: string, content: unknown[]) => ({
  type: 'assistant',
  uuid,
  timestamp: at(1),
  message: { model: 'claude-opus-5-5', content },
});

describe('foldChat', () => {
  it('shows what the person typed, Claude’s replies and a line per tool call, in order', () => {
    const chat = foldChat(
      [],
      [
        typed('u1', 'fix the build <system-reminder>ignore me</system-reminder>'),
        reply('a1', [
          { type: 'thinking', thinking: '' },
          { type: 'text', text: 'Looking at it.' },
          { type: 'tool_use', id: 't1', name: 'Bash', input: { description: 'Run tests', command: 'pnpm test' } },
        ]),
        typed('u2', [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }]),
        reply('a2', [{ type: 'text', text: 'Fixed.' }]),
      ],
    );
    expect(chat.map((entry) => [entry.kind, 'text' in entry ? entry.text : 'name' in entry ? entry.name : ''])).toEqual(
      [
        ['you', 'fix the build'],
        ['claude', 'Looking at it.'],
        ['tool', 'Bash'],
        ['claude', 'Fixed.'],
      ],
    );
    expect(chat[2]).toMatchObject({ summary: 'Run tests', id: 'a1:2' });
  });

  it('leaves out notes, side chains, and turns that were only what the harness added', () => {
    expect(
      foldChat(
        [],
        [
          typed('u1', 'note', { isMeta: true }),
          typed('u2', 'side', { isSidechain: true }),
          typed('u3', '<task-notification><task-id>b1</task-id></task-notification>'),
        ],
      ),
    ).toEqual([]);
  });

  it('marks where the conversation was compacted', () => {
    expect(foldChat([], [{ type: 'system', subtype: 'compact_boundary', uuid: 's1' }])).toEqual([
      { kind: 'compacted', id: 's1:0', at: null },
    ]);
  });

  it('keeps only the latest lines', () => {
    const many = Array.from({ length: MAX_CHAT_ENTRIES + 10 }, (_, index) => typed(`u${index}`, `message ${index}`));
    const chat = foldChat([], many);
    expect(chat).toHaveLength(MAX_CHAT_ENTRIES);
    expect(chat[0]).toMatchObject({ text: 'message 10' });
  });

  it('keeps pasted text, which is how Herdr types every message', () => {
    const chat = foldChat(
      [],
      [typed('u1', 'look at this: <pasted_content id="c0fd">\nMap<string, number>\n</pasted_content>')],
    );
    expect(chat).toMatchObject([{ kind: 'you', text: 'look at this: Map<string, number>' }]);
  });

  it('shows a question Claude asks, waiting, then with the answer the person gave', () => {
    const ask = reply('a1', [
      {
        type: 'tool_use',
        id: 'q1',
        name: 'AskUserQuestion',
        input: {
          questions: [
            {
              question: 'Which layout?',
              header: 'Layout',
              multiSelect: false,
              options: [
                { label: 'City', description: 'The street' },
                { label: 'HQ', description: 'The room' },
              ],
            },
          ],
        },
      },
    ]);
    const asked = foldChat([], [ask]);
    expect(asked).toMatchObject([
      {
        kind: 'question',
        toolUseId: 'q1',
        answer: null,
        questions: [{ header: 'Layout', question: 'Which layout?', isMultiSelect: false }],
      },
    ]);
    expect(openQuestionsOf(asked).map((entry) => entry.toolUseId)).toEqual(['q1']);

    const answered = foldChat(asked, [
      typed('u1', [{ type: 'tool_result', tool_use_id: 'q1', content: 'The user answered' }], {
        toolUseResult: { questions: [], answers: { 'Which layout?': 'HQ' } },
      }),
    ]);
    expect(answered).toMatchObject([
      { kind: 'question', answer: { kind: 'answered', answers: { 'Which layout?': 'HQ' } } },
    ]);
    expect(openQuestionsOf(answered)).toEqual([]);
  });

  it('marks a question declined when its result is an error', () => {
    const chat = foldChat(
      [],
      [
        reply('a1', [
          {
            type: 'tool_use',
            id: 'q1',
            name: 'AskUserQuestion',
            input: { questions: [{ question: 'Go?', options: [{ label: 'Yes' }] }] },
          },
        ]),
        typed('u1', [{ type: 'tool_result', tool_use_id: 'q1', content: 'rejected', is_error: true }]),
      ],
    );
    expect(chat).toMatchObject([{ kind: 'question', answer: { kind: 'declined' } }]);
  });

  it('unwraps pasted text whose closing tag carries the id too', () => {
    const chat = foldChat(
      [],
      [typed('u1', '\n\n<pasted_content id="8e93">\nopen the chat\n</pasted_content id="8e93">')],
    );
    expect(chat).toMatchObject([{ kind: 'you', text: 'open the chat' }]);
  });

  it('shows a message sent while Claude was busy, and leaves out background task notices', () => {
    const queued = (uuid: string, attachment: Record<string, unknown>) => ({
      type: 'attachment',
      uuid,
      timestamp: at(2),
      attachment: { type: 'queued_command', ...attachment },
    });
    const chat = foldChat(
      [],
      [
        { type: 'queue-operation', operation: 'enqueue', content: 'also do the docs' },
        queued('q1', { commandMode: 'prompt', prompt: 'also do the docs' }),
        queued('q2', { commandMode: 'prompt', prompt: [{ type: 'text', text: 'and the tests' }] }),
        queued('q3', { commandMode: 'task-notification', prompt: '<task-notification>done</task-notification>' }),
      ],
    );
    expect(chat.map((entry) => [entry.kind, 'text' in entry ? entry.text : ''])).toEqual([
      ['you', 'also do the docs'],
      ['you', 'and the tests'],
    ]);
  });

  it('shows shell and Claude Code commands as they were typed, without their output', () => {
    const chat = foldChat(
      [],
      [
        typed('u1', '<bash-input> git status </bash-input>'),
        typed('u2', '<bash-stdout>On branch main</bash-stdout><bash-stderr></bash-stderr>'),
        typed(
          'u3',
          '<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>the branch</command-args>',
        ),
        typed(
          'u4',
          '<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>',
        ),
        typed('u5', '<local-command-stdout>Cleared</local-command-stdout>'),
      ],
    );
    expect(chat.map((entry) => ('text' in entry ? entry.text : ''))).toEqual([
      '!git status',
      '/review the branch',
      '/clear',
    ]);
  });

  it('leaves out compaction summaries and the note an interrupted turn leaves', () => {
    expect(
      foldChat(
        [],
        [
          typed('u1', 'This session is being continued from a previous conversation.', { isCompactSummary: true }),
          typed('u2', [{ type: 'text', text: '[Request interrupted by user]' }]),
          typed('u3', '[Request interrupted by user for tool use]'),
        ],
      ),
    ).toEqual([]);
  });
});

/** A question tool call, as Claude Code writes it to the transcript, asking `questions` by their tag. */
function askBlock(id: string, questions: readonly { header: string; question: string; labels: readonly string[] }[]) {
  return {
    type: 'tool_use',
    id,
    name: 'AskUserQuestion',
    input: {
      questions: questions.map(({ header, question, labels }) => ({
        header,
        question,
        multiSelect: false,
        options: labels.map((label) => ({ label, description: 'Test answer.' })),
      })),
    },
  };
}

const CALL_A = askBlock('call-a', [
  { header: 'Colour', question: 'Test call A, question 1 of 2: pick any colour.', labels: ['Red', 'Blue'] },
  { header: 'Size', question: 'Test call A, question 2 of 2: pick any size.', labels: ['Small', 'Large'] },
]);
const CALL_B = askBlock('call-b', [
  {
    header: 'Fruit',
    question: 'Test call B (a separate call right after A): pick any fruit.',
    labels: ['Apple', 'Pear'],
  },
]);

/** What Claude Code 2.1 showed for call A while call B, made in the same message, waited behind it. */
const CALL_A_SCREEN = [
  ' Ask  Colour   Size   Submit',
  '',
  ' Test call A, question 1 of 2: pick any colour.',
  '❯ 1. Red',
  '     Test answer.',
  '  2. Blue',
  '     Test answer.',
  '  3. Type something else',
  '',
  '↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel',
].join('\n');

const CALL_A_REVIEW = [
  ' Ask  Colour ✔   Size ✔   Submit',
  '',
  ' Colour:  Red',
  ' Size:    Large',
  '',
  ' ❯ 1. Submit answers',
  '   2. Cancel',
  '',
  ' ↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel',
].join('\n');

const CALL_B_SCREEN = [
  ' Test call B (a separate call right after A): pick any fruit.',
  '❯ 1. Apple',
  '     Test answer.',
  '  2. Pear',
  '     Test answer.',
  '  3. Type something else',
  '',
  '↑/↓ to navigate · enter to select · esc to cancel',
].join('\n');

const answered = (toolUseId: string) =>
  typed(`u-${toolUseId}`, [{ type: 'tool_result', tool_use_id: toolUseId, content: 'The user answered' }], {
    toolUseResult: { questions: [], answers: {} },
  });

describe('open questions', () => {
  const bothAsked = foldChat(
    [],
    [reply('a0', [{ type: 'text', text: 'Two calls coming.' }]), reply('a1', [CALL_A, CALL_B])],
  );

  it('counts every question call Claude made that has no answer yet, oldest first', () => {
    expect(openQuestionsOf(bothAsked).map((entry) => entry.toolUseId)).toEqual(['call-a', 'call-b']);
    const afterA = foldChat(bothAsked, [answered('call-a')]);
    expect(openQuestionsOf(afterA).map((entry) => entry.toolUseId)).toEqual(['call-b']);
    expect(openQuestionsOf(foldChat(afterA, [answered('call-b')]))).toEqual([]);
  });

  it('stops counting a question call left unanswered once Claude writes again, but not for a message the person queued', () => {
    const queued = foldChat(bothAsked, [typed('u2', 'and also this')]);
    expect(openQuestionsOf(queued).map((entry) => entry.toolUseId)).toEqual(['call-a', 'call-b']);
    const movedOn = foldChat(queued, [reply('a2', [{ type: 'text', text: 'Carrying on without them.' }])]);
    expect(openQuestionsOf(movedOn)).toEqual([]);
    const compacted = foldChat(bothAsked, [{ type: 'system', subtype: 'compact_boundary', uuid: 'c1' }]);
    expect(openQuestionsOf(compacted)).toEqual([]);
  });

  it('shows whichever open call the terminal shows, whatever order the calls were made in', () => {
    expect(shownQuestionOf(bothAsked, CALL_A_SCREEN)).toMatchObject({
      toolUseId: 'call-a',
      activeIndex: 0,
      step: { kind: 'question' },
    });
    expect(shownQuestionOf(bothAsked, CALL_A_REVIEW)).toMatchObject({
      toolUseId: 'call-a',
      activeIndex: 2,
      step: { kind: 'review', review: { answers: ['Red', 'Large'] } },
    });
    expect(shownQuestionOf(bothAsked, CALL_B_SCREEN)).toMatchObject({ toolUseId: 'call-b', activeIndex: 0 });
    const afterA = foldChat(bothAsked, [answered('call-a')]);
    expect(shownQuestionOf(afterA, CALL_B_SCREEN)).toMatchObject({ toolUseId: 'call-b' });
    expect(shownQuestionOf(afterA, CALL_A_SCREEN)).toBeNull();
  });

  it('shows no card when the terminal shows none of the open calls, or more than one could be it', () => {
    expect(shownQuestionOf(bothAsked, 'Do you want to proceed?\n❯ 1. Yes\n  2. No')).toBeNull();
    const twice = foldChat([], [reply('a1', [CALL_B, { ...CALL_B, id: 'call-b-again' }])]);
    expect(shownQuestionOf(twice, CALL_B_SCREEN)).toBeNull();
  });
});

describe('readHandoffNote', () => {
  const ASK = 'Write a handoff note.\nChange nothing.';
  const ended = (uuid: string, content: unknown[]) => {
    const entry = reply(uuid, content);
    return { ...entry, message: { ...entry.message, stop_reason: 'end_turn' } };
  };
  const asked = typed('ask', `<pasted_content id="p1">${ASK}</pasted_content>`);

  it('reads what Claude writes after its last tool call, once its turn ends, however long the conversation', () => {
    const before = Array.from({ length: MAX_CHAT_ENTRIES + 50 }, (_, index) =>
      ended(`old${index}`, [{ type: 'text', text: `old reply ${index}` }]),
    );
    let reading = readHandoffNote(NO_HANDOFF_NOTE, before, ASK);
    expect(handoffNoteOf(reading)).toBeNull();

    reading = readHandoffNote(
      reading,
      [
        asked,
        reply('a1', [{ type: 'text', text: 'Let me look first.' }]),
        reply('a2', [{ type: 'tool_use', id: 't', name: 'Read', input: {} }]),
        typed('r1', [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }]),
        reply('a3', [{ type: 'text', text: '## Goal' }]),
      ],
      ASK,
    );
    expect(handoffNoteOf(reading)).toBeNull();
    reading = readHandoffNote(reading, [ended('a4', [{ type: 'text', text: 'Ship it.' }])], ASK);
    expect(handoffNoteOf(reading)).toBe('## Goal\n\nShip it.');
  });

  it('ignores replies before the ask and side chains after it', () => {
    const reading = readHandoffNote(
      NO_HANDOFF_NOTE,
      [
        ended('a0', [{ type: 'text', text: 'stale' }]),
        typed('u1', 'Write a handoff note.   Change nothing.'),
        { ...ended('s1', [{ type: 'text', text: 'side' }]), isSidechain: true },
      ],
      ASK,
    );
    expect(reading).toEqual({ state: 'writing', parts: [], endedBy: null });
  });

  it.each([
    ['an interrupt', 'abandoned', typed('i1', [{ type: 'text', text: '[Request interrupted by user]' }])],
    [
      'an API error',
      'failed',
      { ...ended('e1', [{ type: 'text', text: 'API Error: overloaded' }]), isApiErrorMessage: true },
    ],
    [
      'a usage limit',
      'failed',
      {
        ...ended('e2', [{ type: 'text', text: 'Limit reached' }]),
        message: { model: '<synthetic>', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Limit reached' }] },
      },
    ],
    ['another message', 'abandoned', typed('u2', 'actually, wait')],
  ])('gives up the note on %s', (_case, state, entry) => {
    const reading = readHandoffNote(
      NO_HANDOFF_NOTE,
      [
        asked,
        reply('a1', [{ type: 'text', text: 'Let me check git status first.' }]),
        entry,
        ended('a2', [{ type: 'text', text: 'ok' }]),
      ],
      ASK,
    );
    expect(reading.state).toBe(state);
    expect(handoffNoteOf(reading)).toBeNull();
  });

  it('keeps every block of the message that ended the turn, and nothing after it', () => {
    const block = (uuid: string, id: string, content: unknown[]) => {
      const entry = ended(uuid, content);
      return { ...entry, message: { ...entry.message, id } };
    };
    const reading = readHandoffNote(
      NO_HANDOFF_NOTE,
      [
        asked,
        block('b1', 'msg_1', [{ type: 'thinking', thinking: '' }]),
        block('b2', 'msg_1', [{ type: 'text', text: '## The note' }]),
        typed('n1', '<task-notification><task-id>t</task-id></task-notification>'),
        { ...typed('m1', 'Another Claude session sent a message'), isMeta: true },
        block('b3', 'msg_2', [{ type: 'tool_use', id: 't', name: 'Read', input: {} }]),
        block('b4', 'msg_3', [{ type: 'text', text: 'Background tests passed.' }]),
      ],
      ASK,
    );
    expect(reading.state).toBe('final');
    expect(handoffNoteOf(reading)).toBe('## The note');
  });

  it('abandons a note the person follows with a message of their own', () => {
    const reading = readHandoffNote(
      NO_HANDOFF_NOTE,
      [
        asked,
        ended('a1', [{ type: 'text', text: 'NOTE' }]),
        typed('u2', 'also cover X'),
        ended('a2', [{ type: 'text', text: 'ok' }]),
      ],
      ASK,
    );
    expect(reading.state).toBe('abandoned');
    expect(handoffNoteOf(reading)).toBeNull();
  });

  it('tells the blocks of one message apart by request when they carry no message id', () => {
    const block = (uuid: string, content: unknown[]) => ({ ...ended(uuid, content), requestId: 'req_1' });
    const reading = readHandoffNote(
      NO_HANDOFF_NOTE,
      [asked, block('b1', [{ type: 'thinking', thinking: '' }]), block('b2', [{ type: 'text', text: 'The note.' }])],
      ASK,
    );
    expect(handoffNoteOf(reading)).toBe('The note.');
  });

  it('drops a preamble before a server tool call too', () => {
    const reading = readHandoffNote(
      NO_HANDOFF_NOTE,
      [
        asked,
        reply('a1', [
          { type: 'text', text: 'Searching first.' },
          { type: 'server_tool_use', id: 's', name: 'web_search' },
        ]),
        ended('a2', [{ type: 'text', text: 'The note.' }]),
      ],
      ASK,
    );
    expect(handoffNoteOf(reading)).toBe('The note.');
  });
});

describe('pasted text', () => {
  it('is never read as a command, shell output or a harness block', () => {
    const chat = foldChat(
      [],
      [
        typed(
          'u1',
          'why? <pasted_content id="p1"><bash-stdout>log</bash-stdout> <command-name>/x</command-name></pasted_content>',
        ),
        typed('u2', '<pasted_content id="p2"><system-reminder>quoted</system-reminder></pasted_content>'),
      ],
    );
    expect(chat.map((entry) => ('text' in entry ? entry.text : ''))).toEqual([
      'why? <bash-stdout>log</bash-stdout> <command-name>/x</command-name>',
      '<system-reminder>quoted</system-reminder>',
    ]);
  });
});

describe('control characters', () => {
  it('allows newlines and tabs, and finds or removes the rest', () => {
    expect(hasControlCharacters('one\ntwo\tthree')).toBe(false);
    expect(hasControlCharacters('nul\u0000')).toBe(true);
    expect(hasControlCharacters('esc\u001b[2J')).toBe(true);
    expect(hasControlCharacters('csi\u009b2J')).toBe(true);
    expect(hasControlCharacters('café ü')).toBe(false);
    expect(withoutControlCharacters('a\u0000b\u001bc\nd\u007f')).toBe('abc\nd');
  });
});

describe('promptRowCount', () => {
  it('counts the rows of the prompt at the bottom of the screen, descriptions between them', () => {
    const permission = 'Do you want to proceed?\n❯ 1. Yes\n  2. Yes, and don’t ask again\n  3. No';
    expect(promptRowCount(permission)).toBe(3);
    const question = '│ Which one?\n❯ 1. A\n     about A\n  2. B\n  3. C\n  4. D\n  5. Type something else';
    expect(promptRowCount(question)).toBe(5);
  });

  it('leaves out a numbered list in Claude’s text above the prompt', () => {
    const plan = '⏺ The plan:\n  1. one\n  2. two\n  3. three\n  4. four\n  5. five\n  6. six\n  7. seven';
    expect(promptRowCount(`${plan}\n\nGo ahead?\n❯ 1. Yes\n  2. No`)).toBe(2);
  });

  it('gives three when no row shows, and never more than nine', () => {
    expect(promptRowCount('Press Enter to continue')).toBe(3);
    const many = Array.from({ length: 12 }, (_, index) => `  ${index + 1}. Row`).join('\n');
    expect(promptRowCount(many)).toBe(9);
  });

  it('gives the digit keys for those rows', () => {
    expect(promptDigitKeys('❯ 1. Yes\n  2. No')).toEqual(['1', '2']);
  });
});

/** The bottom of a Claude Code 2.1 pane while Claude works, as Herdr read it. */
const WORKING_PANE = [
  '· Bootstrapping… (38s · ↓ 3.3k tokens)',
  '  ⎿  Tip: Use /btw to ask a side question without interrupting Claude',
  '─'.repeat(60),
  '❯',
  '─'.repeat(60),
  '  Opus 5.5 | [█████░░░░░░░░░░░░░░░] 28% | 5h: 18% / 7d: 10%',
  '  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt · ← 1 agent',
].join('\n');

/** The bottom of an idle Claude Code 2.1 pane, as Herdr read it, with a draft in its input box. */
const IDLE_PANE_WITH_DRAFT = [
  '⏺ Declined to answer Claude’s questions:',
  '  ⎿  · Which layout? (City / HQ)',
  '─'.repeat(60),
  '❯ 1. Read the file',
  '─'.repeat(60),
  '  Opus 5.5 | [█░░░░░░░░░░░░░░░░░░░] 9% | 5h: 2% / 7d: 8%',
  '  ⏵⏵ auto mode on (shift+tab to cycle) · ← 1 agent',
].join('\n');

/** A question at the bottom of a Claude Code 2.1 pane, as Herdr read it. */
const QUESTION_PANE = [
  '⏺ Asking about the ties.',
  '─'.repeat(60),
  '  Ask · Tie shape',
  '  │ Should the tie bars stay flat?',
  '  ❯ 1. 45° struts (Recommended)',
  '       Each bar climbs at 45°.',
  '    2. Keep flat bars',
  '       Test-print as is.',
  '    3. Type something else',
  '  ↑/↓ to navigate · enter to select · esc to cancel',
].join('\n');

describe('isPromptShownOn', () => {
  it('sees a prompt drawn at the bottom of the screen, above its keys hint', () => {
    expect(isPromptShownOn(QUESTION_PANE)).toBe(true);
    expect(isPromptShownOn(CALL_A_SCREEN)).toBe(true);
    expect(isPromptShownOn(CALL_A_REVIEW)).toBe(true);
    expect(isPromptShownOn(`${QUESTION_PANE}\n\n   `)).toBe(true);
    const wrapped = QUESTION_PANE.replace(' · esc to cancel', ' · esc to\n  cancel');
    expect(isPromptShownOn(wrapped)).toBe(true);
    expect(isPromptShownOn(QUESTION_PANE.replace('esc to cancel', 'esc to cancel · more'))).toBe(false);
  });

  it('sees none at the input box, even with a numbered draft, nor while Claude works, nor in an empty read', () => {
    expect(isPromptShownOn(IDLE_PANE_WITH_DRAFT)).toBe(false);
    expect(isPromptShownOn(WORKING_PANE)).toBe(false);
    expect(isPromptShownOn('')).toBe(false);
  });

  it('sees none in a prompt quoted above the input box, in Claude’s text or a tool’s output', () => {
    const quoted = `${QUESTION_PANE}\n${IDLE_PANE_WITH_DRAFT}`;
    expect(isPromptShownOn(quoted)).toBe(false);
    expect(isPromptShownOn(`${QUESTION_PANE}\n${WORKING_PANE}`)).toBe(false);
  });
});

describe('promptPartOf', () => {
  it('keeps what a prompt asks, below the last rule, whatever the screen shows above it', () => {
    expect(promptPartOf(QUESTION_PANE)).toContain('Should the tie bars stay flat?');
    expect(promptPartOf(QUESTION_PANE)).not.toContain('Asking about the ties');
    expect(promptPartOf(`Other text\n${QUESTION_PANE}`)).toBe(promptPartOf(QUESTION_PANE));
  });
});

/** Claude Code 2.1.347's `/resume` picker filling the bottom of a pane, as Herdr read it while it said idle. */
const RESUME_PICKER_PANE = [
  '❯ /clear',
  '▔'.repeat(60),
  '  Resume session',
  '  ⌕ type to search',
  '    BSA',
  '  ❯ Career pathways ERD session 10',
  '    52 minutes ago · HEAD · 1.2MB',
  '    BSA project root workspace',
  '    3 hours ago · HEAD · 2.7MB',
  '    /clear',
  '    1 day ago · HEAD · 2.6KB',
  '  ↑/↓ to navigate · space to preview · enter to resume · ctrl+a to show all projects · ctrl+b to only show current branch · ctrl+r to rename · esc to close',
].join('\n');

/** An idle Claude Code 2.1.347 pane, as Herdr read it, with a notice above its input box. */
const IDLE_PANE = [
  '  I added a comment with the PR link to the board task and left it in In progress.',
  '✻ Churned for 4h 29m 45s · done 5:52 PM',
  '                         new task? /clear to save 324.8k tokens · ✔ Update installed · /restart to apply',
  '─'.repeat(60),
  '❯ merge the PR',
  '─'.repeat(60),
  '  Opus 5.5 | [██████░░░░░░░░░░░░░░] 32% | 7d: 13%',
  '  ⏵⏵ auto mode on (shift+tab to cycle) · PR #17 · ← 1 agent',
].join('\n');

/** A named session at rest under a recap, as Herdr read it: the session's title sits in the input box's top rule. */
const NAMED_IDLE_PANE = [
  '  To check it, submit a UAT run, then press "Download PDF summary" on the results screen.',
  '✻ Brewed for 36s · done 4:06 PM · 2 messages hidden (/focus to show)',
  '※ recap: We’re polishing the UAT testing wizard in the delivery portal, and I just fixed',
  '  the "Download PDF summary" coming out empty. Next, submit a UAT run.',
  `${'─'.repeat(40)} Stack9 test case image uploads ─`,
  '❯',
  '─'.repeat(60),
  '  Opus 5.5 | [███░░░░░░░░░░░░░░░░░] 15% | 5h: 7% / 7d: 16%',
  '  ⏵⏵ auto mode on (shift+tab to cycle) · ← 1 agent',
].join('\n');

describe('isInputBoxShownOn', () => {
  it('sees Claude Code’s input box at the bottom of the screen, idle or working, with or without a draft', () => {
    expect(isInputBoxShownOn(IDLE_PANE)).toBe(true);
    expect(isInputBoxShownOn(IDLE_PANE_WITH_DRAFT)).toBe(true);
    expect(isInputBoxShownOn(WORKING_PANE)).toBe(true);
    expect(isInputBoxShownOn(`${IDLE_PANE}\n\n  `)).toBe(true);
  });

  it('sees it with the session’s title in its top rule, under a recap, at rest or working', () => {
    expect(NAMED_IDLE_PANE).toContain('Stack9 test case image uploads');
    expect(isInputBoxShownOn(NAMED_IDLE_PANE)).toBe(true);
    expect(terminalFallbackOf(NAMED_IDLE_PANE, { isWorking: false, isPrompt: false })).toBeNull();
    const working = NAMED_IDLE_PANE.replace('· ← 1 agent', '· esc to interrupt');
    expect(working).toContain('esc to interrupt');
    expect(isInputBoxShownOn(working)).toBe(true);
  });

  it('sees it under a titled rule as short as a narrow pane leaves', () => {
    const narrow = NAMED_IDLE_PANE.replace(/^─+ Stack9/mu, '── Stack9');
    expect(narrow).toContain('\n── Stack9');
    expect(isInputBoxShownOn(narrow)).toBe(true);
  });

  it('doesn’t take a titled rule for the input box over a menu with its keys hint', () => {
    const menu = [
      `${'─'.repeat(40)} Stack9 test case image uploads ─`,
      '❯ 1. Default (recommended)',
      '  2. Opus',
      '─'.repeat(60),
      '  Enter to confirm · Esc to exit',
    ].join('\n');
    expect(isInputBoxShownOn(menu)).toBe(false);
  });

  it('doesn’t take a titled line for the input box’s top rule unless the ❯ row is right under it', () => {
    const apart = NAMED_IDLE_PANE.replace(
      ' Stack9 test case image uploads ─\n❯',
      ' Stack9 test case image uploads ─\n  text\n❯',
    );
    expect(apart).toContain('\n  text\n❯');
    expect(isInputBoxShownOn(apart)).toBe(false);
  });

  it('sees it with a draft of several lines', () => {
    const draft = IDLE_PANE.replace('❯ merge the PR', '❯ merge the PR\n  and then\n  tidy up');
    expect(isInputBoxShownOn(draft)).toBe(true);
  });

  it('sees it in bash mode, with a rule in the draft, and under however many status lines', () => {
    expect(isInputBoxShownOn(IDLE_PANE.replace('❯ merge the PR', '! ls -la'))).toBe(true);
    expect(isInputBoxShownOn(IDLE_PANE.replace('❯ merge the PR', `❯ notes\n${'─'.repeat(20)}\n  more`))).toBe(true);
    const tall = `${IDLE_PANE}\n  line three\n  line four\n  line five\n  /resume   Resume a conversation`;
    expect(isInputBoxShownOn(tall)).toBe(true);
  });

  it('sees none under a menu, a question or a menu’s hint drawn below it, nor in an empty read', () => {
    expect(isInputBoxShownOn(RESUME_PICKER_PANE)).toBe(false);
    expect(isInputBoxShownOn(QUESTION_PANE)).toBe(false);
    expect(isInputBoxShownOn(CALL_A_SCREEN)).toBe(false);
    expect(isInputBoxShownOn(`${IDLE_PANE}\n  enter to confirm · esc to close`)).toBe(false);
    const between = ['─'.repeat(60), '❯ Opus', '  Sonnet', '─'.repeat(60), '  enter to select · tab to switch'];
    expect(isInputBoxShownOn(between.join('\n'))).toBe(false);
    expect(isInputBoxShownOn('')).toBe(false);
  });
});

describe('terminalOverlayOf', () => {
  it('reads a menu in place of the input box, with a key for each hint at its bottom', () => {
    const overlay = terminalOverlayOf(RESUME_PICKER_PANE);
    expect(overlay?.part.split('\n')[0]).toBe('  Resume session');
    expect(overlay?.title).toBe('Resume session');
    expect(overlay?.canType).toBe(true);
    expect(overlay?.part).not.toContain('▔');
    expect(overlay?.hint).toContain('esc to close');
    expect(overlay?.keys).toEqual([
      { key: 'up', action: 'navigate' },
      { key: 'down', action: 'navigate' },
      { key: 'space', action: 'preview' },
      { key: 'enter', action: 'resume' },
      { key: 'ctrl+a', action: 'show all projects' },
      { key: 'ctrl+b', action: 'only show current branch' },
      { key: 'ctrl+r', action: 'rename' },
      { key: 'esc', action: 'close' },
    ]);
  });

  it('reads a hint wrapped onto two lines by a narrow pane', () => {
    const wrapped = RESUME_PICKER_PANE.replace(' · ctrl+r to rename', '\n  · ctrl+r to rename');
    expect(terminalOverlayOf(wrapped)?.keys.map(({ key }) => key)).toContain('ctrl+r');
    const midHint = RESUME_PICKER_PANE.replace('esc to close', 'esc to\n  close');
    expect(terminalOverlayOf(midHint)?.keys.at(-1)).toEqual({ key: 'esc', action: 'close' });
  });

  it('never takes a row of the menu just above the hint for part of it', () => {
    const short = ['▔'.repeat(60), '  Resume session', '  ⌕ type to search', '  ❯ Career pathways ERD session 10'];
    const overlay = terminalOverlayOf([...short, '  ↑/↓ to navigate · enter to resume · esc to close'].join('\n'));
    expect(overlay?.hint).toBe('↑/↓ to navigate · enter to resume · esc to close');
    expect(overlay?.keys.map(({ key }) => key)).toEqual(['up', 'down', 'enter', 'esc']);
  });

  it('adds Esc when the hint doesn’t offer it, since Esc always backs out', () => {
    const noEsc = RESUME_PICKER_PANE.replace(' · esc to close', '');
    expect(terminalOverlayOf(noEsc)?.keys.at(-1)).toEqual({ key: 'esc', action: 'close' });
  });

  it('leaves out hints whose keys it doesn’t know, and doesn’t take a line of the menu for one', () => {
    const odd = RESUME_PICKER_PANE.replace('ctrl+r to rename', 'alt+f4 to vanish · F2 to rename');
    const keys = terminalOverlayOf(odd)?.keys.map(({ key }) => key);
    expect(keys).not.toContain('ctrl+r');
    expect(keys?.some((key) => key.includes('alt') || key.includes('f'))).toBe(false);
    const listed = RESUME_PICKER_PANE.replace('    /clear', '    Go to the settings');
    expect(terminalOverlayOf(listed)?.keys).toHaveLength(8);
  });

  it('offers only the arrows and Esc, and no typing, under a menu’s border with no hint it can read', () => {
    const overlay = terminalOverlayOf(`${'▔'.repeat(60)}\n  Pick a theme\n  ❯ Dark\n    Light`);
    expect(overlay?.hint).toBe('');
    expect(overlay?.keys.map(({ key }) => key)).toEqual(['up', 'down', 'left', 'right', 'esc']);
    expect(overlay?.part).toBe('  Pick a theme\n  ❯ Dark\n    Light');
    expect(overlay?.canType).toBe(false);
  });

  it('never offers a chord that interrupts, quits or suspends Claude Code', () => {
    const risky = RESUME_PICKER_PANE.replace('ctrl+r to rename', 'ctrl+c to quit · ctrl+d to exit · ctrl+z to suspend');
    expect(terminalOverlayOf(risky)?.keys.map(({ key }) => key)).not.toContain('ctrl+c');
    expect(terminalOverlayOf(risky)?.keys.some(({ key }) => ['ctrl+d', 'ctrl+z'].includes(key))).toBe(false);
  });

  it('sees no menu at the input box, at a question, nor on a screen that doesn’t show one', () => {
    expect(terminalOverlayOf(IDLE_PANE)).toBeNull();
    expect(terminalOverlayOf(WORKING_PANE)).toBeNull();
    expect(terminalOverlayOf(QUESTION_PANE)).toBeNull();
    expect(terminalOverlayOf(CALL_A_SCREEN)).toBeNull();
    expect(terminalOverlayOf('  \n ')).toBeNull();
    expect(terminalOverlayOf('{}')).toBeNull();
    expect(terminalOverlayOf('  Pick a theme\n  ❯ Dark\n    Light')).toBeNull();
    expect(terminalOverlayOf(IDLE_PANE.replace('❯ merge the PR', '> merge the PR'))).toBeNull();
  });
});

describe('isTerminalKey', () => {
  it('takes the keys the chat may press in a menu, and nothing else', () => {
    for (const key of ['esc', 'space', 'left', 'shift+tab', 'backspace', 'ctrl+a', 'ctrl+r', '7']) {
      expect(isTerminalKey(key)).toBe(true);
    }
    for (const key of [
      'ctrl+c',
      'ctrl+d',
      'ctrl+z',
      'ctrl+',
      'ctrl+ab',
      'ctrl+A',
      'alt+x',
      'f1',
      'escape',
      '0',
      '',
      3,
      null,
    ]) {
      expect(isTerminalKey(key)).toBe(false);
    }
  });
});

describe('terminalFallbackOf', () => {
  const VIM = '~\n~\n"notes.txt" 3L, 42B';
  const at = (isWorking: boolean, isPrompt = false) => ({ isWorking, isPrompt });

  it('offers the keypad and typing on a screen it doesn’t recognise while Claude is at rest', () => {
    const fallback = terminalFallbackOf(VIM, at(false));
    expect(fallback?.keys).toEqual(['up', 'down', 'left', 'right', 'enter', 'esc', 'tab', 'space', 'backspace']);
    expect(fallback?.canType).toBe(true);
    expect(fallback?.screen).toBe(VIM);
  });

  it('offers only the arrows and Esc, and no typing, while Claude works', () => {
    const fallback = terminalFallbackOf(VIM, at(true));
    expect(fallback?.keys).toEqual(['up', 'down', 'left', 'right', 'esc']);
    expect(fallback?.canType).toBe(false);
  });

  it('offers only Esc on a prompt, by its footer or as the caller knows it', () => {
    expect(terminalFallbackOf(QUESTION_PANE, at(false))).toMatchObject({ keys: ['esc'], canType: false });
    expect(terminalFallbackOf(VIM, at(false, true))).toMatchObject({ keys: ['esc'], canType: false });
  });

  it('is nothing at the input box or in an empty read, and shows a menu too when the caller asks', () => {
    expect(terminalFallbackOf(IDLE_PANE, at(false))).toBeNull();
    expect(terminalFallbackOf(WORKING_PANE, at(true))).toBeNull();
    expect(terminalFallbackOf(' \n\n ', at(false))).toBeNull();
    expect(terminalFallbackOf(RESUME_PICKER_PANE, at(true))?.keys).toEqual(['up', 'down', 'left', 'right', 'esc']);
  });

  it('shows the bottom thirty lines of the screen, without blank lines', () => {
    const tall = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`).join('\n\n');
    const lines = terminalFallbackOf(tall, at(false))?.lines.split('\n');
    expect(lines).toHaveLength(30);
    expect(lines?.[0]).toBe('line 11');
    expect(lines?.at(-1)).toBe('line 40');
  });
});

describe('isSameScreenExactly', () => {
  it('ignores only trailing spaces and blank lines, not digits that tick', () => {
    expect(isSameScreenExactly('Page 1/3\n\n  ', 'Page 1/3  ')).toBe(true);
    expect(isSameScreenExactly('Page 1/3', 'Page 2/3')).toBe(false);
  });
});

describe('herdrAgentForSession', () => {
  const pane = (paneId: string, sessionId: string | null, status: HerdrAgentStatus) => ({ paneId, sessionId, status });

  it('picks the pane doing the most pressing thing when several report a session, then the first', () => {
    const agents = [pane('a', 's1', 'idle'), pane('b', 's1', 'blocked'), pane('c', 's1', 'working')];
    expect(herdrAgentForSession(agents, 's1')?.paneId).toBe('b');
    expect(herdrAgentForSession([pane('a', 's1', 'idle'), pane('b', 's1', 'idle')], 's1')?.paneId).toBe('a');
    expect(herdrAgentForSession(agents, 's2')).toBeNull();
  });

  it('gives every view the same status for a session, by its pane', () => {
    const agents = [
      pane('a', 's1', 'done'),
      pane('b', 's1', 'working'),
      pane('c', 's2', 'idle'),
      pane('d', null, 'idle'),
    ];
    expect(herdrStatusesBySession(agents)).toEqual(
      new Map<string, HerdrAgentStatus>([
        ['s1', 'working'],
        ['s2', 'idle'],
      ]),
    );
  });
});
