# 32. Claude's questions as cards in the chat, and files pasted into it

- Status: accepted (asked for by the user, 2026-12-14)
- Qualifies: ADR 0027 (the chat drawer answers questions and carries files)

## Context

When Claude asked the person something with its question tool, the chat only mirrored the terminal's text, with keys for 1, 2, 3, the arrows, Enter and Esc. Long questions wrapped into a block that was hard to read, and there was no way to write an answer of one's own. The person also wanted to paste pictures and files into the chat, as they do in the terminal.

## Decision

- **A question Claude asks shows as a card while Claude waits on it.** The card is built from the question tool call in the transcript, not from the screen. It shows the question's tag, its text, each answer Claude offers with what it means, as a button, and a box for an answer of one's own. When a call asks several questions, the card shows the one the terminal shows now as its prompt: the question's text followed by each of its answers, numbered in order, the lowest such on the screen, so a question quoted in Claude's text or listed for review doesn't count, and says how far along it is. The terminal view and its keys stay folded away under the card. They open on their own for a question the card can't answer: one that takes several answers, or one with more answers than the digits reach. Without an open question, as at a permission prompt, the drawer shows the terminal and its keys as before.
- **Answering presses what the person would.** Main checks, just before acting, that the session is blocked, that the transcript still has that question call open, and that the terminal shows that very question. An offered answer is picked by its number. An answer of one's own picks the row after Claude's answers by its number, types the words with Herdr's `pane send-text` (`agent prompt` is refused while the agent is blocked), then presses Enter, with a short pause between the steps for the terminal to draw. Own answers are one line, with no control characters.
- **The conversation keeps each question**, with the person's answers as Claude Code records them in the result's `toolUseResult.answers`, or "Declined" when the result is an error.
- **Pasting or dropping files attaches them.** A file on disk goes by its path, which the preload script reads with `webUtils.getPathForFile`. A picture with no file of its own, such as a screenshot on the clipboard, is saved by main first: PNG, JPEG, GIF or WebP, up to 20 MB, under a random name in `mboard-chat-images` in the system's temporary folder, readable only by the person. The message names each file by its absolute path on a line of its own, after what was typed. Herdr types a message as a paste, so Claude Code shows an image path as an image, and Claude can read any file by its path. Attached files show above the reply box, pictures with a preview, until sent or removed. A message carries up to 10.

## Consequences

- The keys a multi-answer question takes in Claude Code's prompt aren't relied on: those questions are answered with the terminal's keys, as before.
- If Claude Code changes how its question prompt numbers its rows, an answer could pick the wrong row. The check that the terminal shows the question keeps it from landing on any other prompt.
- Saved pictures stay in the temporary folder until the system clears it.
