# 29. Starting new agents in Herdr from the Agents view

- Status: accepted (asked for by the user, 2026-12-13)
- Qualifies: ADR 0027, for what mboard types into Herdr; ADR 0011, for which programs mboard runs

## Context

The person wanted to start a Claude Code agent from mboard, not only chat with running ones. They run Claude under more than one config folder, such as `~/.claude-personal` and `~/.claude-april9`. A live check showed that Herdr only knows a new agent's session once it has had its first prompt, and that Claude asks whether to trust a folder it hasn't seen before it starts.

## Decision

- **New agent, in the Agents view's toolbar,** asks for three things:
  - **a folder,** picked with the system's folder picker. Main remembers the folders picked, and starts agents only in those, so the renderer can't name a folder of its own;
  - **a Claude config folder,** one of those mboard reads;
  - **the first message,** under the chat's rules: not empty, at most 20,000 characters, and no control characters.
- **Main opens a Herdr tab in the folder without taking focus.** It's labelled with the folder's name and runs under `CLAUDE_CONFIG_DIR`, unless the config folder is `~/.claude`. Main then starts Claude in it with `herdr agent start <name> --kind claude`, where the name is made from the folder's name and a random suffix. It sends the first message, waits for Herdr to name the session and for the Agents view to see it, and opens the chat on it.
  - **If Claude doesn't start,** mboard closes the tab it opened.
  - **If Claude asks something first** (Herdr's `agent_not_ready`), mboard brings that tab to the front in Herdr and tells the person to answer there. It waits up to five minutes for Claude to be ready, sends the first message, and says how that went through the chat's notice event, wherever the person is.
  - **If Herdr doesn't name the session in time,** the message has still gone. The person is told to open the chat from the Agents view once the agent shows there.

## Consequences

- mboard can now start programs in Herdr, only on the person's request, in a folder they picked.
- Herdr commands can take their own timeout, since starting and waiting take longer than the usual five seconds.
