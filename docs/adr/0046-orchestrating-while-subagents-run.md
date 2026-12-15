# 46. An agent orchestrates while its subagents run

- Status: accepted (asked for by the user, 2026-12-15)
- Qualifies: ADR 0024 (the stages and the districts) and ADR 0026 (an agent waiting on background work stays where it worked)

## Context

An agent session that had handed work to a subagent and ended its own turn showed as idle, in the cards, the city and the HQ, though its subagent was still working for it. Claude Code and Herdr both call such a session idle, and a subagent it started runs on its own, so a background agent whose completion notice mboard no longer counted (ADR 0026 stops counting background work after 15 minutes of silence), or one started some other way, left the session on a coffee break while its work went on. The person reads idle as "free for something else", so it misled them.

A subagent counts as running until its meta says it finished or its transcript stands still for 10 minutes. Claude Code doesn't mark a subagent finished when the person interrupts it: in the local Claude folders over 30 days, 16 of 30 foreground subagents and 7 of 197 background ones had no finished flag, each stopping mid-run or on the interrupt note.

## Decision

- **An idle session with a subagent still working for it is orchestrating.** After the check for waiting on the person, a session Claude calls idle goes to the stage for handing work out, whatever its own latest tool, while any of its subagents runs in the background. A subagent run in the foreground counts only when Claude Code gives the session no idle status of its own: the session's turn waits on such a subagent, so a session Claude Code calls idle has stopped waiting on it. One whose subagents are all done or quiet falls back to the rules before. A session waiting on the person stays waiting, and a working session follows its own latest tool, as before. The hourglass and the count of background tasks show at the stage as anywhere else.
- **A subagent the person interrupted is done.** When the latest entry of a subagent's transcript from the person's side is Claude Code's "[Request interrupted…]" note, it counts as done, and as running again if Claude carries on in it.
- **The stage is called orchestrating, not delegating.** It is the same stage, the same district (the Drone Port) and station, and the same colour; only its word changes, everywhere it shows: the cards, the hidden list, the street's sign, the HQ's pill and what screen readers hear. The code keeps calling it `delegate`.

## Consequences

- A background subagent that stops writing for 10 minutes without finishing counts as quiet, and its session then follows ADR 0026: it stays where it worked, usually still the Drone Port after an Agent call, until its background task has been silent for 15 minutes.
- A subagent sent to the background part-way through counts as one in the foreground if Claude Code doesn't rewrite its meta when it moves.
- The card of an orchestrating session Claude calls idle still shows its dot as a ring, as Claude's own state is idle; its stage says what it is doing.
- The HQ's pill for the stage is wider, and still fits inside the server annex; the street's sign still fits its shop.
- Each Agent call still sends a working session to orchestrating by its tool, as before.
