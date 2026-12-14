import { lstat, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  hasQuestionHook,
  questionHookCommand,
  questionHookStatusOf,
  QuestionHookSettingsError,
  withQuestionHook,
  type QuestionHookSetup,
  type QuestionHookStatus,
} from '../../domain';
import { AtomicFileWriter } from '../fs/atomic-file-writer';
import { isNotFound } from '../fs/fs-errors';

const SETTINGS_FILE = 'settings.json';

/**
 * A settings file's contents, `undefined` when there is no file yet, with its permission bits when there is one; or
 * why it can't be read.
 */
type Read = { kind: 'read'; settings: unknown; mode: number | undefined } | { kind: 'unreadable'; reason: string };

/** Where a profile's settings file really is, or why it can't be changed. */
type Location = { kind: 'file'; file: string } | { kind: 'unreadable'; file: string; reason: string };

/**
 * The question hook in Claude Code's settings (ADR 0040): whether a profile's `settings.json` has it, and adding it
 * to every profile's, only when the person asks. A settings file that is a link is changed where it points, so
 * profiles sharing one file get it once. A file mboard can't read or doesn't understand is left as it is.
 */
export class QuestionHookSettings {
  readonly #configDirs: () => Promise<string[]>;
  readonly #command: string;
  readonly #writer = new AtomicFileWriter();

  constructor(options: { configDirs: () => Promise<string[]>; inbox: string }) {
    this.#configDirs = options.configDirs;
    this.#command = questionHookCommand(options.inbox);
  }

  /** Whether the profile in `configDir` runs the question hook. */
  async status(configDir: string): Promise<QuestionHookStatus> {
    const location = await settingsFileOf(configDir);
    if (location.kind === 'unreadable') return 'unreadable';
    const read = await readSettings(location.file);
    if (read.kind === 'unreadable') return 'unreadable';
    return questionHookStatusOf(read.settings, this.#command);
  }

  /** Adds the question hook to every profile's settings that doesn't have it yet, and says how it went. */
  async setUp(): Promise<QuestionHookSetup> {
    const locations = await Promise.all((await this.#configDirs()).map(settingsFileOf));
    const setup: QuestionHookSetup = { added: [], failed: [] };
    const seen = new Set<string>();
    for (const location of locations) {
      const { file } = location;
      if (seen.has(file)) continue;
      seen.add(file);
      if (location.kind === 'unreadable') {
        setup.failed.push({ file, reason: location.reason });
        continue;
      }
      const read = await readSettings(file);
      if (read.kind === 'unreadable') {
        setup.failed.push({ file, reason: read.reason });
        continue;
      }
      if (hasQuestionHook(read.settings, this.#command)) continue;
      try {
        const next = withQuestionHook(read.settings, this.#command);
        await this.#writer.write(file, `${JSON.stringify(next, null, 2)}\n`, { mode: read.mode });
        setup.added.push(file);
      } catch (error) {
        setup.failed.push({ file, reason: writeFailureReason(error) });
      }
    }
    return setup;
  }
}

/** Why writing a settings file failed, in plain words for the common causes. */
function writeFailureReason(error: unknown): string {
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  if (code === 'EACCES' || code === 'EPERM') return 'mboard isn’t allowed to change it.';
  if (code === 'EROFS') return 'It is on a disk that can’t be written to.';
  if (code === 'ENOSPC') return 'The disk is full.';
  if (error instanceof QuestionHookSettingsError) return error.message;
  return `mboard couldn’t write it: ${error instanceof Error ? error.message : String(error)}`;
}

/**
 * The settings file of the profile in `configDir`, where it really is when it is a link. A link to nothing can't be
 * changed: writing there would replace the link with a file of its own.
 */
async function settingsFileOf(configDir: string): Promise<Location> {
  const file = path.join(configDir, SETTINGS_FILE);
  try {
    if (!(await lstat(file)).isSymbolicLink()) return { kind: 'file', file };
  } catch (error) {
    if (isNotFound(error)) return { kind: 'file', file };
    return { kind: 'unreadable', file, reason: 'mboard can’t read it.' };
  }
  try {
    return { kind: 'file', file: await realpath(file) };
  } catch {
    return { kind: 'unreadable', file, reason: 'It is a link to a file that isn’t there.' };
  }
}

async function readSettings(file: string): Promise<Read> {
  let text: string;
  let mode: number;
  try {
    mode = (await stat(file)).mode & 0o777;
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (isNotFound(error)) return { kind: 'read', settings: undefined, mode: undefined };
    return { kind: 'unreadable', reason: 'mboard can’t read it.' };
  }
  try {
    return { kind: 'read', settings: text.trim() === '' ? undefined : JSON.parse(text), mode };
  } catch {
    return { kind: 'unreadable', reason: 'It isn’t valid JSON.' };
  }
}
