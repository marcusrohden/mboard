# 34. Long questions found by their end, and a digit per prompt row

- Status: accepted (asked for by the user, 2026-12-14)
- Qualifies: ADR 0032 (how the chat tells which question the terminal shows) and ADR 0027 (the terminal's answer keys)

## Context

A long question Claude asked wrapped into more lines than the terminal had room for, so its opening lines scrolled off the top. mboard looked for the question's start on the screen, didn't find it, and showed the raw terminal instead of the card. The terminal's keys also offered only 1, 2 and 3, though that question had five rows.

## Decision

- **A question counts only where its text sits right above its answers.** Before, a question counted where its start showed anywhere above each of its answers, numbered in order, so a short question whose words appear inside a longer one could pass for it. Now the text right above the first answer must be the question's: all of it; or, when the screen shows only part of it, at least 24 letters and digits of it (or all of a shorter question), either its end as the first thing on the screen, when its start has scrolled off the top, or its start, when the terminal cut its end short. Spacing, wrapping and borders are ignored as before.
- **The lowest prompt wins, and a whole question over a part.** Where the lowest list of answers fits several of a call's questions, one shown whole wins over one shown in part. When that still leaves more than one, as when two cut-off questions end alike, none counts, and the drawer shows the terminal's keys. Main checks the same rule against its own read of the screen before answering, so a digit never lands on a question the card didn't show.
- **Only the top of the screen counts for an end**, because a question's start scrolls off only when its prompt fills the screen. Anywhere else, a question whose end merely repeats another's, or a question's end quoted in Claude's text, could pass for the prompt. Herdr's read of the visible screen starts with the pane's own first line, with nothing of its own above it.
- **The screen is still read as it shows, not its scrollback.** Claude Code redraws its prompt in place, so old frames in the scrollback could match a prompt that's gone.
- **The terminal's keys offer a digit per row of the prompt at the bottom of the screen.** The rows are counted from the screen's last row numbered 1, through each next number in order, with descriptions between them, up to 9. A numbered list in Claude's text above the prompt doesn't count. When no numbered row shows, the keys stay 1, 2 and 3.

## Consequences

- A question quoted in full in Claude's text right above a list that happens to carry its answers, numbered in order, would pass for the prompt, as it could before; one quoted only in part, or quoted with other words between it and the list, doesn't. Main's check that the session is blocked on that question call still holds.
- If Herdr ever put a line of its own above the pane's text, a long question would show as the terminal again, not as a wrong card.
- A question cut short by the terminal is still found by its start, right above its answers.
- A digit for a row that isn't there is harmless: main presses it only while the screen still matches what the person saw.
