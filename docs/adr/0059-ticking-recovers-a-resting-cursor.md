# 59. Ticking answers from the chat steps off an empty own-answer row, and survives a dropped key

- Status: accepted (asked for by the user, 2026-12-15)
- Qualifies: ADR 0049 (tick several answers from the chat), its "one's own answer at the terminal wins"

## Context

The person kept getting "Your own answer is under way at the terminal. Finish this question there." when ticking answers from the chat. Main refused whenever the cursor rested on the row for one's own answer, not only when an answer had been written there. That row is on the way from the answers to Next. One Down key the terminal let go, during an earlier tick or at the terminal, left the cursor there with nothing written. From then on, every tick from the chat was refused, though no own answer was under way.

Claude Code 2.1.347, checked in a real session: a digit with the cursor on that row is typed into it as text. Up moves the cursor off the row without writing anything. Down from it reaches Next.

## Decision

- **Only a ticked own-answer row means an own answer is under way.** Main still presses nothing then, and says so.
- **A cursor resting on that row with nothing written is moved up off it first**, then main ticks as before. If the cursor is still on that row, main stops without ticking. A cursor already on Next or Submit, as after an Enter the terminal let go, stays there: digits tick without moving it.
- **Main reads the screen after every key**, digit or Down.
  - It stops if a digit moved the cursor, so no digit can land on the own-answer row.
  - It presses Down again while the cursor is short of Next or Submit, but only once a second read, after another pause, agrees the cursor didn't move. That way a slow redraw isn't taken for a dropped key. It presses Down at most as many times as there are rows to Next.
  - It presses Enter only with the cursor on Next or Submit and just the chosen answers ticked. Otherwise it stops, saying the screen changed, as before.

## Consequences

- A tick that failed halfway can be retried from the chat.
- Each tick takes one screen read per key more than before: a few short Herdr reads.
