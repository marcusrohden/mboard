# 43. The chat's reply box grows with what is typed

- Status: accepted (asked for by the user, 2026-12-15)
- Qualifies: ADR 0027 (the chat drawer's reply box and its conversation)

## Context

The chat drawer's reply box kept a fixed height of three lines whatever was typed in it. A longer message scrolled inside the box, so the person saw only a few lines of what they were about to send, unless they dragged the box's corner to make it taller, and the box stayed that tall afterwards.

## Decision

- **The reply box grows as its text needs more room**, a line at a time, and shrinks back as text is deleted, down to its old three-line height when empty or after sending. It uses the CSS `field-sizing: content`, which Electron's Chromium supports, so no script measures the text on each keystroke.
- **It grows to at most 30% of the drawer's height**, then scrolls inside. The cap is measured against the drawer, through a size container on it, rather than the window, because the drawer also holds the agent's details, the context bar and, at a prompt, the terminal; a cap of the window's height could squeeze the conversation to nothing in a short window. In a short drawer, with the details at their largest and the slash list open, the conversation can still get little room; the cap limits that rather than ruling it out.
- **While the box can't take a message**, such as while Claude waits at a prompt and the terminal shows, it keeps only its three-line height, scrolling a kept draft, so the terminal's keys keep their room.
- **The conversation stays at its end while the box grows or shrinks**, as it does when lines arrive, unless the person scrolled up. It follows its own size, so the end of Claude's last reply, the one being answered, stays in view. The scroll event for its own move to the end can arrive after the box has grown again; that event never counts as the person scrolling up.
- **Text with no spaces, such as a pasted link or path, wraps inside the box** rather than widening it, so Send and Stop stay in the drawer.
- **The box can no longer be resized by dragging its corner.** A dragged height would fix the box's size and stop it following the text; growing on its own replaces it.

## Consequences

- The conversation's scroll area gets shorter while a long message is being typed, and longer again once it is sent.
- Other text boxes, such as the New agent dialog's first message and task descriptions, keep their fixed size; they can follow later in the same way.
