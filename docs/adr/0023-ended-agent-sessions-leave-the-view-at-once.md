# 23. Ended agent sessions leave the Agents view at once

- Status: accepted (asked for by the user, 2026-12-13)
- Supersedes: ADR 0022, for how long an ended session stays in view and for resuming an ended terminal session

## Context

ADR 0022 kept an ended session in the Agents view for a minute, greyed out and marked Ended, and let its name resume a terminal session in a new Herdr tab. The minute started at the first poll that saw the session dead, and mboard polls only while the view shows. So every session that ended while the view was closed or the window was hidden came back as Ended for a full minute when the view next opened. In use, the view kept showing sessions that were over, and the person asked for it to show only what runs.

## Decision

- **Only running sessions show.** A record whose process is gone is never built: its transcript and subagents aren't read. A session in view leaves on the first poll after its process ends or its record goes, and everything kept for it is let go then. The Ended state, the greyed card and the time a session was seen to end are gone.
- **Resuming goes.** With no Ended card there is nothing to click, so the opener no longer resumes a session in a new Herdr tab, and its cool-down, its check for another live process and its config-folder handling go with it. A terminal session's name still brings its Herdr pane forward while it runs; `claude --resume <id>` in a terminal resumes an ended one.
- **Subagents:** Stopped, which marked the subagents of an ended session, goes with it. A finished subagent of a running session still stays five minutes, and an unfinished one goes after an hour without writes, as before.
- **Stop or open on a session that has just ended** finds no session in main's picture and says "That session has already ended."

## Consequences

- The view no longer shows that a session crashed or was stopped: its card just goes. The person sees it in the terminal or the Claude app it ran in.
- Less is read: a stale record left by a crash costs one liveness check per poll, not a transcript read.
- Resuming from mboard could come back later behind a "Recently ended" toggle, without changing how running sessions show.
