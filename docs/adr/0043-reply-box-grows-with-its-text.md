# 43. The chat's reply box grows with what is typed

- Status: accepted (asked for by the user, 2026-12-15)
- Qualifies: ADR 0027 (the chat drawer's reply box)

## Context

The chat drawer's reply box kept the height of about three lines whatever was typed in it. A longer message scrolled inside the box, so the person saw only a few lines of what they were about to send, unless they dragged the box's corner to make it taller, and the box stayed that tall afterwards.

## Decision

- **The reply box grows as its text needs more room**, a line at a time, and shrinks back as text is deleted, down to its old height when empty or after sending. It uses the CSS `field-sizing: content`, which Electron's Chromium supports, so no script measures the text on each keystroke.
- **It grows to at most 40% of the window's height**, then scrolls inside, so the conversation above always keeps most of the drawer.
- **The box can no longer be resized by dragging its corner.** A dragged height would fix the box's size and stop it following the text; growing on its own replaces it.

## Consequences

- The conversation's scroll area gets shorter while a long message is being typed, and longer again once it is sent.
- Other text boxes, such as the New agent dialog's first message and task descriptions, keep their fixed size; they can follow later in the same way.
