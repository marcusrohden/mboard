# 64. Acting on an agent that waits on you presses Esc first

- Status: accepted (asked for by the user, 2026-12-16)
- Qualifies: ADR 0027 (replying from the chat drawer), ADR 0030 (Clear context from an agent's card) and ADR 0042 (cancelling a question)

## Context

While Claude waited on the person, at a question or any other prompt, every action on the agent was refused with "Claude is waiting at a prompt in the terminal. Answer it first.": a message from the reply box, and Clear context, Clear, Compact and Hand off & clear. In the terminal, the person backs out of the prompt with Esc and carries on. Clicking Clear context on an agent that waits should do the same: press Esc to decline what Claude asked, then `/clear`.

## Decision

- **A message, Clear context, Clear, Compact and Hand off & clear press Esc first while Claude waits**, by Herdr's say or by a question the terminal shows (ADR 0063). Esc declines the question, or the prompt, and ends Claude's turn, as at the terminal.
- **Main then reads the pane, a short step apart, until Claude Code stops waiting**, for up to about six seconds. A message goes as soon as Claude no longer waits. A command waits on until Claude is idle or done, and says Claude is busy if it isn't by then.
- **Esc is pressed again only for a new prompt.** Each question call of a message shows after the last is declined, so each gets its own Esc, up to eight. Esc is never pressed twice on the same screen: a second Esc at Claude Code's input could open its rewind menu. If the same prompt stays, main stops and says Claude still waits, typing nothing into it.
- **The drawer no longer locks the reply box or the commands while Claude waits.** A command's confirmation says it presses Esc first, declining what Claude asked. Clear context on a card runs without asking, as before.
- An action on an agent that doesn't wait presses nothing first. A command while Claude works is still refused as busy.

## Consequences

- Typing in the reply box while a question's card shows, then sending, declines the question rather than answering it. The card's own answer box answers it.
- A message sent while Claude waits at a permission prompt denies that permission first, as Esc does at the terminal.
- If Herdr says blocked as it types, the message is still refused with "Answer it first", as before.
