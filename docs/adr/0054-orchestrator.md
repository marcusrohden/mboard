# 54. An orchestrator plans agents from a request, with Claude Code

- Status: accepted (asked for by the user, 2026-12-15)
- Builds on: ADR 0051 (project homes and workspaces) and ADR 0052 (starting an agent on a project)

## Context

The person wanted a box above the agents where they could say "spawn an agent in CBP, mboard and 3D_models", and have mboard know which project folder and Claude config each one uses. They chose a real Claude orchestrator over a name-matching launcher, and a plan to check over starting at once.

mboard has no Anthropic API key: only the person's Claude Code logins, one per Claude config folder. Claude Code's print mode can answer once, headless, against a JSON schema, with tools, settings and MCP servers off and no session kept, in about four seconds.

## Decision

- **Plan agents runs Claude Code once**, under the Claude config folder the last agent started under, or the first mboard reads when none is kept: `claude --print --output-format json --json-schema …`, with `--tools ""`, `--strict-mcp-config`, `--setting-sources ""` and `--no-session-persistence`, in the system's temporary folder so no project's instructions are read, named through `CLAUDE_CONFIG_DIR` unless it is `~/.claude`, when any `CLAUDE_CONFIG_DIR` mboard was launched with is removed, on its default model, with the folder of `claude` first on `PATH` so an npm install finds its `node`. Its JSON schema lets each agent's project be only one of the board's, as written. It is told the board's projects and to plan at most 6 agents, one per project the request names, each with a first message written for an agent already in that project's root folder, and a short note. The `claude` command is found as a terminal finds it, as `herdr` is.
- **Claude's answer is data, never a path or a config**: main keeps only agents for projects on the board, named as the board names them, once each, at most 6, with first messages cleaned and cut to fit; names not on the board are listed as unknown. The plan adds where each would start from the project homes main keeps.
- **Nothing starts until the person presses Start all, and then only as the plan showed.** The plan shows each agent's project, folder, workspace, the Claude config folder it would run under and its first message; a project without a folder can be given one there. Start all starts them one at a time, saying how many are done, through the agent starter (ADR 0052), each in the folder and under the config folder the plan showed: one whose folder, workspace config or place on the board has changed since is not started, so plan again. Each is reported: started, waiting in Herdr, without a folder, changed, or failed with the reason; the chat of the first started opens.
- **The orchestrator's keys work only while focus is in its box** (⌥⌘↵ plans, ⇧⌘↵ starts all, ⌥⌘⌫ discards), so they never act on text typed elsewhere, such as a reply in the chat, where ⌥⌘↵ sends and ⇧⌘↵ starts a new line.
- **Its request, plan and outcomes outlive the box**, so switching layout or leaving the Agents view while it plans or starts loses nothing.

## Consequences

- Each plan is one Claude Code call on the account of that config folder, which may be the work account for a personal request, at its default model's price, a few cents. An `ANTHROPIC_API_KEY` mboard was launched with is passed on, so Claude Code bills that key instead, as it would in a terminal.
- With settings sources off, `env` set in a profile's `settings.json`, such as a proxy or Bedrock, isn't used, so a profile that reaches Claude only that way can't plan.
- The orchestrator can't run without Claude Code installed and logged in under that config folder; it says why.
- The plan's first messages can't be edited before starting; the person can Discard and ask again, or edit an agent's message afterwards in its chat.
- A project the board no longer has, or whose folder or workspace changed after planning, isn't started; one given a folder in the plan starts there.
