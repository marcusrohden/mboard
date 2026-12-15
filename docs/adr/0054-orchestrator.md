# 54. An orchestrator plans agents from a request, with Claude Code

- Status: accepted (asked for by the user, 2026-12-15)
- Builds on: ADR 0051 (project homes and workspaces) and ADR 0052 (starting an agent on a project)

## Context

The person wanted a box above the agents where they could say "spawn an agent in CBP, mboard and 3D_models", and have mboard know which project folder and Claude config each one uses. They chose a real Claude orchestrator over a name-matching launcher, and a plan to check over starting at once.

mboard has no Anthropic API key: only the person's Claude Code logins, one per Claude config folder. Claude Code's print mode can answer once, headless, against a JSON schema, with tools, settings and MCP servers off and no session kept, in about four seconds.

## Decision

- **Plan agents runs Claude Code once**: `claude --print --output-format json --json-schema …`, with `--tools ""`, `--strict-mcp-config`, `--setting-sources ""` and `--no-session-persistence`, in the system's temporary folder so no project's instructions are read, under the Claude config folder the last agent started under (named through `CLAUDE_CONFIG_DIR` unless it is `~/.claude`), on its default model. It is told the board's projects and to plan at most 6 agents, one per project the request names, each with a first message written for an agent already in that project's root folder, and a short note. The `claude` command is found as a terminal finds it, as `herdr` is.
- **Claude's answer is data, never a path or a config**: main keeps only agents for projects on the board, named as the board names them, once each, at most 6, with first messages cleaned and cut to fit; names not on the board are listed as unknown. The plan adds where each would start from the project homes main keeps.
- **Nothing starts until the person presses Start all.** The plan shows each agent's project, folder, workspace, Claude config and first message; a project without a folder can be given one there. Start all starts them one after another through the agent starter, which only ever starts an agent on a project in its kept folder, under its workspace's config (ADR 0052), and reports each: started, waiting in Herdr, without a folder, or failed with the reason, opening the chat of the first started.

## Consequences

- Each plan is one Claude Code call on the person's account under that config folder, at its default model's price, a few cents.
- The orchestrator can't run without Claude Code installed and logged in under that config folder; it says why.
- The plan's first messages can't be edited before starting; the person can Discard and ask again, or edit an agent's message afterwards in its chat.
- A project the board no longer has, or one with a folder chosen after planning, is checked again when it starts.
