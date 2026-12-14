# 36. The chat drawer resizes from its left edge

- Status: accepted (asked for by the user, 2026-12-14)
- Qualifies: ADR 0027 (the chat drawer)

## Context

The chat drawer was as wide as every other drawer, 400 pixels. Long replies, code and the terminal's text wrapped tightly in it, and the person wanted to make it wider.

## Decision

- **The drawer's left edge is a handle.** Dragging it makes the drawer wider or narrower, between 320 pixels and 70% of the window, and never past 1,200 pixels, so the Agents view beside it stays usable. The handle sits inside the drawer, clear of the view's scrollbar, and highlights in the agent's colour on hover and focus. While a drag runs, nothing on the page is selected and the cursor stays a resize cursor. A press that moves less than 3 pixels isn't a drag, so it saves nothing, and a double click after a real drag doesn't reset it.
- **The keys work too.** The edge takes focus as a separator that names the drawer it controls and says its width in pixels. The arrow keys move it 16 pixels, or 64 with Shift; Home and End take it to its narrowest and widest. A double click puts it back to 400 pixels.
- **The width is remembered** in the renderer's local storage, like the Agents view's layout, and shared by every profile and agent. A drag is remembered once it ends, not at each step. A stored value that isn't a width the drawer can take falls back to 400 pixels.
- **A narrower window narrows the drawer.** The width the person chose is kept, and the drawer shows it within what the window allows now, following the window as it resizes. A window made smaller and then bigger again gets the chosen width back, and a drag or a key starts from the width shown, not the one kept.

## Consequences

- Other drawers, such as the task drawer, keep their fixed width.
- The city and the cards fill what the drawer leaves, as they do at any window size (ADR 0025).
