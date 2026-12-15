# 49. Tick several answers from the chat

- Status: accepted (asked for by the user, 2026-12-15)
- Qualifies: ADR 0032 (a question's card) and ADR 0034 (a digit per prompt row)

## Context

A question Claude asked that takes several answers (`multiSelect`) showed on its card as a list, with "pick them with the terminal keys below", so the person couldn't answer it from the chat, as they answer from mboard's chat drawer, not the terminal.

How Claude Code 2.1.347 shows and takes such a question was captured in a Herdr tab made for the purpose. A call of two questions, the first taking several answers:

```
  Ask  Fruits   Size   Submit

  Which fruits do you like?
  ❯ 1. [ ] Apple
           Crunchy
    2. [ ] Banana
           Soft
    3. [ ] Cherry
           Small
    4. [ ] Type something else
       Next

  ↑/↓ to navigate · ←/→ to switch · space to toggle · esc to cancel
```

- Pressing an answer's digit ticks it, or unticks it if ticked, and the cursor stays where it was: pressing 2 shows `2. [✔] Banana`.
- Down moves the cursor past the row for one's own answer to **Next**, where the keys hint says "enter to confirm", and Enter moves on to the next question.
- A call of one question has **Submit** in place of Next, and the tab bar is `Ask · Colours`; Enter there submits the answers.
- The review step lists the ticked answers by the question's tag in the order they were ticked, such as `Fruits:  Cherry, Apple`.
- Herdr's own keys have no space, which also toggles; the digits do the same.

## Decision

- **The card shows each answer as a tick box only where main can read the ticks** on the terminal's screen, by the rule below; otherwise the answers are listed, with the terminal and its keys open under them. Each answer is a tick box with what it means, and **Next**, or **Submit** for a call of one question, as the terminal names it, off until one is ticked. The person's own answer isn't offered for such a question; the terminal, folded under the card, still takes one.
- **The drawer sends the answers ticked**, a new kind of answer, `options`, with their indexes; main takes 1 to 8 distinct indexes, and only for a question that takes several answers and has no more than 8, so each answer and the row for one's own have a digit.
- **Main ticks at the terminal, checking the screen at every step**: only while the session waits on that call and the terminal shows that question, it reads the ticks the terminal shows and presses the digit of each answer whose tick must change; reads them again and goes on only if just the chosen ones are ticked; presses Down until the cursor reaches Next or Submit; reads again and presses Enter only if the cursor is on it and the ticks are still the chosen ones. It reads the ticks from the lowest prompt, from the bottom up: the keys hint and nothing else, Next or Submit, the row for one's own answer, then each of Claude's answers, numbered in order down to 1, its label's start matching, read with the lines it wraps onto, with its description's lines between; a tick is any mark between the brackets. On a screen it doesn't expect it stops and says so.
- **One's own answer at the terminal wins.** While the row for one's own answer is ticked, as once the person has typed one there, or holds the cursor, where digits could be typed into it, main presses nothing and says to finish the question at the terminal, so Enter never sends an answer the card didn't show. It presses nothing either when no row shows the cursor.
- **Esc on a focused tick box declines the question**, as anywhere else on the card (ADR 0042, ADR 0045).

## Consequences

- Answers the person ticked at the terminal first are kept or unticked to match the card, as the ticks are read from the screen, not assumed.
- If main stops part way, the terminal can be left with some answers ticked, but it never moves on with answers the person didn't choose.
- A question that takes several answers with more than 8 answers still shows as a list, answered at the terminal.
- If a later Claude Code shows such a question in a layout main can't read, the card lists its answers with the terminal open, rather than offering tick boxes. If it reads the layout but the keys behave differently, as when a digit no longer ticks, main stops after pressing them with "The prompt changed since you saw it", before moving on.
