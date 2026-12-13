import { describe, expect, it } from 'vitest';
import {
  MAX_CHAT_ENTRIES,
  NO_HANDOFF_NOTE,
  foldChat,
  handoffNoteOf,
  hasControlCharacters,
  readHandoffNote,
  withoutControlCharacters,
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

describe('readHandoffNote', () => {
  const ASK = 'Write a handoff note.\nChange nothing.';

  it('reads everything Claude says after the ask, however long the conversation', () => {
    const before = Array.from({ length: MAX_CHAT_ENTRIES + 50 }, (_, index) =>
      reply(`old${index}`, [{ type: 'text', text: `old reply ${index}` }]),
    );
    let reading = readHandoffNote(NO_HANDOFF_NOTE, before, ASK);
    expect(handoffNoteOf(reading)).toBeNull();

    reading = readHandoffNote(
      reading,
      [
        typed('u1', `<pasted_content id="p1">${ASK}</pasted_content>`),
        reply('a1', [
          { type: 'text', text: '## Goal' },
          { type: 'tool_use', id: 't', name: 'Read', input: {} },
        ]),
      ],
      ASK,
    );
    reading = readHandoffNote(reading, [reply('a2', [{ type: 'text', text: 'Ship it.' }])], ASK);
    expect(handoffNoteOf(reading)).toBe('## Goal\n\nShip it.');
  });

  it('ignores replies before the ask and side chains after it', () => {
    const reading = readHandoffNote(
      NO_HANDOFF_NOTE,
      [
        reply('a0', [{ type: 'text', text: 'stale' }]),
        typed('u1', 'Write a handoff note.   Change nothing.'),
        { ...reply('s1', [{ type: 'text', text: 'side' }]), isSidechain: true },
      ],
      ASK,
    );
    expect(reading).toEqual({ isAsked: true, parts: [] });
  });
});

describe('control characters', () => {
  it('allows newlines and tabs, and finds or removes the rest', () => {
    expect(hasControlCharacters('one\ntwo\tthree')).toBe(false);
    expect(hasControlCharacters('nul\u0000')).toBe(true);
    expect(hasControlCharacters('esc\u001b[2J')).toBe(true);
    expect(withoutControlCharacters('a\u0000b\u001bc\nd\u007f')).toBe('abc\nd');
  });
});
