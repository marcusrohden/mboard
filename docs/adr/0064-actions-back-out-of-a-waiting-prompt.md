# 64. Acting on an agent that waits on you presses Esc first

- Status: accepted (asked for by the user, 2026-12-16)
- Qualifies: ADR 0027 (replying from the chat drawer), ADR 0030 (Clear context from an agent's card), ADR 0042 (cancelling a question) and ADR 0063 (the screen counts as waiting)

## Context

While Claude waited on the person, at a question or any other prompt, every action on the agent was refused with "Claude is waiting at a prompt in the terminal. Answer it first.": a message from the reply box, and Clear context, Clear, Compact and Hand off & clear. In the terminal, the person backs out of the prompt with Esc and carries on. Clicking Clear context on an agent that waits should do the same: press Esc to decline what Claude asked, then `/clear`.

## Decision

- **A message, Clear context, Clear, Compact and Hand off & clear press Esc first while Claude waits.** Esc declines the question, or the prompt, and ends Claude's turn, as at the terminal.
- **A prompt counts only at the bottom of the screen.** Claude Code draws its prompts there: the screen ends with the prompt's keys hint, ending "esc to cancel", which a narrow pane may wrap onto two lines, with the cursor on a row above it and below the last rule Claude Code draws. Captured from Claude Code 2.1.348 through Herdr: a question ends with `↑/↓ to navigate · enter to select · esc to cancel`; the input box, whose cursor is the same `❯`, ends with the mode line, and while Claude works that line says "esc to interrupt". A prompt quoted higher up, in Claude's text or a tool's output, doesn't count. A read that fails or comes back empty counts as neither a prompt nor its absence.
- **The first Esc needs Herdr to agree.** Main presses it only on such a prompt while Herdr says Claude is blocked, or says it works and the prompt is an open question of the session the drawer follows (ADR 0063).
- **Nothing is typed where it could land in a prompt.** The action is refused with "Answer it first", typing nothing, while Herdr says blocked over a screen it won't back out of, while the bottom of the screen shows a prompt it won't back out of, while the screen shows an open question of the session the drawer follows, whatever its footer, or when the screen can't be read while that session has an open question.
- **Every Esc mboard presses in a pane is at least 1.5 seconds after the last**, whichever action pressed it: backing out, Stop, declining a question or the terminal's Esc key. So two can never make the double Esc that opens Claude Code's rewind menu.
- **Each new prompt gets one Esc.** Each question call of a message shows after the last is declined, even where Herdr reports the next as working and the drawer follows another session. Before the next Esc, main waits out the gap and reads again, and presses only if that same prompt still shows. At most eight are pressed. When the same prompt stays, or keeps changing, for eight reads, main stops and says Claude still waits.
- **Nothing is typed until two reads in a row show no prompt and Claude is idle or done.** A read the drawer matches to an open question doesn't count. Main reads the pane 150 ms apart, up to forty times and for 20 seconds at most. Declining ends Claude's turn, so waiting for rest also covers the moment between one question call and the next. If Claude never comes to rest, it says Claude is busy; if Herdr says blocked or a prompt still shows, that Claude still waits; if Herdr or the screen stops answering after Esc, that nothing was sent.
- **The drawer no longer locks the reply box or the commands while Claude waits.** The reply box says sending declines what Claude asked first, and a command's confirmation says it presses Esc first. Clear context on a card runs without asking, as before.
- An action on an agent that doesn't wait presses nothing first. A command while Claude works is still refused as busy, and a message is still queued.

## Consequences

- Typing in the reply box while a question's card shows, then sending, declines the question rather than answering it, as its placeholder says. The card's own answer box answers it.
- A prompt whose last line isn't a keys hint ending "esc to cancel" can't be backed out of from the chat: the action says to answer it first. The permission prompt's footer wasn't captured; if it differs, permissions keep that behaviour.
- Every message now reads the screen once before it is typed, so a prompt the drawer missed is never answered by a message.
- Backing out of several prompts takes at least 1.5 seconds per prompt after the first, and up to 20 seconds in all, holding the pane for other actions meanwhile. An Esc pressed within 1.5 seconds of another, such as Stop right after a decline, waits out the gap.
- A message sent while Claude waits at a permission prompt denies that permission first, as Esc does at the terminal.
- If Herdr says blocked as it types, the message is still refused with "Answer it first", as before.
