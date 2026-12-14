import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CHAT_IMAGE_TYPES, MAX_CHAT_IMAGE_BYTES } from '../../domain';

/** What the chat's picture saver needs: the folder to save in, and how a new file is named. */
export interface ChatImagesOptions {
  /** The folder pictures are saved in, made when first needed: under the system's temporary folder. */
  folder: string;
  newId?: () => string;
}

/**
 * Saves pictures pasted into the chat that have no file of their own, such as a screenshot on the clipboard
 * (ADR 0032), so the message can name them by path. Each gets a new random name, in a folder of mboard's own, readable
 * only by the person; the system clears it as it does its temporary folder.
 */
export class ChatImages {
  readonly #folder: string;
  readonly #newId: () => string;

  constructor(options: ChatImagesOptions) {
    this.#folder = options.folder;
    this.#newId = options.newId ?? (() => randomUUID());
  }

  /**
   * Saves `bytes`, a picture of MIME type `type`, and resolves with the saved file's absolute path.
   *
   * @throws Error when the type isn't a picture the chat takes, or the picture is too big.
   */
  async save(type: string, bytes: Uint8Array): Promise<string> {
    const extension = CHAT_IMAGE_TYPES[type];
    if (extension === undefined) throw new Error('mboard can only attach PNG, JPEG, GIF and WebP pictures.');
    if (bytes.byteLength > MAX_CHAT_IMAGE_BYTES) {
      throw new Error(`Pictures can be up to ${MAX_CHAT_IMAGE_BYTES / 1024 / 1024} MB.`);
    }
    await mkdir(this.#folder, { recursive: true, mode: 0o700 });
    const file = path.join(this.#folder, `${this.#newId()}.${extension}`);
    await writeFile(file, bytes, { mode: 0o600, flag: 'wx' });
    return file;
  }
}
