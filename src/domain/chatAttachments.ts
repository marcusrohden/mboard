/**
 * Files the person attaches to a chat message (ADR 0032): a pasted or dropped file goes by its path, and a pasted
 * picture with no file of its own is saved by main first. The message names each by its absolute path, on a line of
 * its own, which Claude reads, and which Claude Code shows as an image when it is one. These are the pure rules.
 */

/** The pictures main saves for the chat, by MIME type, with the extension each is saved with. */
export const CHAT_IMAGE_TYPES: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

/** The biggest picture main saves for the chat, in bytes. */
export const MAX_CHAT_IMAGE_BYTES = 20 * 1024 * 1024;

/** The most files one message can carry. */
export const MAX_CHAT_ATTACHMENTS = 10;

/** Whether main saves pictures of this MIME type for the chat. */
export function isChatImageType(type: string): boolean {
  return Object.hasOwn(CHAT_IMAGE_TYPES, type);
}

/** The message to send: what the person typed, then each attached file's path on a line of its own. */
export function messageWithAttachments(text: string, paths: readonly string[]): string {
  const typed = text.trim();
  if (paths.length === 0) return typed;
  return typed === '' ? paths.join('\n') : `${typed}\n\n${paths.join('\n')}`;
}
