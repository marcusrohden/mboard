# 46. An agent orchestrates while its subagents run

- Status: accepted (asked for by the user, 2026-12-15)
- Qualifies: ADR 0024 (the stages and the districts) and ADR 0026 (an agent waiting on background work stays where it worked)

## Context

An agent session that had handed work to a subagent and ended its own turn showed as idle, in the cards, the city and the HQ, though its subagent was still working for it. Claude Code and Herdr both call such a session idle, and a subagent it started runs on its own, so a background agent whose completion notice mboard no longer counted (ADR 0026 stops counting background work after 15 minutes of silence), or one started some other way, left the session on a coffee break while its work went on. The person reads idle as "free for something else", so it misled them.

## Decision

- **An idle session with a running subagent is orchestrating.** After the check for waiting on the person, a session Claude calls idle goes to the stage for handing work out, whatever its own latest tool, as long as any of its subagents is running. One whose subagents are all done or quiet is idle as before. A session waiting on the person stays waiting, and a working session follows its own latest tool, as before.
- **The stage is called orchestrating, not delegating.** It is the same stage, the same district (the Drone Port) and station, and the same colour; only its word changes, everywhere it shows: the cards, the hidden list, the HQ's pill and what screen readers hear. The code keeps calling it `delegate`.

## Consequences

- A subagent that stops writing for 10 minutes counts as quiet, so a session whose only subagent is stuck goes idle after that, as its subagent does.
- The HQ's pill for the stage is wider, and still fits beside the server annex.
- Each Agent call still sends a working session to orchestrating by its tool, as before.
