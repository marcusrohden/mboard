import { describe, expect, it } from 'vitest';
import {
  MAX_PICKABLE_OPTIONS,
  digitsToTick,
  isQuestionPickable,
  isQuestionTickable,
  questionShownOn,
  readAnswers,
  readQuestions,
  reviewShownOn,
  ticksShownOn,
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

describe('questionShownOn, when a long question’s start has scrolled off the top of the terminal', () => {
  const long: ChatQuestion = {
    header: 'Project',
    question:
      'Which project folder should I work on? (April9: autogami-app, BSA, Eagers, GB, Internal, LQ, Novations, speckit-deprecation, Surf · Personal: 3D_Models, CubeCoach, mboard, PokeBinder, PokePop, PokeSwap, rag, TribeApp) — pick Other to type any name.',
    options: [
      { label: 'PokeSwap', description: 'Personal/PokeSwap' },
      { label: 'PokeBinder', description: 'Personal/PokeBinder' },
      { label: 'autogami-app', description: 'April9/autogami-app' },
      { label: 'Surf', description: 'April9/Surf' },
    ],
    isMultiSelect: false,
  };
  const answers = [
    ' ❯ 1. PokeSwap',
    '     Personal/PokeSwap',
    '   2. PokeBinder',
    '     Personal/PokeBinder',
    '   3. autogami-app',
    '     April9/autogami-app',
    '   4. Surf',
    '     April9/Surf',
    '   5. Type something else',
  ].join('\n');

  it('finds it from as much of its end as shows above its answers', () => {
    const cutOff =
      '  Novations, speckit-deprecation, Surf · Personal:\n  │ 3D_Models, CubeCoach, mboard, PokeBinder,\nPokePop, PokeSwap, rag, TribeApp) — pick Other to\ntype any name.\n';
    expect(questionShownOn([long], cutOff + answers)).toBe(0);
    expect(questionShownOn([long], 'PokeSwap, rag, TribeApp) — pick Other to\ntype any name.\n' + answers)).toBe(0);
  });

  it('wants enough of the end that a few common words above a matching list don’t pass for it', () => {
    expect(questionShownOn([long], 'type any name.\n' + answers)).toBeNull();
    expect(questionShownOn([long], answers)).toBeNull();
  });

  it('still finds none on the review screen, nor a list of other answers under its end', () => {
    const review = `Review your answers\n● ${long.question}\n  → PokeSwap\n❯ 1. Submit answers\n  2. Cancel`;
    expect(questionShownOn([long], review)).toBeNull();
    const otherList = 'PokeSwap, rag, TribeApp) — pick Other to\ntype any name.\n❯ 1. Yes\n  2. No';
    expect(questionShownOn([long], otherList)).toBeNull();
  });

  it('counts an end only as the first thing on the screen, not under Claude’s text or another prompt', () => {
    const quoted = `⏺ I asked: ${long.question.slice(-60)}\n${answers}`;
    expect(questionShownOn([long], quoted)).toBeNull();
  });

  it('picks the question shown whole over one that only ends the same way', () => {
    const ending = 'should I keep the existing behaviour or change it as discussed?';
    const keepOrChange = (subject: string): ChatQuestion => ({
      header: null,
      question: `For the ${subject}, ${ending}`,
      options: [
        { label: 'Keep', description: null },
        { label: 'Change', description: null },
      ],
      isMultiSelect: false,
    });
    const frontend = keepOrChange('frontend');
    const backend = keepOrChange('backend service');
    const rows = '\n❯ 1. Keep\n  2. Change\n  3. Type something else';
    expect(questionShownOn([frontend, backend], `☐ Frontend  ☐ Backend\n\n${backend.question}${rows}`)).toBe(1);
    expect(questionShownOn([frontend, backend], `☐ Frontend  ☐ Backend\n\n${frontend.question}${rows}`)).toBe(0);
    expect(questionShownOn([frontend, backend], `existing behaviour or change it as discussed?${rows}`)).toBeNull();
  });

  it('takes no question whose text only appears inside the one shown', () => {
    const short: ChatQuestion = {
      ...question('Ship it?'),
      options: [
        { label: 'Yes', description: null },
        { label: 'No', description: null },
      ],
    };
    const longer: ChatQuestion = {
      ...short,
      question: 'The tests pass and the review is done, so should I ship it to main now or wait for the release?',
    };
    const rows = '\n❯ 1. Yes\n  2. No\n  3. Type something else';
    expect(questionShownOn([short, longer], `☐ Ship  ☐ When\n\n${longer.question}${rows}`)).toBe(1);
    expect(questionShownOn([short, longer], `so should I ship it to main now or wait for the release?${rows}`)).toBe(1);
    expect(questionShownOn([short, longer], `☐ Ship  ☐ When\n\nShip it?${rows}`)).toBe(0);
  });

  it('finds a question the terminal cut short by its start right above its answers', () => {
    expect(
      questionShownOn([long], `☐ Project\n\nWhich project folder should I work on? (April9: autogami-app…\n${answers}`),
    ).toBe(0);
  });

  it('takes the lowest prompt when two of a call’s questions show', () => {
    const second = question('Ship the fix to the question card now or wait for the review?');
    const screen = `${long.question}\n${answers}\n\n…ship the fix to the question card now or wait for the review?\n❯ 1. Option 1\n  2. Option 2`;
    expect(questionShownOn([long, second], screen)).toBe(1);
  });
});

describe('reviewShownOn, on the step where the person submits a call’s answers', () => {
  const tagged = (header: string, text: string, labels: readonly string[]): ChatQuestion => ({
    header,
    question: text,
    options: labels.map((label) => ({ label, description: null })),
    isMultiSelect: false,
  });
  const questions = [
    tagged('Colour', 'Which colour do you prefer?', ['Red', 'Blue']),
    tagged('Size', 'Which size do you prefer?', ['Small', 'Large']),
  ];
  const keysHint = '  ↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel';
  const reviewOf = (rows: string): string =>
    [
      '⏺ Which colour do you prefer?',
      '─'.repeat(40),
      '  Ask  Colour ✔   Size ✔   Submit',
      '',
      rows,
      '',
      '  ❯ 1. Submit answers',
      '    2. Cancel',
      '',
      keysHint,
    ].join('\n');

  it('reads each answer as Claude Code 2.1 lists it, by the question’s tag, and the row that submits them', () => {
    const screen = reviewOf('  Colour:  Red\n  Size:    Large');
    expect(reviewShownOn(questions, screen)).toEqual({ answers: ['Red', 'Large'], submitNumber: 1 });
    expect(questionShownOn(questions, screen)).toBeNull();
  });

  it('joins an answer the terminal wrapped, and gives null for one not answered yet', () => {
    const screen = reviewOf(
      '  Colour:  Green, with a long description that keeps going so the row wraps past the width of the\n           terminal and onto a second line\n  Size:    Not answered',
    );
    expect(reviewShownOn(questions, screen)).toEqual({
      answers: [
        'Green, with a long description that keeps going so the row wraps past the width of the terminal and onto a second line',
        null,
      ],
      submitNumber: 1,
    });
  });

  it('finds none for another call’s answers, a call of one question, or questions with no tag to list them by', () => {
    const screen = reviewOf('  Colour:  Red\n  Size:    Large');
    const other = [tagged('Layout', 'Which layout?', ['City', 'HQ']), tagged('Ship', 'Ship it?', ['Yes', 'No'])];
    expect(reviewShownOn(other, screen)).toBeNull();
    expect(reviewShownOn([questions[0] as ChatQuestion], reviewOf('  Colour:  Red'))).toBeNull();
    const untagged = questions.map((item) => ({ ...item, header: null }));
    expect(reviewShownOn(untagged, screen)).toBeNull();
  });

  it('finds none when another prompt sits below the Submit and Cancel rows, such as a permission', () => {
    const quoted =
      '⏺ Here is the format:\n  Ask  Colour ✔   Size ✔   Submit\n\n  Colour:  Red\n  Size:    Large\n\n  1. Submit answers\n  2. Cancel';
    const permission = '\n Bash command\n   rm -rf build\n Do you want to proceed?\n ❯ 1. Yes\n   2. No';
    expect(reviewShownOn(questions, quoted + permission)).toBeNull();
    expect(reviewShownOn(questions, `${quoted}\n\n${keysHint}`)).not.toBeNull();
  });

  it('finds none for a step quoted in Claude’s text at the bottom of the screen, with no keys hint under it', () => {
    const quoted =
      '  I would ask Colour first, then Size, then Submit\n\n  Colour:  Red\n  Size:    Large\n\n  1. Submit answers\n  2. Cancel';
    expect(reviewShownOn(questions, quoted)).toBeNull();
    expect(reviewShownOn(questions, `${quoted}\n\n${keysHint}\n${keysHint}`)).toBeNull();
  });

  it('finds none for the review of a call whose tags only include these, in or out of order', () => {
    const three = (tabs: string, rows: string): string =>
      `  Ask  ${tabs}   Submit\n\n${rows}\n\n  ❯ 1. Submit answers\n    2. Cancel\n\n${keysHint}`;
    expect(
      reviewShownOn(
        questions,
        three('Project ✔   Colour ✔   Size ✔', '  Project: mboard\n  Colour:  Red\n  Size:    Large'),
      ),
    ).toBeNull();
    expect(
      reviewShownOn(
        questions,
        three('Colour ✔   Project ✔   Size ✔', '  Colour:  Red\n  Project: mboard\n  Size:    Large'),
      ),
    ).toBeNull();
  });

  it('keeps a wrapped line that starts like a tag in the answer it wraps', () => {
    const screen = reviewOf(
      '  Colour:  A shade of red that is close to\n           Size: of a fire engine\n  Size:    Large',
    );
    expect(reviewShownOn(questions, screen)?.answers).toEqual([
      'A shade of red that is close to Size: of a fire engine',
      'Large',
    ]);
  });

  it('finds none while a question shows, nor at a prompt whose rows only look alike', () => {
    const asking =
      '  Ask  Colour ✔   Size   Submit\n  Which size do you prefer?\n  ❯ 1. Small\n    2. Large\n    3. Type something else';
    expect(reviewShownOn(questions, asking)).toBeNull();
    expect(
      reviewShownOn(questions, '  Colour:  Red\n  Size:    Large\n  ❯ 1. Submit answers\n    2. Keep editing'),
    ).toBeNull();
    expect(
      reviewShownOn(questions, '  Colour:  Red\n\n  Size:    Large\n\n  ❯ 1. Submit answers\n    2. Cancel'),
    ).toBeNull();
    expect(reviewShownOn(questions, '  Size:    Large\n  ❯ 1. Submit answers\n    2. Cancel')).toBeNull();
  });
});

describe('ticksShownOn, on a question that takes several answers, as Claude Code 2.1.347 shows it', () => {
  const fruits: ChatQuestion = {
    header: 'Fruits',
    question: 'Which fruits do you like?',
    options: [
      { label: 'Apple', description: 'Crunchy' },
      { label: 'Banana', description: 'Soft' },
      { label: 'Cherry', description: 'Small' },
    ],
    isMultiSelect: true,
  };
  const colours: ChatQuestion = {
    header: 'Colours',
    question: 'Which colours?',
    options: [
      { label: 'Red', description: null },
      { label: 'Green', description: null },
      { label: 'Blue', description: null },
    ],
    isMultiSelect: true,
  };
  const untouched = [
    '  Ask  Fruits   Size   Submit',
    '',
    '  Which fruits do you like?',
    '  ❯ 1. [ ] Apple',
    '           Crunchy',
    '    2. [ ] Banana',
    '           Soft',
    '    3. [ ] Cherry',
    '           Small',
    '    4. [ ] Type something else',
    '       Next',
    '',
    '  ↑/↓ to navigate · ←/→ to switch · space to toggle · esc to cancel',
  ].join('\n');
  const bananaTicked = [
    '  Ask  Fruits ✔   Size   Submit',
    '',
    '  Which fruits do you like?',
    '  ❯ 1. [ ] Apple',
    '           Crunchy',
    '    2. [✔] Banana',
    '           Soft',
    '    3. [ ] Cherry',
    '           Small',
    '    4. [ ] Type something else',
    '       Next',
    '',
    '  ↑/↓ to navigate · ←/→ to switch · space to toggle · esc to cancel',
  ].join('\n');
  const cursorOnNext = [
    '  Ask  Fruits ✔   Size   Submit',
    '',
    '  Which fruits do you like?',
    '    1. [ ] Apple',
    '           Crunchy',
    '    2. [ ] Banana',
    '           Soft',
    '    3. [✔] Cherry',
    '           Small',
    '    4. [ ] Type something else',
    '  ❯    Next',
    '',
    '  ↑/↓ to navigate · enter to confirm · esc to cancel',
  ].join('\n');
  const singleTicked = [
    '  Ask · Colours',
    '',
    '  Which colours?',
    '  ❯ 1. [ ] Red',
    '    2. [✔] Green',
    '    3. [✔] Blue',
    '    4. [ ] Type something else',
    '       Submit',
    '',
    '  ↑/↓ to navigate · space to toggle · esc to cancel',
  ].join('\n');

  it('reads no ticks with the cursor on the first answer', () => {
    expect(ticksShownOn(fruits, untouched)).toEqual({
      ticked: [false, false, false],
      isOwnTicked: false,
      cursorRow: 1,
    });
    expect(questionShownOn([fruits], untouched)).toBe(0);
  });

  it('reads a tick a digit made, the cursor staying put', () => {
    expect(ticksShownOn(fruits, bananaTicked)).toEqual({
      ticked: [false, true, false],
      isOwnTicked: false,
      cursorRow: 1,
    });
  });

  it('reads the cursor on Next, past the row for one’s own answer', () => {
    expect(ticksShownOn(fruits, cursorOnNext)).toEqual({
      ticked: [false, false, true],
      isOwnTicked: false,
      cursorRow: 5,
    });
  });

  it('reads a call of one question, which moves on with Submit, its answers without descriptions', () => {
    expect(ticksShownOn(colours, singleTicked)).toEqual({
      ticked: [false, true, true],
      isOwnTicked: false,
      cursorRow: 1,
    });
  });

  it('reads a label wrapped onto the next line, a tick of more than one mark, and a ticked own answer', () => {
    const wrapped = untouched
      .replace('1. [ ] Apple', '1. [✔️] Ap')
      .replace('           Crunchy', '       ple\n           Crunchy')
      .replace('4. [ ] Type something else', '4. [✔] Mango and also\n       some pear');
    expect(ticksShownOn(fruits, wrapped)).toEqual({ ticked: [true, false, false], isOwnTicked: true, cursorRow: 1 });
  });

  it('shows nothing for another question’s answers, a single-answer prompt or something below the prompt', () => {
    expect(ticksShownOn(colours, untouched)).toBeNull();
    expect(ticksShownOn(fruits, `${untouched}\n  Some text below`)).toBeNull();
    const single = untouched.replaceAll('[ ] ', '');
    expect(ticksShownOn(fruits, single)).toBeNull();
    const twoAnswers = { ...fruits, options: fruits.options.slice(0, 2) };
    expect(ticksShownOn(twoAnswers, untouched)).toBeNull();
  });
});

describe('digitsToTick', () => {
  it('presses the digit of each answer whose tick must change, in order', () => {
    expect(digitsToTick([false, true, false], [0, 2])).toEqual([1, 2, 3]);
    expect(digitsToTick([true, false, true], [0, 2])).toEqual([]);
    expect(digitsToTick([false, false], [1])).toEqual([2]);
  });
});

describe('isQuestionPickable', () => {
  it('takes one answer by number, not several, nor more than the digits reach', () => {
    expect(isQuestionPickable(question('Go?'))).toBe(true);
    expect(isQuestionPickable(question('Go?', 2, true))).toBe(false);
    expect(isQuestionPickable(question('Go?', MAX_PICKABLE_OPTIONS + 1))).toBe(false);
  });

  it('ticks several answers by number, as long as the digits reach them and the row for one’s own', () => {
    expect(isQuestionTickable(question('Go?', 3, true))).toBe(true);
    expect(isQuestionTickable(question('Go?', 3))).toBe(false);
    expect(isQuestionTickable(question('Go?', MAX_PICKABLE_OPTIONS + 1, true))).toBe(false);
  });
});

describe('messageWithAttachments', () => {
  it('names each file on a line of its own after what was typed', () => {
    expect(messageWithAttachments(' look ', ['/a.png', '/b c.pdf'])).toBe('look\n\n/a.png\n/b c.pdf');
    expect(messageWithAttachments('', ['/a.png'])).toBe('/a.png');
    expect(messageWithAttachments('just text', [])).toBe('just text');
  });
});
