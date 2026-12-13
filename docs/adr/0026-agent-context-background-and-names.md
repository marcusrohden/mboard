# 26. Agents show their context use and background work, and go by their folder's name

- Status: accepted (asked for by the user, 2026-12-13)
- Qualifies: ADR 0022, for what the Agents view reads from a transcript and what a session is called; ADR 0024, for which stage an idle session is in

## Context

The person runs long Claude Code sessions and wants to see, for every agent at a glance, how full its context window is, so they can hand off or clear one in good time. They want anything past 30% to stand out.

They also saw an agent reply "The build is running in the background. I'll be notified when it finishes" and then show as idle, on a coffee break in the city, while it was waiting for that build. Claude Code and Herdr both report such a session as idle.

Sessions were named by Claude Code's title for them, or the start of their id, which says little about which project an agent is working in.

## Decision

- **Context use comes from the transcript.** Every reply Claude Code records carries its token usage. The tokens in context at the latest reply are its input, cache writes and cache reads together. Replies that record no tokens, such as rate-limit notices from the `<synthetic>` model, are skipped, and a compaction boundary clears the count until the next reply.
- **The window comes from the model.** Claude Code doesn't record a session's context window, so it follows from the model each reply records:
  - 1M for current models: Opus 4.6 and later, Sonnet 4.6 and later, Haiku 5.5, Fable and Mythos, and any model mboard doesn't know yet.
  - 200k for Haiku 4.5 and the models before Opus 4.6 and Sonnet 4.6, unless the id ends in `[1m]`. A cloud provider's prefix and a dated or versioned suffix, such as `us.anthropic.…-20250929-v1:0`, are ignored.
  - A session already past 200k tokens counts as 1M, whatever its model.
- **Past 30% an agent is flagged.** In the city, a gauge stands over every agent, walking or not: a small bar and the percentage. Once the percentage shown is past 30, the bar and figure take the theme's warning colour and a warning sign stands beside them. A card shows "45% context", with the same warning. Gauges are drawn once per whole percentage and reused.
- **Gauges never cover each other.** Neighbouring places take alternate rows, and the line behind in a crowd takes rows of its own. A name tag sits over its gauge where a district holds two sessions at most; in a crowd, tags would cover one another, so one shows only while its agent is pointed at or selected.
- **Background work is tracked from the transcript.** A task starts when a tool result reports it, however the tool was asked to run: a command's `backgroundTaskId`, or an agent launched as `async_launched`. It ends with the `<task-notification>` that names its tool call or task, queued or delivered as the person's turn (never a tool result that merely shows one), or with a TaskStop or KillShell naming it. A task stopped from Claude Code's own interface leaves no trace, so a task stops counting once neither its start nor its output file has changed for 15 minutes. When mboard reads a transcript afresh, as after the view was closed through a long stretch of work, it forgets the tasks it held and picks up any started in what it reads. At most 32 are kept per session.
- **An idle session with background work running isn't on a break.** It stays at the district of its latest tool, usually the Exec Forge, tapping its foot, with an hourglass beside its gauge. Its card says "1 task in background", and the agent list says "waiting on background work". Waiting on the person still comes first.
- **Sessions go by their project folder's name,** such as `mboard`. A Claude app session runs in a scratch folder, so it keeps its chat title. Sessions that would share a name get the start of their session id after it, such as `mboard #3172`. Main names them when it publishes a snapshot, so every view uses the same name.

## Consequences

- A model released after mboard's last update counts as 1M until mboard learns otherwise. A 200k model mboard doesn't know would be flagged late.
- A deliberately long-lived background process, such as a dev server that keeps logging, keeps its session "waiting on background work" while it runs. One that falls silent stops counting after 15 minutes, even if it is still running.
- Handing off or clearing a session from mboard needs Herdr to type into it. That comes with the agent chat.
