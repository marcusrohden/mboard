import { describe, expect, it } from 'vitest';
import {
  MAX_PICKABLE_OPTIONS,
  isQuestionPickable,
  questionShownOn,
  readAnswers,
  readQuestions,
  type ChatQuestion,
} from './agentQuestions';
import { messageWithAttachments } from './chatAttachments';

const question = (text: string, options = 2, isMultiSelect = false): ChatQuestion => ({
  header: null,
  question: text,
  options: Array.from({ length: options }, (_, index) => ({ label: `Option ${index + 1}`, description: null })),
  isMultiSelect,
});

describe('readQuestions', () => {
  it('reads each question, its tag and its answers, leaving out what it can’t show', () => {
    expect(
      readQuestions({
        questions: [
          { question: ' Pick one ', header: 'Tag', multiSelect: true, options: [{ label: 'A', description: '' }, {}] },
          { header: 'No text' },
        ],
      }),
    ).toEqual([
      { header: 'Tag', question: 'Pick one', isMultiSelect: true, options: [{ label: 'A', description: null }] },
    ]);
  });

  it('gives null for input with no question it can show', () => {
    expect(readQuestions(undefined)).toBeNull();
    expect(readQuestions({ questions: [] })).toBeNull();
  });
});

describe('readAnswers', () => {
  it('reads the answers by question, and null when none were recorded', () => {
    expect(readAnswers({ answers: { 'Go?': 'Yes', other: 3 } })).toEqual({ 'Go?': 'Yes' });
    expect(readAnswers({ answers: {} })).toBeNull();
    expect(readAnswers('User rejected tool use')).toBeNull();
  });
});

describe('questionShownOn', () => {
  const questions = [question('Which layout should the Agents view use?'), question('Ship it now?')];

  it('finds the question the terminal shows, however it wraps and borders it', () => {
    const screen =
      '│ Which layout should the\n│ Agents view use?\n❯ 1. Option 1\n  2. Option 2\n  3. Type something else';
    expect(questionShownOn(questions, screen)).toBe(0);
    expect(questionShownOn(questions, '☐ Layout  ☐ Ship\n\nShip it now?\n❯ 1. Option 1\n  2. Option 2')).toBe(1);
  });

  it('takes the question its answers follow, not one quoted in Claude’s text above the prompt', () => {
    const screen =
      '⏺ Two things: which layout should the Agents view use, and ship it now?\n\nShip it now?\n❯ 1. Option 1\n  2. Option 2';
    expect(questionShownOn(questions, screen)).toBe(1);
  });

  it('finds none on a screen whose answers aren’t the question’s own, as when reviewing the answers', () => {
    expect(questionShownOn(questions, 'Review your answers\n❯ 1. Submit answers')).toBeNull();
    const review = 'Review your answers\n● Ship it now?\n  → Option 1\n❯ 1. Submit answers\n  2. Cancel';
    expect(questionShownOn(questions, review)).toBeNull();
    expect(questionShownOn([question('Go?')], 'Allow Bash: go test ./...?\n❯ 1. Yes\n  2. No')).toBeNull();
  });
});

describe('isQuestionPickable', () => {
  it('takes one answer by number, not several, nor more than the digits reach', () => {
    expect(isQuestionPickable(question('Go?'))).toBe(true);
    expect(isQuestionPickable(question('Go?', 2, true))).toBe(false);
    expect(isQuestionPickable(question('Go?', MAX_PICKABLE_OPTIONS + 1))).toBe(false);
  });
});

describe('messageWithAttachments', () => {
  it('names each file on a line of its own after what was typed', () => {
    expect(messageWithAttachments(' look ', ['/a.png', '/b c.pdf'])).toBe('look\n\n/a.png\n/b c.pdf');
    expect(messageWithAttachments('', ['/a.png'])).toBe('/a.png');
    expect(messageWithAttachments('just text', [])).toBe('just text');
  });
});
