# 29. Starting new agents in Herdr from the Agents view

- Status: accepted (asked for by the user, 2026-12-13)
- Qualifies: ADR 0027, for what mboard types into Herdr; ADR 0011, for which programs mboard runs

## Context

The person wanted to start a Claude Code agent from mboard, not only chat with running ones. They run Claude under more than one config folder, such as `~/.claude-personal` and `~/.claude-april9`. A live check showed that Herdr only knows a new agent's session once it has had its first prompt, and that Claude asks whether to trust a folder it hasn't seen before it starts.

## Decision

- **New agent, in the Agents view's toolbar,** asks for three things:
  - **a folder,** picked with the system's folder picker. Main remembers the last 16 folders picked, in memory until mboard quits, and starts agents only in exactly those paths, so the renderer can't name a folder of its own;
  - **a Claude config folder,** one of those mboard reads;
  - **the first message,** under the chat's rules: not empty, at most 20,000 characters, and no control characters.
- **Main opens a Herdr tab in the folder without taking focus.** It's labelled with the folder's name, without leading dashes or control characters, so it can't read as an option. It runs under `CLAUDE_CONFIG_DIR`, unless the config folder is `~/.claude` by its real path. Main then starts Claude in it with `herdr agent start <name> --kind claude`, where the name is made from the folder's name and a random suffix. It sends the first message, waits for Herdr to name the session and for the Agents view to see it, and opens the chat on it.
  - **If Claude doesn't start,** mboard closes the tab it opened.
  - **Once Claude runs, nothing invites a second start.** If Herdr doesn't take the first message, mboard brings the tab up and tells the person to type it there. If Herdr times out sending it, mboard counts it as sent.
  - **If Claude starts under another config folder,** for instance because the person's shell profile sets `CLAUDE_CONFIG_DIR`, mboard looks the session up in every config folder, opens the chat on it, and says which folder it ran under.
  - **If Claude asks something first** (Herdr's `agent_not_ready`), mboard brings that tab to the front in Herdr and tells the person to answer there. It waits up to five minutes for Claude to be ready, sends the first message, and says how that went through the chat's notice event, wherever the person is: sent, not ready in time, or lost track of. A wait under way when mboard quits ends without a word, and the message isn't sent.
  - **If Herdr doesn't name the session in time,** the message has still gone. The person is told to open the chat from the Agents view once the agent shows there.

- **Starting can't be cancelled.** While it runs, the dialog's Cancel and Esc are off and its fields can't be changed, since what has begun in Herdr goes on.
- **⇧⌘N opens New agent,** and ⌘O chooses its folder.

## Consequences

- mboard can now start programs in Herdr, only on the person's request, in a folder they picked.
- Herdr commands can take their own timeout, since starting and waiting take longer than the usual five seconds.
