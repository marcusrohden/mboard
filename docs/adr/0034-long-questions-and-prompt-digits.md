# 34. Long questions found by their end, and a digit per prompt row

- Status: accepted (asked for by the user, 2026-12-14)
- Qualifies: ADR 0032 (how the chat tells which question the terminal shows) and ADR 0027 (the terminal's answer keys)

## Context

A long question Claude asked wrapped into more lines than the terminal had room for, so its opening lines scrolled off the top. mboard looked for the question's start on the screen, didn't find it, and showed the raw terminal instead of the card. The terminal's keys also offered only 1, 2 and 3, though that question had five rows.

## Decision

- **A question also counts as shown when only its end shows, at the top of the screen.** As before, a question counts where its start is followed by each of its answers, numbered in order, and the lowest such wins. When none does, a question counts where its end is the first thing on the screen, right above each of its answers, numbered in order: at least 24 letters and digits of it, or all of a shorter question. Spacing, wrapping and borders are ignored as before. When two of a call's questions fit, as when they end alike, none counts, and the drawer shows the terminal's keys. Main checks the same rule against its own read of the screen before answering.
- **Only the top of the screen counts for an end**, because a question's start scrolls off only when its prompt fills the screen. Anywhere else, a question whose end merely repeats another's, or a question's end quoted in Claude's text, could pass for the prompt, and main would press a digit on another question. Herdr's read of the visible screen starts with the pane's own first line, with nothing of its own above it.
- **The screen is still read as it shows, not its scrollback.** Claude Code redraws its prompt in place, so old frames in the scrollback could match a prompt that's gone.
- **The terminal's keys offer a digit per row of the prompt at the bottom of the screen.** The rows are counted from the screen's last row numbered 1, through each next number in order, with descriptions between them, up to 9. A numbered list in Claude's text above the prompt doesn't count. When no numbered row shows, the keys stay 1, 2 and 3.

## Consequences

- A question quoted in full in Claude's text right above a list that happens to carry its answers, numbered in order, would pass for the prompt, as it could before; one quoted only in part doesn't. Main's check that the session is blocked on that question call still holds.
- If Herdr ever put a line of its own above the pane's text, a long question would show as the terminal again, not as a wrong card.
- A question cut short with an ellipsis by the terminal is still found by its start.
- A digit for a row that isn't there is harmless: main presses it only while the screen still matches what the person saw.
