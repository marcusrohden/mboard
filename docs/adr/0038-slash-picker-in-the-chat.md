# 38. Typing / in the chat opens the session's skills and commands

- Status: accepted (asked for by the user, 2026-12-14)
- Qualifies: ADR 0027 (the chat drawer's reply box)

## Context

In a terminal, typing `/` in Claude Code lists the skills and commands the session can run. The chat drawer's reply box sent `/name` as typed, which Claude Code runs as it does `/compact` and `/clear`, but gave no list, so the person couldn't see what was there or recall a name.

## Decision

- **Main lists what a session can run, from the files Claude Code reads.** In order, the first of a name winning:
  - the `.claude/skills` and `.claude/commands` of the project the session works in (ADR 0035), then of the folder it started in;
  - the session's Claude config folder's `skills` and `commands`;
  - each plugin its `settings.json` turns on (`enabledPlugins`), at the install path `plugins/installed_plugins.json` records for the person, or for a project the session works in, named `plugin:name`.
- A skill is a folder with a `SKILL.md`, named by its frontmatter's `name` or its folder; a command is a markdown file, a file in a subfolder named `folder:file`, up to three deep. Each carries its frontmatter's `description`, else its first line, and its `argument-hint`. One that says `user-invocable: false`, or a name Claude Code wouldn't take, is left out. At most 500 are listed, and each list is cached for 30 seconds, for up to 16 sessions.
- **A project can't make mboard read without end.** A project folder may be a repository someone else wrote, so main reads only regular files, never a device or pipe a link points at, and only their first 16 KB, one file at a time; at most 200 entries a folder and 1,000 files a list; and follows links to skill folders but never a linked command subfolder. Plugin install paths must be absolute.
- Claude Code's own commands, such as `/model`, aren't listed: many open a menu in the terminal that the chat can't drive. Compact and Clear keep their buttons.
- **The reply box opens the list on a slash.** While the message is `/` and the start of a name, a list above the box shows the matches, those whose name starts with what was typed first, then those containing it, up to 50. ↑ and ↓ move through them, Enter or Tab, or a click, puts `/name ` in the box for its arguments, Enter on a name typed in full sends it, as Claude Code runs it, and Esc closes the list until the message changes, without closing the drawer. The list is read from main the first time it opens in a drawer; if that fails, it says so and asks again the next time it opens. Right after a clear or a handoff, the fresh session's list comes from the record the drawer follows.
- The message is sent as typed, as any other.

## Consequences

- Plugins a project's own `.claude/settings.json` turns on or off, and paths a plugin's `plugin.json` declares, aren't followed: the list takes the config folder's `enabledPlugins` and each plugin's `skills` and `commands` folders.
- Skills Claude Code finds in ways this doesn't follow, such as a project's nested `.claude` folders or a managed policy folder, aren't listed, though typing their name still runs them.
- A `/name` sent while Claude works is queued by Claude Code like any message.
