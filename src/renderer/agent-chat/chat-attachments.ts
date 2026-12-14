import { CHAT_IMAGE_TYPES, MAX_CHAT_IMAGE_BYTES, isChatImageType } from '../../domain';
import { getMboardApi } from '../mboard-api';

/** A file attached to the message being written: where it is, its name, and a picture's preview. */
export interface ChatAttachment {
  path: string;
  name: string;
  /** A data URL of a picture small enough to preview, else `null`. */
  preview: string | null;
}

/** The result of attaching files: those attached, and why any others weren't. */
export interface AttachResult {
  attached: ChatAttachment[];
  problems: string[];
}

const MAX_PREVIEW_BYTES = 5 * 1024 * 1024;

/** Where `file` lives on disk, or `''` for one with no file of its own, such as a picture pasted from a screenshot. */
export function pathOfFile(file: File): string {
  return window.mboardFiles?.pathOf(file) ?? '';
}

function previewOf(file: File): Promise<string | null> {
  if (!isChatImageType(file.type) || file.size > MAX_PREVIEW_BYTES) return Promise.resolve(null);
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

async function savedPathOf(file: File): Promise<string> {
  const onDisk = pathOfFile(file);
  if (onDisk !== '') return onDisk;
  if (!isChatImageType(file.type)) {
    throw new Error(`${file.name || 'That file'} isn't a file on disk or a picture mboard can save.`);
  }
  if (file.size > MAX_CHAT_IMAGE_BYTES) {
    throw new Error(`${file.name || 'That picture'} is bigger than ${MAX_CHAT_IMAGE_BYTES / 1024 / 1024} MB.`);
  }
  return getMboardApi().saveChatImage(file.type, new Uint8Array(await file.arrayBuffer()));
}

function nameOf(file: File, path: string): string {
  if (file.name !== '' && file.name !== 'image.png') return file.name;
  return path.split('/').pop() || `picture.${CHAT_IMAGE_TYPES[file.type] ?? 'png'}`;
}

/**
 * Attaches pasted or dropped `files`: one on disk by its path, and a picture with no file of its own once main has
 * saved it. A file that can't be attached is left out, and the reason told.
 */
export async function attachFiles(files: readonly File[]): Promise<AttachResult> {
  const results = await Promise.all(
    files.map(async (file): Promise<ChatAttachment | string> => {
      try {
        const path = await savedPathOf(file);
        return { path, name: nameOf(file, path), preview: await previewOf(file) };
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    }),
  );
  return {
    attached: results.filter((result): result is ChatAttachment => typeof result !== 'string'),
    problems: results.filter((result): result is string => typeof result === 'string'),
  };
}
