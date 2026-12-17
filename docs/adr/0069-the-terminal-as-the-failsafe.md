# 69. What the chat doesn't recognise shows as the terminal

- Status: accepted (asked for by the user, 2026-12-17)
- Qualifies: ADR 0068 (menus the terminal opens), which shows only a menu that says it is one, at rest; and ADR 0027 (the screen read, and keys pressed, only while Claude waits)

## Context

ADR 0068 shows a menu only when it marks itself, with the `▔` border or a keys hint mboard can read, and only while Claude is at rest, so that a screen it misreads never locks the reply box. Anything else that took the input box's place left the drawer showing nothing:

- a menu drawn another way, or one opened while Claude works;
- a full-screen program run with `!`;
- a prompt while Herdr says idle;
- a screen from a Claude Code version mboard hasn't seen.

The person asked for a failsafe: when the chat doesn't know how to show what the terminal shows, it shows the terminal.

## Decision

- **Every screen falls into one of three cases.**
  - Claude Code's input box: the chat as usual.
  - A menu that says it is one, while Claude is at rest: its panel (ADR 0068).
  - Anything else, while Herdr says Claude is idle, done or working: the **terminal fallback**, the bottom 30 lines of the screen as they are, live.

  A prompt Herdr says Claude waits at keeps the drawer's own terminal and keys (ADR 0027). The fallback shows only once two reads in a row would show it, whatever showed before (a menu, a prompt Claude waited at, or a failed read), so a redraw caught midway doesn't flash it. It doesn't show during a handoff.

- **Main reads the screen while Claude works too**, as it does at rest (ADR 0068): every 5 seconds, every second for 10 seconds after the drawer opens the session or acts on it, and every second while the screen shows something other than the input box. A failed read keeps the last screen only at rest. While Claude works it drops it, so a stale question never stands for the screen.
- **What the fallback offers is the least that can do harm**, decided by main on the screen it reads, for what it shows and what it lets main press alike.
  - **At rest:** a keypad (↑ ↓ ← → Enter Esc Tab Space Backspace, no Ctrl chords) and a box to type one line.
  - **While Claude works:** only the arrows and Esc, and no typing. Should the screen be the input box in a shape mboard doesn't know, nothing typed can reach it and nothing can submit it.
  - **On a prompt**, by its footer (ADR 0064) or an open question of the session on the screen whatever Herdr says (ADR 0063): only Esc, which backs out.
- **Main presses a key or types only on the very screen the person saw**, read afresh and the same but for trailing spaces and blank lines, digits included. It does so only while Herdr doesn't say Claude waits, no handoff is under way, and the input box mboard knows isn't back. Esc keeps its gap (ADR 0064). After each key or line typed, the keypad waits for the screen to change, or 1.5 seconds, before it takes the next.
- **Sending asks first, where the fallback lets Enter through.**
  - While the fallback offers Enter (at rest, not at a prompt), the reply box stays usable, and says sending asks first.
  - While it doesn't (Claude working, or a prompt), the reply box is locked like for a menu, and main refuses a message while Claude works on a screen other than the input box, so the reply box can't do what the keypad won't.
  - Before a message goes, it asks "Send anyway?", since the text and Enter land in whatever the terminal shows.
  - The box stays sending while it asks. A no keeps the draft and its attachments.
  - Compact, Clear and Hand off & clear say so in the confirmation they already ask for.
- **A message that brought the fallback up stops showing as "Sending…"**, as for a menu (ADR 0068).

## Consequences

- The drawer is never blank for long while the terminal shows something: what mboard can't read, it shows as text, within about two seconds.
- While Claude works with the drawer open, Herdr is asked for the screen every 5 seconds, as at rest.
- A screen that changes all the time refuses keys as changed until it holds still. The person can work it in the terminal itself.
- "Nothing lands in the input box" holds for an input box mboard recognises. At rest, an input box in a shape it doesn't know shows as the fallback, and its keypad and typing reach it, after the person sees it. While Claude works, only the arrows and Esc do, and Esc can interrupt the turn, as at the terminal.
- A key pressed just as the screen closes can land on what replaces it. The check reads the screen right before the key, so the gap is one Herdr command.
- At rest, main sends a message whatever the screen shows, as before, apart from a menu (ADR 0068). The question is asked in the drawer, so a message sent before the drawer saw the screen goes without it.
