# 64. Acting on an agent that waits on you presses Esc first

- Status: accepted (asked for by the user, 2026-12-16)
- Qualifies: ADR 0027 (replying from the chat drawer), ADR 0030 (Clear context from an agent's card), ADR 0042 (cancelling a question) and ADR 0063 (the screen counts as waiting)

## Context

While Claude waited on the person, at a question or any other prompt, every action on the agent was refused with "Claude is waiting at a prompt in the terminal. Answer it first.": a message from the reply box, and Clear context, Clear, Compact and Hand off & clear. In the terminal, the person backs out of the prompt with Esc and carries on. Clicking Clear context on an agent that waits should do the same: press Esc to decline what Claude asked, then `/clear`.

## Decision

- **A message, Clear context, Clear, Compact and Hand off & clear press Esc first while Claude waits.** Esc declines the question, or the prompt, and ends Claude's turn, as at the terminal.
- **Esc is pressed only while the screen itself shows a prompt**: a numbered row holding the cursor, with nothing saying Claude is working, or a question the card would show (ADR 0063), while Herdr says Claude is blocked or working. Herdr's status can lag the screen, so it is never enough on its own: a stale blocked over a turn under way, an empty read or Claude Code's input box gets no Esc. When Herdr says blocked but the screen shows no such prompt, the action is refused with "Answer it first", as before.
- **Main then reads the pane, 150 ms apart, up to forty times, until two reads in a row show no prompt**, so the moment between one question call and the next isn't taken for the end. Each read also waits on Herdr, so this can take several seconds more. A message then goes. A command waits on until Claude is idle or done, and says Claude is busy if it isn't by then. If Herdr stops answering after Esc, main says nothing was sent.
- **Esc is pressed again only for a new prompt.** Each question call of a message shows after the last is declined, so each gets its own Esc, up to eight, even where Herdr reports the next call as working and the drawer follows another session. Esc is never pressed at Claude Code's input box, where two in a row open its rewind menu, nor twice on the same prompt. If the same prompt stays, main stops and says Claude still waits, typing nothing into it.
- **The drawer no longer locks the reply box or the commands while Claude waits.** The reply box says sending declines what Claude asked first, and a command's confirmation says it presses Esc first. Clear context on a card runs without asking, as before.
- An action on an agent that doesn't wait presses nothing first. A command while Claude works is still refused as busy.

## Consequences

- Typing in the reply box while a question's card shows, then sending, declines the question rather than answering it, as its placeholder says. The card's own answer box answers it.
- A prompt Claude Code shows without a numbered row holding the cursor, and that isn't a question the card reads, can't be backed out of from the chat: the action says to answer it first.
- A message sent while Claude waits at a permission prompt denies that permission first, as Esc does at the terminal.
- If Herdr says blocked as it types, the message is still refused with "Answer it first", as before.
