# 56. The orchestrator is removed

- Status: accepted (asked for by the user, 2026-12-15)
- Supersedes: ADR 0054 (the orchestrator), all of it

## Context

The orchestrator, the box above the agents that asked Claude to plan agents from a request and started them on Start all, had no use for the person for now. They asked for it to be taken out.

## Decision

- **The orchestrator box, its plan and Start all are gone** from the Agents view, with their keys (⌥⌘↵, ⇧⌘↵ and ⌥⌘⌫ while focus was in the box).
- **Main no longer runs `claude --print` to plan**, and the `planAgents` and `startPlannedAgents` calls are gone from the contract between main and the renderer.
- New agent (ADR 0052, ADR 0055) is how agents are started on a project.

## Consequences

- The plan, request and outcomes the box kept in memory are dropped with it; nothing was kept on disk.
- ADR 0055's note that planned agents don't get their project's first message no longer applies.
- Bringing it back would start from ADR 0054 and the code removed with this ADR, in git history.
