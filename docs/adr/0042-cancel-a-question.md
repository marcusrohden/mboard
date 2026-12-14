# 42. Cancel a question Claude asked, as Esc does in the terminal

- Status: accepted (asked for by the user, 2026-12-15)
- Qualifies: ADR 0027 (Esc closes the chat drawer) and ADR 0032 (a question's card)

## Context

In the terminal, the person often answers a question Claude asked by pressing Esc and then typing what they want instead. The chat drawer's question card offered its answers and a box for one's own answer, but declining the question meant opening "Answer in the terminal" and pressing its Esc key, and pressing Esc on the keyboard closed the drawer instead.

## Decision

- **The question card has a Cancel button**, marked with Esc, beside its tag. It declines the question, as the terminal's Esc does, which ends Claude's turn, and then moves focus to the reply box, so the person can type what they want once Claude stops waiting.
- **Main checks a decline like an answer.** The drawer sends it as one more kind of answer to the question call, and main presses Esc only while the session still waits on that very question and the terminal shows it (ADR 0032, ADR 0034). A decline that arrives late, after Claude has moved on, is refused rather than interrupting Claude's next turn. Unlike picking an answer, a decline works for a question that takes several answers too.
- **A card the drawer has just answered or declined is settled for three seconds**, while the terminal moves on: its buttons are disabled and Esc closes the drawer, so a second press, or Esc meant to close the drawer, doesn't reach the terminal. Esc held down repeats nothing, and Esc while an answer is being sent does nothing.
- **Esc on the keyboard cancels a question the drawer shows as a card**, rather than closing the drawer. As before, Esc does nothing while the person is typing in a box with text in it, or in the reply box with files attached. Once Claude stops waiting, Esc closes the drawer again.
- **Esc still closes the drawer at any other prompt**, such as a permission prompt shown as the terminal, so a key meant to close the drawer can't decline a permission. The terminal's Esc key below the prompt still declines it.

## Consequences

- While a question shows, a person who only wanted to close the drawer cancels the question instead. They close it with ✕, or with Esc once the card is settled or Claude stops waiting.
- A refused decline shows why as a notice, and the card stays. The transcript records a declined question as declined, shown as "Declined" in the conversation.
- The terminal's own Esc key below the card is unchanged: it is pressed whatever the terminal shows, as in ADR 0027.
