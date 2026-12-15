# 58. Open agent starts its agent through Herdr

- Status: accepted (asked for by the user, 2026-12-15)
- Supersedes: ADR 0011 (Open agent through a terminal script)
- Qualifies: ADR 0014 (saved prompts) and ADR 0057 (the default workspace and the system prompt)

## Context

Open agent opened a terminal, Ghostty or Terminal, in the board folder, and ran the person's agent command there with the saved prompt and its tasks. That agent only showed in the Agents view if it happened to be Claude Code, and mboard couldn't open its chat. The person wanted it to show in the list as an agent on no project.

## Decision

- **Open agent starts Claude Code through Herdr, as New agent does,** in a new Herdr workspace in the board folder, named after it. Main names the folder; the renderer can't.
- **It runs under the profile's default workspace's Claude config** (ADR 0057), else the last config used, else the first mboard reads. A default workspace whose config folder mboard no longer reads is refused.
- **The saved prompt and its tasks are the first message**, without control characters, when they fit the chat's limit of 20,000 characters. Longer ones, as on a board with Done among four columns, are handed over in a file: mboard writes them to a private file in a private folder of their own under the app folder's `open-agent-prompts/`, starts Claude with `--add-dir` on that folder alone, so it may read the file without asking and sees no other hand-over, and the first message asks it to read the file and follow it. Hand-overs a week old are removed by a later one. More than 256 KB is refused, saying to archive tasks or choose fewer columns or column tags.
- **The dialog hands over to the Agents view**, which opens the new agent's chat, or says what to do when Claude asks something first, as New agent does. The agent is tagged with its workspace like any other.
- **Settings › Agent no longer has Terminal or Agent command**, and their shortcut ⌘T is gone. Settings keeps the columns, and `profiles.json` drops the terminal and command when read. The launch folders and `.command` scripts in the system's temporary folder are gone.

## Consequences

- An agent command such as an alias that set `CLAUDE_CONFIG_DIR` is now the default workspace's job. The person sets it once in Settings.
- Other agents than Claude Code, such as Codex, can no longer be opened from Open agent.
- The system prompt (ADR 0057) is given to Open agent's agent too.
