# 51. Projects keep a folder and a workspace for their agents

- Status: accepted (asked for by the user, 2026-12-15)
- Qualifies: ADR 0029 (starting agents from mboard) and ADR 0030 (the default folder for new agents)

## Context

New agents started in the profile's default folder, such as the person's projects folder, and were first asked which project to work on. The person wanted an agent tied to a project, started in that project's folder, with the board's projects remembering their folders. Their projects also run under different Claude accounts: 3D_models and mboard under `~/.claude-personal`, BSA under `~/.claude-april9`.

## Decision

- **Agent workspaces**: each a name the person knows it by and one of the Claude config folders mboard reads. They are kept in the profile's `agentStart` in `profiles.json`, as the default folder is. Until the person keeps any, mboard suggests one for each config folder it reads, named after it (Personal for `~/.claude-personal`, Default for `~/.claude`); choosing one for a project keeps the suggestions as the person's.
- **Project homes**: for each project, by its name, its folder and its workspace, either of which may be missing. Projects match without regard to case, as the board's do. The folder is only ever chosen with the system's folder picker in main, so the renderer can't name a folder of its own, as for the default folder (ADR 0030).
- **They are kept in mboard's app folder, not in the project's note in the vault**: folders are this Mac's, and a vault synced to another machine would carry paths that aren't there.
- **Settings › Agent shows them**: the workspaces, each change kept as it is made (a name when its box loses focus, on Enter or when Settings closes, and put back with the reason when it can't be kept), and every project on the board, and every one kept before, with its folder, its workspace and Forget. Removing a workspace leaves its projects without one. A workspace whose config folder mboard no longer reads shows it as not found, and is kept while unchanged, so it doesn't block changes to the others.
- **Every change to the profile's agent start settings runs one at a time** in main, the default folder and the last config folder used included, so one never undoes another.
- **Project names are kept as the board writes them**: one line, without spaces at either end, matched without regard to case, and never one of an object's built-in keys. Suggested workspaces take their id from their name, so a config folder read later doesn't move another's id.

## Consequences

- Workspaces and project homes are per profile, like the board's projects. A second profile with the same projects keeps its own.
- A project renamed on the board keeps its home under the old name, shown in Settings until it is forgotten or the name comes back.
- An older mboard, such as a dev build run beside the release, drops the workspaces and project homes the next time it writes the agent start settings.
- Starting an agent for a project, from New agent, comes next (ADR 0052); this only keeps where it would start.
