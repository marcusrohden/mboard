import { describe, expect, it } from 'vitest';
import {
  QuestionHookSettingsError,
  hasQuestionHook,
  questionHookCommand,
  readAskedQuestion,
  withAskedQuestion,
  withQuestionHook,
} from './questionHook';

const COMMAND = questionHookCommand('/Users/me/Library/Application Support/mboard/asked-questions');

const herdrHook = {
  matcher: '^(startup|resume)$',
  hooks: [{ type: 'command', command: 'bash herdr-agent-state.sh session', timeout: 10 }],
};

describe('withQuestionHook', () => {
  it('adds the hook before Claude’s question tool, keeping every other setting and hook', () => {
    const settings = {
      model: 'opus',
      hooks: {
        SessionStart: [herdrHook],
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'x' }] }],
      },
    };
    expect(withQuestionHook(settings, COMMAND)).toEqual({
      model: 'opus',
      hooks: {
        SessionStart: [herdrHook],
        PreToolUse: [
          { matcher: 'Bash', hooks: [{ type: 'command', command: 'x' }] },
          { matcher: 'AskUserQuestion', hooks: [{ type: 'command', command: COMMAND, timeout: 5 }] },
        ],
      },
    });
  });

  it('starts settings that have no file yet', () => {
    expect(hasQuestionHook(withQuestionHook(undefined, COMMAND), COMMAND)).toBe(true);
  });

  it('replaces an earlier copy of its own hook, never doubling it, and leaves the person’s hooks beside it', () => {
    const old = questionHookCommand('/old/inbox');
    const settings = {
      hooks: {
        PreToolUse: [
          { matcher: 'AskUserQuestion', hooks: [{ type: 'command', command: old }] },
          {
            matcher: 'AskUserQuestion',
            hooks: [
              { type: 'command', command: 'mine' },
              { type: 'command', command: old },
            ],
          },
        ],
      },
    };
    const once = withQuestionHook(settings, COMMAND);
    expect(withQuestionHook(once, COMMAND)).toEqual(once);
    expect(once['hooks']).toEqual({
      PreToolUse: [
        { matcher: 'AskUserQuestion', hooks: [{ type: 'command', command: 'mine' }] },
        { matcher: 'AskUserQuestion', hooks: [{ type: 'command', command: COMMAND, timeout: 5 }] },
      ],
    });
  });

  it('refuses settings laid out in a way it doesn’t understand, rather than overwrite them', () => {
    expect(() => withQuestionHook([], COMMAND)).toThrow(QuestionHookSettingsError);
    expect(() => withQuestionHook({ hooks: [] }, COMMAND)).toThrow(QuestionHookSettingsError);
    expect(() => withQuestionHook({ hooks: { PreToolUse: {} } }, COMMAND)).toThrow(QuestionHookSettingsError);
  });
});

describe('hasQuestionHook', () => {
  it('finds only this very command before the question tool', () => {
    expect(hasQuestionHook(withQuestionHook({}, COMMAND), COMMAND)).toBe(true);
    expect(hasQuestionHook(withQuestionHook({}, questionHookCommand('/elsewhere')), COMMAND)).toBe(false);
    expect(
      hasQuestionHook({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ command: COMMAND }] }] } }, COMMAND),
    ).toBe(false);
    expect(hasQuestionHook({ hooks: [] }, COMMAND)).toBe(false);
    expect(hasQuestionHook(null, COMMAND)).toBe(false);
  });
});

describe('readAskedQuestion', () => {
  const payload = {
    session_id: 'session-1',
    hook_event_name: 'PreToolUse',
    tool_name: 'AskUserQuestion',
    tool_use_id: 'toolu_1',
    tool_input: { questions: [{ question: 'Which?', header: 'Pick', options: [{ label: 'A' }] }] },
  };

  it('reads the session, the tool call and its questions', () => {
    expect(readAskedQuestion(payload)).toEqual({
      sessionId: 'session-1',
      toolUseId: 'toolu_1',
      questions: [
        { header: 'Pick', question: 'Which?', isMultiSelect: false, options: [{ label: 'A', description: null }] },
      ],
    });
  });

  it('gives null for another tool, a missing id or session, or no question it can show', () => {
    expect(readAskedQuestion({ ...payload, tool_name: 'Bash' })).toBeNull();
    expect(readAskedQuestion({ ...payload, tool_use_id: undefined })).toBeNull();
    expect(readAskedQuestion({ ...payload, session_id: ' ' })).toBeNull();
    expect(readAskedQuestion({ ...payload, tool_input: { questions: [] } })).toBeNull();
    expect(readAskedQuestion('nonsense')).toBeNull();
  });
});

describe('withAskedQuestion', () => {
  const asked = {
    sessionId: 'session-1',
    toolUseId: 'toolu_1',
    questions: [
      { header: null, question: 'Which?', isMultiSelect: false, options: [{ label: 'A', description: null }] },
    ],
  };
  const said = { kind: 'claude' as const, id: 'a1', text: 'Asking', at: 1 };

  it('shows the question the hook saw at the end, unanswered, while the transcript doesn’t hold it', () => {
    expect(withAskedQuestion([said], asked)).toEqual([
      said,
      {
        kind: 'question',
        id: 'asked:toolu_1',
        toolUseId: 'toolu_1',
        questions: asked.questions,
        answer: null,
        at: null,
      },
    ]);
  });

  it('leaves the transcript’s own entry for it once there is one, and the conversation alone without a question', () => {
    const inTranscript = {
      kind: 'question' as const,
      id: 'q1',
      toolUseId: 'toolu_1',
      questions: [],
      answer: null,
      at: 2,
    };
    expect(withAskedQuestion([said, inTranscript], asked)).toEqual([said, inTranscript]);
    expect(withAskedQuestion([said], null)).toEqual([said]);
  });
});
