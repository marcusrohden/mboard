import { mkdir, readdir, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_ASKED_QUESTION_BYTES } from '../../domain';
import { createTemporaryFolder, removeTemporaryFolder } from '../test-support/temporary-folder';
import { AskedQuestionInbox } from './asked-question-inbox';

const DAY_MS = 24 * 60 * 60 * 1000;

let folder: string;
let now: number;

beforeEach(async () => {
  folder = await createTemporaryFolder('mboard-asked-');
  now = Date.now();
});

afterEach(() => removeTemporaryFolder(folder));

const asked = (sessionId: string, toolUseId: string, question = 'Which?') => ({
  session_id: sessionId,
  hook_event_name: 'PreToolUse',
  tool_name: 'AskUserQuestion',
  tool_use_id: toolUseId,
  tool_input: { questions: [{ question, header: 'Pick', options: [{ label: 'A' }, { label: 'B' }] }] },
});

/** Saves `content` as the hook would, last changed `ageMs` ago. */
async function save(name: string, content: unknown, ageMs = 0): Promise<void> {
  const file = path.join(folder, name);
  await writeFile(file, typeof content === 'string' ? content : JSON.stringify(content));
  const at = (now - ageMs) / 1000;
  await utimes(file, at, at);
}

const inbox = () => new AskedQuestionInbox({ folder, now: () => now });
const never = () => false;

describe('AskedQuestionInbox', () => {
  it('removes a file too large to be a question, and passes over a folder with a question’s name', async () => {
    await save('q.large', asked('s1', 'toolu_1', 'x'.repeat(MAX_ASKED_QUESTION_BYTES)));
    await mkdir(path.join(folder, 'q.folder'));

    expect(await inbox().open('s1', never)).toEqual([]);

    expect((await readdir(folder)).sort()).toEqual(['q.folder']);
  });

  it('reads a file again once it changes, not before', async () => {
    const reader = inbox();
    await save('q.one', asked('s1', 'toolu_1', 'First?'), 1000);
    expect((await reader.open('s1', never))[0]?.questions[0]?.question).toBe('First?');

    await save('q.one', asked('s1', 'toolu_1', 'Second?'));
    expect((await reader.open('s1', never))[0]?.questions[0]?.question).toBe('Second?');
  });

  it('gives the session’s questions the transcript doesn’t hold, oldest first, leaving other sessions’ alone', async () => {
    await save('q.newer', asked('s1', 'toolu_2', 'Second?'), 1000);
    await save('q.older', asked('s1', 'toolu_1', 'First?'), 2000);
    await save('q.other', asked('s2', 'toolu_3', 'Other?'));

    expect(await inbox().open('s1', never)).toMatchObject([
      { sessionId: 's1', toolUseId: 'toolu_1' },
      { sessionId: 's1', toolUseId: 'toolu_2' },
    ]);
    expect((await inbox().open('s2', never))[0]?.questions[0]?.question).toBe('Other?');
    expect(await inbox().open('s3', never)).toEqual([]);
  });

  it('keeps every question a session asked until the transcript holds it, as Claude can ask several at once', async () => {
    await save('q.older', asked('s1', 'toolu_1'), 2000);
    await save('q.newer', asked('s1', 'toolu_2'), 1000);

    expect(await inbox().open('s1', never)).toHaveLength(2);
    expect(await inbox().open('s1', (toolUseId) => toolUseId === 'toolu_1')).toMatchObject([{ toolUseId: 'toolu_2' }]);

    expect(await readdir(folder)).toEqual(['q.newer']);
  });

  it('sweeps away old and broken files for every session, keeping questions still open', async () => {
    await save('q.stale', asked('s1', 'toolu_1'), DAY_MS + 1);
    await save('q.broken', '{', 60_000);
    await save('q.open', asked('s2', 'toolu_2'));

    await inbox().sweep();

    expect(await readdir(folder)).toEqual(['q.open']);
  });

  it('removes a question once the transcript holds it', async () => {
    await save('q.answered', asked('s1', 'toolu_1'));
    await save('q.other', asked('s2', 'toolu_1'));

    expect(await inbox().open('s1', (toolUseId) => toolUseId === 'toolu_1')).toEqual([]);

    expect(await readdir(folder)).toEqual(['q.other']);
  });

  it('removes questions older than a day, and files that aren’t questions it can show', async () => {
    await save('q.stale', asked('s1', 'toolu_1'), DAY_MS + 1);
    await save('q.bash', { ...asked('s1', 'toolu_2'), tool_name: 'Bash' });
    await save('q.broken', '{"session_id":', 60_000);
    await save('notes.txt', 'not the hook’s');

    expect(await inbox().open('s1', never)).toEqual([]);

    expect(await readdir(folder)).toEqual(['notes.txt']);
  });

  it('leaves a file the hook is still writing for the next read', async () => {
    await save('q.writing', '{"session_id":"s1"');

    expect(await inbox().open('s1', never)).toEqual([]);

    expect(await readdir(folder)).toEqual(['q.writing']);
  });

  it('gives nothing while the hook hasn’t made its folder', async () => {
    const missing = new AskedQuestionInbox({ folder: path.join(folder, 'missing'), now: () => now });
    expect(await missing.open('s1', never)).toEqual([]);
  });
});
