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
- **The step is found by its whole shape**, from the bottom up: the keys hint, and nothing else, below a Submit answers row and a Cancel row, so a prompt below, such as a permission, or a step quoted in Claude's text, can't pass for it; above them one row for each of the call's tags in order, at the tab bar's indent, with the lines a long answer wraps onto indented to where its answer starts; and above those the tab bar naming the same tags, then Submit. So another call's step whose tags include these, or list them in another order, doesn't count. A call with a question that has no tag can't be told apart, so it shows as the terminal.
- **The step is the question after the last.** The drawer answers it as question number _n_ of a call of _n_ questions, as Claude Code's tab bar puts Submit after the last tab, with one more kind of answer, `submit`. Main takes only `submit` or a decline at the step, and `submit` nowhere else.
- **Main checks a submit like an answer**: only while the session waits on that very call, the terminal shows its step for these questions, and the step lists the very answers the card showed, which the drawer sends with it, so a change made at the terminal in the meantime is refused rather than submitted unseen. It presses the digit of the Submit row as the screen numbers it, and a decline presses Esc.
- **A question the hook saw is kept through its step**, so a question Claude asked on its own can be submitted from the chat as well.
- **Focus moves to the step's card** when it replaces the last question's card and focus was lost with it, so Esc and the keyboard keep working. A call's first card never takes focus, so an Esc pressed elsewhere can't decline it.
- A submitted or declined step settles the card for three seconds, as an answer does (ADR 0042). Unlike the next question of a call, the step isn't disabled while the last answer settles, so Submit works at once, but Esc then closes the drawer rather than declining: an Esc meant to close the drawer shouldn't throw away every answer.

## Consequences

- The answers the card lists are read from the terminal, so they are the ones Claude Code will send, including any given at the terminal.
- The card can't go back to change an answer; the terminal's ← does that, and the drawer offers no ← key. Cancel and asking again is the way from the chat.
- An answer whose text is exactly "Not answered" shows as not answered, and an answer the terminal wrapped mid-word, such as a long path, shows with a space where it wrapped.
- Another call with exactly the same tags in the same order can't be told apart from this one's step; main's check that the session waits on this very call, and that the step lists the answers the card showed, still holds.
- A call of more than 20 questions shows its step as the terminal. Claude Code asks at most 4.
- If a later Claude Code changes how the step looks, the drawer shows the terminal again, as before this change, rather than pressing anything on a screen it doesn't recognise.
