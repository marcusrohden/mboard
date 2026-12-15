# 45. Esc acts only within the chat, never closing the drawer

- Status: accepted (asked for by the user, 2026-12-15)
- Qualifies: ADR 0027 (Esc closes the chat drawer), ADR 0042 (Esc while a question card settles) and ADR 0044 (Esc while the last answer settles)

## Context

Esc in the chat drawer did two jobs: it acted on the chat, declining a question card or closing the skills list, and otherwise it closed the drawer. Which one it did depended on what the drawer showed at that moment, on whether a card had just settled, and on where focus was. So an Esc meant for the chat often closed the drawer instead, as when a card had just been answered or the terminal moved on, and the person had to open the agent's chat again.

## Decision

- **Esc never closes the chat drawer.** Only its ✕ does, and focus still goes back to the agent's name on its card.
- **Esc acts only within the chat**, as before: it declines the question a card shows, closes the skills list, and does nothing while the person is typing, has files attached, an answer is being sent, or the key is held down.
- **Esc in the drawer never reaches the rest of the window**, even while the person is typing or has files attached, so it can't close a task drawer open beside the chat and lose what is being edited there.
- **Where Esc used to close the drawer, it now does nothing**: with no question card, at a prompt shown only as the terminal, while a card settles after an answer or decline (ADR 0042), and on the review step while the last answer settles (ADR 0044). It still never reaches the terminal there; the terminal's own Esc key below a prompt still presses it.

## Consequences

- Closing the drawer from the keyboard means tabbing to ✕. The drawer has no other keyboard shortcut to close it.
- The settling of a card after an answer still keeps a second Esc from reaching the terminal; it no longer doubles as the way to close the drawer.
