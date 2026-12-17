# 68. A menu the terminal opens shows in the chat, with a key for each of its hints

- Status: accepted (asked for by the user, 2026-12-17)
- Qualifies: ADR 0027 (keys pressed only while Claude waits; the screen read only then), ADR 0038 (Claude Code's own commands open menus the chat can't drive) and ADR 0064 (what counts as a prompt)

## Context

Sending `/resume` from the chat drawer opened Claude Code's session picker in the terminal, and the drawer showed nothing of it: "Idle" in its header and "Sending…" under the message for a minute. Herdr said the session was idle the whole time, the drawer read the screen only while Herdr said blocked, and `/resume` writes nothing to the transcript. Many commands do the same: `/model`, `/config`, `/agents`, `/permissions`, `/mcp` and others each open a menu of their own shape, and Claude Code adds more. Typing a message there was worse: the screen ended "esc to close", not "esc to cancel", so main didn't take it for a prompt and would have typed the message into the picker's search.

Read from Claude Code 2.1.347 through Herdr, two things hold whatever the menu:

- **At rest, the bottom of the screen is always the input box**: a rule, the `❯` row with any draft under it, a rule, then the status and mode lines. Once the session is named, the top rule holds its title (`──── Stack9 test case image uploads ─`), with as few dashes either side as a narrow pane leaves; it is the input box's only when the `❯` row is right under it. A menu draws in its place.
- **A menu ends with a keys hint**, `·`-separated `<key> to <action>`, such as `↑/↓ to navigate · space to preview · enter to resume · ctrl+a to show all projects · ctrl+r to rename · esc to close`.

## Decision

- **A terminal overlay is a menu the terminal shows in place of the input box while Herdr says Claude is idle or done.** It is told by the input box missing at the bottom, not by recognising each menu, so a menu never seen before counts. The input box counts in bash mode (`!`) and with a rule in its draft, under any number of status lines, unless a menu's keys hint is drawn under it.
- **A menu must say so itself**: the top border Claude Code draws over it (`▔`), or a keys hint at its bottom naming keys mboard knows. A screen with neither, such as one mboard can't read or the input box in a shape it doesn't know, is no menu, so it never locks the reply box. A question or permission prompt is no menu either, by its footer (ADR 0064), or while the screen shows an open question of the session, whatever Herdr says (ADR 0063).
- **Main reads the screen of a session at rest**, while the drawer follows it: every 5 seconds, at every poll for 10 seconds after the drawer opens the session or acts on it, and at every poll while a menu shows. Before, it read the screen only while Claude waited.
- **The drawer shows the menu**: the lines below its top border, refreshed with every poll, with a button for each key its hint offers, named by what the hint says it does, such as "Enter resume" or "⌃A show all projects". Hints whose keys it doesn't know are left out, and so are Ctrl+C, Ctrl+D and Ctrl+Z, which interrupt, quit or suspend Claude Code. Esc is added when the hint doesn't offer it. A menu with no hint it can read gets only the arrows and Esc, which move and back out but pick nothing. A box types one line into the menu only when it shows a search box (`⌕` or "type to …"): elsewhere a letter or digit can pick a row.
- **Main presses only what the menu offers**, while Claude is at rest, the terminal still shows a menu, and its title and keys hint are the ones the person saw: a key the hint doesn't name, Ctrl chords among them, is refused. The cursor may have moved within the menu; the title and hint say it is the same one, and a level deeper with the same hint has another title. Without a hint, the menu's lines must be the ones the person saw. Esc keeps its 1.5 seconds from the last (ADR 0064). Space is typed, since Herdr's documents name no key for it. Typed text is one line of at most 200 characters, with no control characters.
- **Nothing else is typed into a menu.** A message, Compact, Clear and Hand off & clear are refused with "A menu is open in the terminal. Close it first.", and the drawer locks the reply box and the commands while one shows, saying to close it. So are they when the screen can't be read and the last read showed a menu, and when backing out of a prompt with Esc leaves a menu open. A question or permission prompt on the screen still says to answer it first.
- **A failed read keeps the last screen** of a session at rest, so a menu doesn't drop out of the drawer while Herdr is slow.
- **A message that opened a menu stops showing as "Sending…"** once the menu shows.

## Consequences

- Any menu Claude Code opens, from the chat or at the terminal, can be worked from the drawer without a change to mboard, as long as it keeps the input box and the keys hint as they are.
- While the drawer is open on a session at rest, Herdr is asked for the screen every 5 seconds rather than never: one more `herdr agent read` each time, stopped with the drawer.
- A menu drawn without a `▔` border and without a keys hint mboard can read doesn't show in the drawer; the drawer stays as it was before this change for it. Typing into a search box is the only free text that reaches a menu.
- A permission prompt whose footer doesn't end "esc to cancel", while Herdr wrongly says idle, would show as a menu with the keys its hint offers. Herdr reports such prompts as blocked.
- Herdr's key names come from its documents: `left`, `right`, `backspace`, `shift+tab` and `ctrl+<letter>` are named there. A key Herdr doesn't take is refused by Herdr before anything is pressed.
