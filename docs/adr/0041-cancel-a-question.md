# 41. Cancel a question Claude asked, as Esc does in the terminal

- Status: accepted (asked for by the user, 2026-12-15)
- Qualifies: ADR 0027 (Esc closes the chat drawer) and ADR 0032 (a question's card)

## Context

In the terminal, the person often answers a question Claude asked by pressing Esc and then typing what they want instead. The chat drawer's question card offered its answers and a box for one's own answer, but declining the question meant opening "Answer in the terminal" and pressing its Esc key, and pressing Esc on the keyboard closed the drawer instead.

## Decision

- **The question card has a Cancel button**, marked with Esc, beside its tag. It presses Esc once, as the terminal's Esc key does, which declines the question and ends Claude's turn, and moves focus to the reply box, so the person can type what they want once Claude stops waiting.
- **Esc on the keyboard cancels a question the drawer shows as a card**, rather than closing the drawer. As before, Esc does nothing while the person is typing in a box with text in it, or in the reply box with files attached. Once Claude stops waiting, Esc closes the drawer again.
- **Esc still closes the drawer at any other prompt**, such as a permission prompt shown as the terminal, so a key meant to close the drawer can't decline a permission. The terminal's Esc key below the prompt still declines it.

## Consequences

- While a question shows, a person who only wanted to close the drawer cancels the question instead. They close it with ✕, or with Esc once Claude stops waiting.
- Main presses keys only while Claude waits at a prompt (ADR 0027), so an Esc that reaches main after Claude stopped waiting is refused, and the drawer says why, rather than pressed in the terminal.
- Cancelling is a key press, so main presses it whatever the terminal shows, as for any Esc (ADR 0027). The transcript then records the question as declined, shown as "Declined" in the conversation.
