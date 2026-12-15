# 44. Submit a call's answers from the chat, not the terminal

- Status: accepted (asked for by the user, 2026-12-15)
- Qualifies: ADR 0032 (a question's card), ADR 0040 (the question hook) and ADR 0042 (cancelling a question)

## Context

When Claude asks several questions in one call, Claude Code shows them one at a time, then a last step that lists each answer by its question's tag and offers **1. Submit answers** and **2. Cancel**. The chat drawer showed each question as a card, but at that last step it found no question on the screen, so it showed the terminal and its keys, and the person had to submit there.

For a question asked through the question hook it was worse: main kept the hook's question only while the terminal showed one of its questions, so at the last step the drawer lost the call altogether and couldn't have submitted it even with a card.

The screen, as Claude Code 2.1.347 shows it with both answered, captured in a Herdr tab made for the purpose:

```
  Ask  Colour ✔   Size ✔   Submit

  Colour:  Red
  Size:    Large

  ❯ 1. Submit answers
    2. Cancel

  ↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel
```

A question not answered yet shows as `Not answered`, and a long answer wraps onto indented lines. Pressing the Submit row's digit submits at once; Esc there declines the whole call, as on a question. A call of one question has no such step: picking its answer submits it.

## Decision

- **The last step shows as a card**: "Submit your answers?", each question with the answer the terminal lists for it, or "Not answered", and **Submit answers**. Its **Cancel**, or Esc, declines the call, as Esc does on a question (ADR 0042), and focus moves to the reply box. The terminal stays folded away under it.
- **The step is found by its rows**: the call's tags in order, each followed by a colon and its answer, with no blank line between them, right above a Submit answers row and a Cancel row. A call with a question that has no tag can't be told apart from another call's step, so it shows as the terminal.
- **The step is the question after the last.** The drawer answers it as question number _n_ of a call of _n_ questions, as Claude Code's tab bar puts Submit after the last tab, with one more kind of answer, `submit`. Main takes only `submit` or a decline at the step, and `submit` nowhere else.
- **Main checks a submit like an answer**: only while the session waits on that very call and the terminal shows its step for these questions. It presses the digit of the Submit row as the screen numbers it, and a decline presses Esc.
- **A question the hook saw is kept through its step**, so a question Claude asked on its own can be submitted from the chat as well.
- A submitted or declined step settles the card for three seconds, as an answer does (ADR 0042).

## Consequences

- The answers the card lists are read from the terminal, so they are the ones Claude Code will send, including any given at the terminal.
- The card can't go back to change an answer; the terminal's ← does that, and the drawer offers no ← key. Cancel and asking again is the way from the chat.
- If a later Claude Code changes how the step looks, the drawer shows the terminal again, as before this change, rather than pressing anything on a screen it doesn't recognise.
