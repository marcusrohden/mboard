# 35. Agents go by the folder they work in now

- Status: accepted (asked for by the user, 2026-12-14)
- Qualifies: ADR 0026 (agents named by project folder)

## Context

An agent went by the name of the folder its session started in, which Claude Code writes once in the session's record. An agent started in the projects folder, which then asked which project to work on and moved into it, kept the name of the projects folder, as did its card's path.

## Decision

- **An agent goes by the folder it works in now.** Each transcript entry carries the folder Claude worked in when it was written. The latest absolute one is kept with the session's activity, and the agent's name and its card's path come from it. Until an entry names one, the record's folder stands, as before.
- **The transcript is still found by the folder the session started in**, since Claude Code keeps it there whatever folder Claude moves to.
- Telling apart agents that share a name, and a Claude app session's chat title, are unchanged.

## Consequences

- An agent's name changes when Claude changes folder, so two agents can come to share a name, or stop sharing one, mid-session; the rule for telling them apart follows.
- The Herdr tab's own label, set when mboard starts an agent, isn't changed.
