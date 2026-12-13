import { describe, expect, it } from 'vitest';
import { MAX_CHAT_ENTRIES, foldChat, latestReply } from './agentChat';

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

  it('finds Claude’s latest reply', () => {
    const chat = foldChat(
      [],
      [reply('a1', [{ type: 'text', text: 'first' }]), reply('a2', [{ type: 'text', text: 'second' }])],
    );
    expect(latestReply(chat)).toBe('second');
    expect(latestReply([])).toBeNull();
  });
});
