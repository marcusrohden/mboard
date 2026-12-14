# 42. Cancel a question Claude asked, as Esc does in the terminal

- Status: accepted (asked for by the user, 2026-12-15)
- Qualifies: ADR 0027 (Esc closes the chat drawer) and ADR 0032 (a question's card)

## Context

In the terminal, the person often answers a question Claude asked by pressing Esc and then typing what they want instead. The chat drawer's question card offered its answers and a box for one's own answer, but declining the question meant opening "Answer in the terminal" and pressing its Esc key, and pressing Esc on the keyboard closed the drawer instead.

## Decision

- **The question card has a Cancel button**, marked with Esc, beside its tag. It declines the question, as the terminal's Esc does, which ends Claude's turn, and then moves focus to the reply box, so the person can type what they want once Claude stops waiting.
- **Main checks a decline like an answer.** The drawer sends it as one more kind of answer to the question call, and main presses Esc only while the session still waits on that very question and the terminal shows it (ADR 0032, ADR 0034). A decline that arrives late, after Claude has moved on, is refused rather than interrupting Claude's next turn. Unlike picking an answer, a decline works for a question that takes several answers too. Like the terminal's Esc, it stops a handoff whose note Claude is writing.
- **A question the drawer has just answered or declined is settled for three seconds**, while the terminal moves on: the card's buttons and the terminal's keys under it are disabled, and Esc closes the drawer, so a second press, or Esc meant to close the drawer, doesn't reach the terminal. Only that question settles: the next question of the same call can be answered as soon as the terminal shows it. Esc held down while a card shows repeats nothing, neither declining nor closing, and Esc while an answer is being sent does nothing.
- **Focus stays where the person can carry on.** After a decline it moves to the reply box. A button pressed loses focus while it is disabled; when main refuses the answer, focus goes back to it, and otherwise to the card.
- **Esc on the keyboard cancels a question the drawer shows as a card**, rather than closing the drawer. As before, Esc does nothing while the person is typing in a box with text in it, or in the reply box with files attached. Once Claude stops waiting, Esc closes the drawer again.
- **Esc still closes the drawer at any other prompt**, such as a permission prompt shown as the terminal, so a key meant to close the drawer can't decline a permission. The terminal's Esc key below the prompt still declines it.

## Consequences

- While a question shows, a person who only wanted to close the drawer cancels the question instead. They close it with ✕, or with Esc once the card is settled or Claude stops waiting.
- A refused decline shows why as a notice, and the card stays. The transcript records a declined question as declined, shown as "Declined" in the conversation.
- The terminal's own Esc key below the card is pressed whatever the terminal shows, as in ADR 0027, except while the question is settled.
- Within three seconds of answering one question of a call that asks several, Esc declines the next one the card shows, and with it the whole call, as Esc does in the terminal. The next question shows before Esc is pressed, so the person sees what they decline.
- What guards against a late Esc is main's check, not the three seconds: after them, a card still showing a question Claude has moved on from sends a decline that main refuses, with a notice.
