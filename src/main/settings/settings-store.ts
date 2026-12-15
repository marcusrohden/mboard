import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_AGENT_PROMPT,
  agentSystemPrompt,
  isRecord,
  legacyAgentPrompt,
  sanitiseBoardSettings,
  type BoardSettings,
} from '../../domain';
import { AtomicFileWriter } from '../fs/atomic-file-writer';
import { isNotFound } from '../fs/fs-errors';
import { SerialQueue } from '../fs/serial-queue';
import type { AppSettings, AppSettingsStore, WindowBounds } from '../ports';

export const SETTINGS_FILE_NAME = 'settings.json';

/** What missing or unreadable app settings read as. */
export const DEFAULT_APP_SETTINGS: Readonly<AppSettings> = Object.freeze({ openAtLogin: true });

/**
 * The keys where an earlier mboard kept its one board's settings. They are read once, to make the first profile
 * (ADR 0019), and written back exactly as they were found, so a downgraded mboard still finds its board.
 */
export const LEGACY_BOARD_KEYS = ['boardPath', 'ageThresholds', 'agent'] as const;

type RawSettings = Record<string, unknown>;

export const SettingsStoreMessage = {
  notRead: "mboard couldn't read its settings.",
} as const;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function readOpenAtLogin(value: unknown): boolean {
  return typeof value === 'boolean' ? value : DEFAULT_APP_SETTINGS.openAtLogin;
}

function readWindowBounds(value: unknown): WindowBounds | undefined {
  if (!isRecord(value)) return undefined;
  const { x, y, width, height } = value;
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(width) || !isFiniteNumber(height)) return undefined;
  if (width <= 0 || height <= 0) return undefined;
  return { x, y, width, height };
}

/**
 * Turns whatever `settings.json` held into valid app settings. Each field that is missing or invalid falls back
 * to its default on its own, so one bad value never loses the others.
 */
export function sanitiseAppSettings(raw: unknown): AppSettings {
  const source = isRecord(raw) ? raw : {};
  const settings: AppSettings = { openAtLogin: readOpenAtLogin(source['openAtLogin']) };
  const windowBounds = readWindowBounds(source['windowBounds']);
  if (windowBounds !== undefined) settings.windowBounds = windowBounds;
  const systemPrompt = agentSystemPrompt(source['agentSystemPrompt']);
  if (systemPrompt !== null) settings.agentSystemPrompt = systemPrompt;
  return settings;
}

function legacyBoardValues(raw: RawSettings): RawSettings {
  return Object.fromEntries(LEGACY_BOARD_KEYS.filter((key) => key in raw).map((key) => [key, raw[key]]));
}

/**
 * Keeps the settings every profile shares, open at login and the window bounds, in `settings.json` inside the
 * user-data folder. Reads always go to disk, and updates are serialised read-modify-writes, written atomically.
 * The board settings an earlier mboard kept there are carried through every write untouched.
 */
export class FileAppSettingsStore implements AppSettingsStore {
  private readonly filePath: string;
  private readonly updates = new SerialQueue();
  private readonly writer = new AtomicFileWriter();

  constructor(private readonly userDataPath: string) {
    this.filePath = path.join(userDataPath, SETTINGS_FILE_NAME);
  }

  async read(): Promise<AppSettings> {
    try {
      return sanitiseAppSettings(await this.readRaw());
    } catch {
      return { ...DEFAULT_APP_SETTINGS };
    }
  }

  /**
   * The board folder and board settings an earlier mboard kept for its one board, which the first profile starts
   * from. Defaults for each one missing, or when the file holds no settings at all.
   *
   * @throws Error with a user-presentable message when `settings.json` is there but can't be read, so the first
   * profile is never made without the board the file holds.
   */
  async legacyBoardSettings(): Promise<BoardSettings> {
    return sanitiseBoardSettings(await this.readRaw());
  }

  /**
   * The agent prompt an earlier version of mboard kept in `settings.json`, read from the file as it is, since
   * `read` no longer has it. The default prompt when the file or the prompt is missing or can't be read.
   */
  async legacyAgentPrompt(): Promise<string> {
    try {
      const raw = JSON.parse(await readFile(this.filePath, 'utf8')) as unknown;
      return legacyAgentPrompt(isRecord(raw) ? raw['agent'] : null);
    } catch (error) {
      if (!isNotFound(error)) console.error('mboard could not read the agent prompt from its settings:', error);
      return DEFAULT_AGENT_PROMPT;
    }
  }

  /**
   * Merges `patch` into the stored settings and writes them, with the board settings an earlier mboard kept.
   *
   * @throws Error with a user-presentable message when `settings.json` is there but can't be read, rather than
   * write over what it holds.
   */
  update(patch: Partial<AppSettings>): Promise<AppSettings> {
    return this.updates.run(async () => {
      const raw = await this.readRaw();
      const next = sanitiseAppSettings({ ...raw, ...patch });
      await mkdir(this.userDataPath, { recursive: true });
      await this.writer.write(this.filePath, `${JSON.stringify({ ...legacyBoardValues(raw), ...next }, null, 2)}\n`);
      return next;
    });
  }

  /**
   * What `settings.json` holds: nothing when it is missing or isn't a JSON object.
   *
   * @throws Error with a user-presentable message when the file is there but can't be read.
   */
  private async readRaw(): Promise<RawSettings> {
    let text: string;
    try {
      text = await readFile(this.filePath, 'utf8');
    } catch (error) {
      if (isNotFound(error)) return {};
      console.error('mboard could not read its settings:', error);
      throw new Error(SettingsStoreMessage.notRead);
    }
    try {
      const parsed = JSON.parse(text) as unknown;
      return isRecord(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
}
