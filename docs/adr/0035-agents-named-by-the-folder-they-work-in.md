# 35. Agents go by the folder they work in now

- Status: accepted (asked for by the user, 2026-12-14)
- Qualifies: ADR 0026 (agents named by project folder)

## Context

An agent went by the name of the folder its session started in, which Claude Code writes once in the session's record. An agent started in the projects folder, which then asked which project to work on and moved into it, kept the name of the projects folder, as did its card's path.

## Decision

- **An agent goes by the project it works in now.** Each transcript entry carries the folder Claude worked in when it was written, which moves with every change of folder, into a subfolder to look at code or out to Claude's own config. So the name doesn't follow that folder itself, but the project holding it: the nearest folder at or above it with `.git`, a folder in a clone or a file in a worktree. Main finds it, caching the answer by folder; a folder found in no repository is asked again after 30 seconds, so a project Claude creates and then runs `git init` in is soon seen as one.
- **A project counts only where the session started or inside it.** An agent started in the projects folder takes the project it moves into. One started inside a project, such as a package of a monorepo, keeps its folder's name, as before, so agents in different packages stay apart. A repository elsewhere, such as Claude's own config, doesn't rename it. A folder in no repository keeps the project the agent had. Until there is one, the agent goes by the folder it started in, as before.
- **The card's path and the stop dialog show the same folder.**
- **The transcript is still found by the folder the session started in**, since Claude Code keeps it there whatever folder Claude moves to. Entries of a subagent's thread, marked `isSidechain`, are left out, as the chat leaves them out.
- Telling apart agents that share a name, and a Claude app session's chat title, are unchanged.

## Consequences

- An agent's name changes when Claude moves to another project, so two agents can come to share a name, or stop sharing one, mid-session; the rule for telling them apart follows.
- After `/clear` or a handoff the session is new, so its name goes back to the folder it started in until its first entry names a folder.
- A repository nested inside the folder the agent started in, such as a worktree Claude Code makes under `.claude/worktrees`, a submodule or a clone, names the agent while Claude works in it.
- The Herdr tab's own label, set when mboard starts an agent, isn't changed.
