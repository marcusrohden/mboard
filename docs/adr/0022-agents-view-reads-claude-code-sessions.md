# 22. The Agents view reads Claude Code's own files, and can stop and open its sessions

- Status: accepted (asked for by the user, 2026-12-13; it replaces a separate dashboard they had built, Claude Fleet View)
- Qualifies: ADR 0001, for what mboard reads outside the board folder; ADR 0011, for which programs mboard starts

## Context

The user runs several Claude Code sessions at once: in the Claude app, and in terminals inside Herdr, a terminal workspace manager. Some run with a `CLAUDE_CONFIG_DIR` of their own, such as `~/.claude-work`. They had a separate local web dashboard that showed every running session and its subagents, and could stop or open one. They want that inside mboard, behind one button, and the separate project removed.

Claude Code has no public API for this. It does write files mboard can read: `<config>/sessions/<pid>.json` for each running process (session id, name, folder, `busy` or `idle`, start time, how it was started), a JSONL transcript per session under `<config>/projects/<project>/`, and `subagents/agent-<id>.meta.json` beside each subagent's transcript. These are internal to Claude Code, and an update can change them.

The Claude app also starts **spare** processes ahead of time (`"spare": true`), each attached to an old session, so a new chat opens at once. They look like running sessions the person never started. Sessions in the cloud, on the web or on a phone leave nothing on this Mac.

## Decision

- **The view:** an **Agents** toggle in the header, beside Archived (⇧⌘K), replaces the board with a card per session: name, state (Working, Idle or Ended), where it was started, model, uptime, tool calls, pid, folder, latest tool call and prompt, and its subagents (Running, Quiet 10m+, Stopped or Done). Working sessions come first, then idle, then ended, each newest started first: the order within a state never follows activity, so cards don't swap places under the pointer with every tool call. Search and filters hide, and the layout toggle is off, as in the archived view. It shows every profile the same sessions: they belong to the Mac, not to a board.
- **Where it reads:** every `~/.claude` and `~/.claude-<profile>` folder holding `sessions/` or `projects/`, plus `CLAUDE_CONFIG_DIR` when set, each once by its real path, found again on every poll. A transcript is followed by byte offset, so a poll reads only what was added, and no read takes more than the last 512 KiB: not a first read, and not the gap after the view was closed for hours. A record whose `pidDomain` names another system, such as a container sharing the folder, is skipped.
- **When it reads:** only while watched. The view asks main to watch when it opens and renews every 10 seconds; a watch lasts 30 seconds. Hiding the window or closing the view stops it, and a renderer that goes away lets it run out. While watched, main polls every second and pushes a snapshot when something visible changed, and at least every 15 seconds so the times move on. A menu-bar app that runs all day reads nothing while nobody looks.
- **What it hides:** a spare until it is busy or logs a prompt or reply after it started; a spare never outranks a real process on the same session. An ended session stays a minute, then goes, with everything kept for it.
- **Stop:** asks first, then sends SIGTERM, so Claude Code can save and exit. A session still running five seconds later is offered **Force stop** (SIGKILL), which asks again. Main looks the session up by key in its own snapshot and signals the pid it read; the renderer's pid only has to match. Before signalling, main reads the process's start time again with `ps`, never from a cache, and refuses unless it matches the one Claude recorded, so a pid macOS gave to another program is never signalled. It signals only that pid, never a process group, and never pid 1 or less.
- **Open:** clicking a session's name opens it where it lives.
  - A Claude app session opens in the app, through `claude://claude.ai/epitaxy/<id>`, built in main from the id the app recorded. The link allow-list of ADR 0016 is unchanged: this link never comes from the renderer.
  - A running terminal session gets its Herdr pane brought forward: the pane whose foreground processes include its pid, or whose shell is its parent. It is never resumed a second time, since two processes writing one transcript damage it.
  - An ended terminal session is resumed once, in a new focused Herdr tab, in its own folder, with its `CLAUDE_CONFIG_DIR` when that isn't `~/.claude`: `claude --resume <id>`. A second resume is refused for 30 seconds, while the new process registers, and whenever a live process has the session open.
  - Herdr is run with `execFile` and no shell. An app opened from Finder doesn't get the person's PATH (ADR 0011), so `herdr` is looked for in `~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin`, then with `command -v` in the person's login shell. The one command typed into the new pane's shell holds only a session id checked to be a UUID; a name that would read as an option loses its leading dashes.
- **Finding Herdr can't hang:** the login shell runs with its input closed, and is killed with SIGKILL after five seconds, since an interactive shell ignores SIGTERM. A pane Herdr can't describe is skipped, not fatal.
- **Test hooks:** `MBOARD_CLAUDE_CONFIG_DIRS` (colon-separated absolute paths) replaces the folders found, and `MBOARD_HERDR_BIN` the Herdr found, so tests never read real sessions or drive a real Herdr.
- **Shortcuts:** the toggle has ⇧⌘K. A card's name and Stop button have none: there are many cards and no selected one, as with a task card's own buttons.

## Consequences

- mboard reads files outside the board folder and the user-data folder for the first time, and only reads them. Nothing in a Claude config folder is ever written.
- The view depends on Claude Code's internal files. If a Claude Code update changes them, sessions may stop showing or show less; `src/main/agent-sessions/session-records.ts` and the activity fold in `src/domain/agentSessions.ts` are where to look first.
- mboard can now end processes the person runs. Stop always asks, names the process and folder, and refuses whatever it can't confirm. The renderer still reaches main only through validated IPC from the trusted origin.
- Opening a terminal session needs Herdr. Without it, opening says so; the view and Stop still work.
- The Claude app owns its sessions' processes, so stopping one may lead the app to start it again or show an error. The confirmation says so.
- Cloud sessions can't be shown: they leave no files here. The empty view says so.
