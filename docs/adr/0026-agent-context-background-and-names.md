# 26. Agents show their context use and background work, and go by their folder's name

- Status: accepted (asked for by the user, 2026-12-13)
- Qualifies: ADR 0022, for what the Agents view reads from a transcript and what a session is called; ADR 0024, for which stage an idle session is in

## Context

The person runs long Claude Code sessions and wants to see, for every agent at a glance, how full its context window is, so they can hand off or clear one in good time. They want anything past 30% to stand out.

They also saw an agent reply "The build is running in the background. I'll be notified when it finishes" and then show as idle, on a coffee break in the city, while it was waiting for that build. Claude Code and Herdr both report such a session as idle.

Sessions were named by Claude Code's title for them, or the start of their id, which says little about which project an agent is working in.

## Decision

- **Context use comes from the transcript.** Every reply Claude Code records carries its token usage. The tokens in context at the latest reply are its input, cache writes and cache reads together.
- **The window comes from the model.** Claude Code doesn't record a session's context window, so it follows from the model each reply records:
  - 1M for current models: Opus 4.6 and later, Sonnet 4.6 and later, Haiku 5.5, Fable and Mythos, and any model mboard doesn't know yet.
  - 200k for Haiku 4.5 and the models before Opus 4.6 and Sonnet 4.6, unless the id ends in `[1m]`.
  - A session already past 200k tokens counts as 1M, whatever its model.
- **Past 30% an agent is flagged.** In the city, a gauge stands over every agent, walking or not: a small bar and the percentage. Past 30% the bar and figure take the theme's warning colour and a warning sign stands beside them. Neighbours' gauges sit in alternate rows so they don't overlap. A card shows "45% context", with the same warning. Gauges are drawn once per whole percentage and reused.
- **Background work is tracked from the transcript.** A tool call with `run_in_background` starts a background task. The `<task-notification>` Claude Code records when it finishes, queued or delivered, carries the same tool call's id, and ends it. At most 32 are kept per session.
- **An idle session with background work running isn't on a break.** It stays at the district of its latest tool, usually the Exec Forge, tapping its foot, with an hourglass beside its gauge. Its card says "1 task in background", and the agent list says "waiting on background work". Waiting on the person still comes first.
- **Sessions go by their project folder's name,** such as `mboard`. A Claude app session runs in a scratch folder, so it keeps its chat title. Sessions that would share a name get the start of their session id after it, such as `mboard #3172`. Main names them when it publishes a snapshot, so every view uses the same name.

## Consequences

- A model released after mboard's last update counts as 1M until mboard learns otherwise. A 200k model mboard doesn't know would be flagged late.
- A background task whose notice falls outside the part of the transcript mboard read, or that Claude Code never reports, keeps its session at work until the session ends. A session reopened after a restart starts reading afresh.
- Handing off or clearing a session from mboard needs Herdr to type into it. That comes with the agent chat.
