# 61. A profile is its agents' workspace

- Status: accepted (asked for by the user, 2026-12-16)
- Supersedes: ADR 0051's agent workspaces and each project's workspace; ADR 0055's workspace dividers; ADR 0057's default workspace, workspace tags and workspace filter
- Qualifies: ADR 0052 (New agent on a project), ADR 0057 (starting on a task straight away) and ADR 0058 (Open agent)

## Context

ADR 0051 gave each profile a list of agent workspaces, each a name and a Claude config folder, and let each project belong to one. ADR 0057 added a default workspace for projects without their own. The person's profiles are already named after those workspaces: the Personal profile holds the projects that run under `~/.claude-personal`, and April9 those under `~/.claude-april9`. On the Personal board, every project but MBoard still showed under "No workspace" in New agent, because nothing linked the profile to its workspace. The person said a profile and a workspace should be the same thing.

## Decision

- **Each profile has one Claude config folder, and every agent it starts runs under it**: from New agent, from a task, and Open agent's. It is `claudeConfigDir` in the profile's `agentStart` in `profiles.json`. It is set in Settings › Agent › New agents, or stepped through with ⌥⌘C. It is kept when it is chosen and never changed by starting an agent.
- **Gone**: the list of workspaces, a project's workspace, the default workspace, New agent's Workspace and Claude config boxes and project dividers, and ⌥N and ⌥⌘W. A project home keeps only the project's folder. New agent names the profile's Claude config instead of offering a choice.
- **A profile without a Claude config that mboard reads can't start agents.** New agent says so and won't start. Start agent on a task opens New agent instead. Open agent fails with the same message. mboard never falls back to another config the profile didn't choose.
- **Settings kept by an earlier mboard migrate when `profiles.json` is read**, for a profile without `claudeConfigDir`. Its config folder is taken from, in order:
  1. its workspace named like the profile, matched without regard to case;
  2. else its default workspace;
  3. else the config folder its last agent used.
     Workspaces mboard only suggested were never saved, so a profile that never kept any goes straight to step 3. Its workspaces, default workspace and last config folder are then dropped, along with projects' workspaces. A `null` there means none was chosen, and is kept.
- **The Agents view tags and filters agents by profile.** An agent belongs to the profile whose Claude config it runs under. When several profiles share that config, the one with a project folder holding the folder the agent works in wins, deepest first; the active profile's wins when two keep the same folder; otherwise the active profile wins if it is one of them. Agents under a config no profile uses, such as `~/.claude`, have no tag. The filter is the view preference `mboard.agentsProfileFilter`. A filter on a profile that no longer exists shows every agent.

## Consequences

- The Personal and April9 profiles, which kept workspaces named like them, pick up `~/.claude-personal` and `~/.claude-april9` without a visit to Settings.
- A profile that never kept its workspaces takes the config its last agent ran under, which may have been another workspace's account. Check it in Settings › Agent after updating.
- mboard still starts an agent under `~/.claude` without naming it in `CLAUDE_CONFIG_DIR`, since Claude Code uses it when none is named (ADR 0029). If the shell that runs Herdr sets `CLAUDE_CONFIG_DIR`, such an agent runs under that config instead, and mboard says so once it has started.
- A project can no longer run under another profile's Claude config. To do that, move its tasks to that profile's board.
- A new profile starts without a Claude config, and its agents can't start until one is chosen.
- The workspace filter kept before this change is dropped, so the Agents view shows every agent until a profile is picked.
- An older mboard reads the profile's config folder as none and drops it the next time it writes the agent start settings, as ADR 0051 says of what it doesn't know.
