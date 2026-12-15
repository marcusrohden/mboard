import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { sanitiseViewPreferences, type ViewPreferenceKey, type ViewPreferences } from '../../domain';
import { AtomicFileWriter } from '../fs/atomic-file-writer';
import { isNotFound } from '../fs/fs-errors';
import { SerialQueue } from '../fs/serial-queue';
import type { ViewPreferencesStore } from '../ports';

export const VIEW_PREFERENCES_FILE_NAME = 'view-preferences.json';

/** User-presentable messages from the view preferences store. */
export const ViewPreferencesMessage = {
  notRead: "mboard couldn't read how you last left its views.",
} as const;

/**
 * Keeps how the person last left mboard's views in `view-preferences.json` inside the user-data folder, shared by
 * every profile (ADR 0050). Reads go to disk, and each change is a serialised read-modify-write, written atomically,
 * so two quick changes never lose one another.
 */
export class FileViewPreferencesStore implements ViewPreferencesStore {
  private readonly filePath: string;
  private readonly updates = new SerialQueue();
  private readonly writer = new AtomicFileWriter();

  constructor(private readonly userDataPath: string) {
    this.filePath = path.join(userDataPath, VIEW_PREFERENCES_FILE_NAME);
  }

  /** The view preferences kept: none when the file is missing, or isn't JSON mboard can read. */
  async read(): Promise<ViewPreferences> {
    try {
      return await this.readKept();
    } catch {
      return {};
    }
  }

  /**
   * Keeps `value` for `key`, with every other preference kept as it was.
   *
   * @throws Error with a user-presentable message when the file is there but can't be read, rather than write over
   * what it holds.
   */
  set(key: ViewPreferenceKey, value: string): Promise<ViewPreferences> {
    return this.updates.run(async () => {
      const next = { ...(await this.readKept()), [key]: value };
      await mkdir(this.userDataPath, { recursive: true });
      await this.writer.write(this.filePath, `${JSON.stringify(next, null, 2)}\n`);
      return next;
    });
  }

  /**
   * What the file keeps: nothing when it is missing or isn't JSON.
   *
   * @throws Error with a user-presentable message when the file is there but can't be read.
   */
  private async readKept(): Promise<ViewPreferences> {
    let text: string;
    try {
      text = await readFile(this.filePath, 'utf8');
    } catch (error) {
      if (isNotFound(error)) return {};
      console.error('mboard could not read its view preferences:', error);
      throw new Error(ViewPreferencesMessage.notRead);
    }
    try {
      return sanitiseViewPreferences(JSON.parse(text) as unknown);
    } catch {
      return {};
    }
  }
}
