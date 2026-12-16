# 63. Several open questions at once: the card follows the screen, and the screen counts as waiting

- Status: accepted (asked for by the user, 2026-12-16)
- Qualifies: ADR 0032 (a question's card), ADR 0040 (the question hook) and ADR 0044 (the review step), which each took a session to wait on one question call at a time, the latest

## Context

Claude can make more than one question call in the same message. Claude Code 2.1.x writes every one of them to the transcript at once, and the question hook saves every one of them within a second, before any is answered. It then shows them one after another, in the order they were made. Each call can have several questions and its own review step.

Reproduced in a real session with two calls in one message, call A (Colour, Size) and call B (Fruit):

- The drawer took the latest unanswered call, B, as the open one. The terminal showed A, so B didn't match the screen, and the drawer fell back to the raw terminal and its keys. Main would also have refused an answer to A, because it checked the answer against the latest call only.
- The question hook's inbox kept only the newest question a session saved and deleted the rest, so A's file was removed before A was answered.
- Once A was answered and B showed on the terminal, the drawer showed no card and no terminal, and the reply box was enabled, as if Claude weren't waiting: Herdr didn't report the session as blocked at that moment.

A second run, with Herdr's status and screen logged every 0.3 seconds, showed Claude Code serving the calls in the other order, B before A, and Herdr reporting blocked from 0.4 seconds after the first prompt showed, for as long as it waited. Once B was answered and A showed, Herdr said blocked again, so the gap in the first run is most likely the moment between one call and the next, when Herdr reports working.

## Decision

- **Every question call with no answer yet that Claude made since it last wrote to the person is an open question**, whether it came from the transcript or the hook. Claude Code shows one at a time, so **the card is for the open question whose question or review step the terminal shows now**, by the rules of ADR 0034 and ADR 0044. When none of them shows, the drawer shows the terminal and its keys, as before.
- **Main checks an answer against the open question the terminal shows**, not against the latest. An answer, tick, submit or decline goes through only while the call it names is still open and the terminal shows that very question or step.
- **The hook's inbox keeps every saved question of a session until the transcript holds it**, and still removes any file older than a day. It is read while Herdr says the session is blocked at a prompt that none of the transcript's open questions accounts for, and of its questions only the latest the terminal shows counts.
- **The screen counts as waiting.** A session is waiting on you while Herdr says it is blocked, or while Herdr says it is working and the terminal shows one of its open questions or review steps. The card then shows. A session Herdr says is idle or done is never taken as waiting. So the terminal is read while the session is blocked, or working with an open question. Before pressing Esc, sending a message or running a command while Herdr says it is working, main reads the terminal afresh rather than going by the last read.
- **The drawer is never empty while Claude waits on a question.** It shows a card where it can read the prompt, and otherwise the live terminal and its keys. The screen captured from the session that showed the bug is kept as a test fixture.

## Consequences

- A call made alone behaves as before: it is the only open question.
- If Claude Code ever showed parallel calls in a different order, the card would still follow the screen. Nothing assumes the order.
- The session's details still name its latest tool call, which can be a later question than the one on screen.
- While the transcript holds an open question Claude never got an answer to, the terminal is read every second while Claude works, until Claude next writes to the person.
- Where Herdr says Claude works, the screen alone now decides that a question waits, so ADR 0034's remaining risk, a question quoted whole in Claude's text above a list carrying its answers, is no longer backed by Herdr's blocked status. Main still checks the call is open and the terminal shows it before pressing anything.
- Prompts other than questions, such as permissions, still rely on Herdr's status to show the terminal.
