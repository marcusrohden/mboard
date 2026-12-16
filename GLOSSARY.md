# Glossary

Terms used across mboard's code, specs and tickets. Use these words; avoid the listed alternatives.

## Board and folder

- **Board**: the Kanban board mboard shows: the active profile's. One board folder holds one board.
- **Board folder**: the folder inside an Obsidian vault that holds the board: `tasks/`, `archive/` (each with its project folders), `projects/` (the project notes), `README.md` and, on older boards, `projects.md`. mboard's only data store. Each belongs to one profile.
- **Profile**: a name with its own board folder, age colours, agent settings, saved prompts and the **Claude config** its agents run under (ADR 0019, ADR 0061). It is also what groups agents: each running agent is tagged with the profile whose Claude config it runs under. Open at login, notifications and app updates are shared by every profile. _Avoid_: agent workspace (merged into the profile by ADR 0061; a Herdr workspace is Herdr's tab group), account, board (a profile has a board).
- **Active profile**: the profile whose board is open. Reminders, the menu-bar count and the agent follow it.
- **Switch profile**: making another profile the active one, which opens its board, from the header's profile name, ⌃⌘1–9, or the setup screens. Off while a task or the Open agent dialog is open. _Avoid_: change board folder (that changes the active profile's folder).
- **Vault**: an Obsidian vault, recognised by a `.obsidian/` config folder at its root.
- **Outside edit**: any change to a file in the board folder that mboard didn't make itself, for example an edit in Obsidian, an Obsidian Kanban drag or an agent writing a file. Shown as it is; never recorded in the history log.

## Task

- **Task**: the unit of work on the board, stored as one markdown file. _Avoid_: card, item, ticket (a ticket is an issue on the wayfinder map).
- **Column**: one of the board's five fixed stages: To do, In progress, Internal, With client, Done. A task's column is its **status**, and it can move between any two columns. The column also says who has the next step: me in To do and In progress, someone else in Internal and With client.
- **Internal**: the column for a task waiting on someone else in my organisation. _Avoid_: blocked, on hold.
- **With client**: the column for a task waiting on the client. _Avoid_: Client on its own (the removed responsibility value), blocked.
- **Complete**: a task is complete when it is in Done. _Avoid_: closed, finished.
- **Order**: a task's manual position within its column.
- **Responsibility**: _removed_ (ADR 0006). It was a separate Me, Client or Internal property for who had the next step; the Internal and With client columns replace it. Older files may still carry a `responsibility` key: on a To do or In progress task, Client or Internal reads as With client or Internal, and the key is dropped on the next write. _Avoid_: owner, assignee.
- **Project**: an optional name grouping tasks. A task's `project` links to the project's note, or is just the name as text. The list of projects is derived from the task files.
- **Project folder**: the folder inside `tasks/` or `archive/`, named after a project, that holds that project's task files (ADR 0009). Tasks without a project sit directly in `tasks/` or `archive/`. The `project` property decides a task's project; the folder only follows it. _Avoid_: subfolder, project directory.
- **Project note**: the markdown file in the board folder's `projects/` folder that a project's tasks link to, named after the project the way its project folder is (ADR 0013). It holds the project colour; the rest of it is the person's. _Avoid_: project file, project page.
- **Project colour**: one of a fixed palette (red, orange, amber, green, teal, blue, indigo, purple, pink, brown) that a project's name is shown in on the board. Kept in the project note, or on older boards in the projects file, matched to projects ignoring case. _Avoid_: label colour, tag.
- **Projects file**: `projects.md` at the root of the board folder, where project colours were kept before project notes (ADR 0007). Read only for a project whose note has no colour, and emptied as colours change (ADR 0013).
- **Rename project**: changing a project's name on every task that has it, live and archived, and on its project note (ADR 0013). Each task gains a history entry, but its date updated stays as it was.
- **Merge**: a rename to a name another project already has, ignoring case. The tasks join that project, which keeps its name, note and colour. _Avoid_: combine, join.
- **Due date**: an optional calendar date (no time of day) by which the task should be done.
- **Reminder**: one notification at 09:00 local time on a task's due date, caught up at launch if missed.

## Time and change

- **Date created**: the local date and time the task was created.
- **Date updated**: the local date and time of the task's last **update**.
- **Update**: an in-app change that bumps date updated and adds one history entry: creating, editing a field, moving to another column (with its move comment, if any), adding a comment, archiving, restoring or reverting. Reordering within a column is not an update. A project rename, and a change to an archived task's project, add a history entry without being an update, so the task's age doesn't change (ADR 0013). A comment date change isn't an update either: it adds a history entry and sets date updated to the comment's new date only when that was the latest comment (ADR 0015). Nor is a comment edit, which adds a history entry and leaves date updated as it was (ADR 0018).
- **History log**: the task's list of updates, one line each, oldest first. Append-only, except that a revert removes the entries after the one it reverts to.
- **Ledger**: the data kept with each history entry, as a hidden comment on its line, recording exactly what that update changed and when, to the second. It is what makes an update revertible. Entries without it are **legacy entries**.
- **Revert**: returning a task to its state right after an earlier history entry, by undoing the later updates from their ledger. Fields those updates didn't touch keep their current value, and the later entries are replaced by one revert entry. _Avoid_: undo, rollback.
- **Comment**: a dated note added to a task. It is never removed, except that a revert removes the comments added after the entry it reverts to. Its date can change (a **comment date change**) and its text can change (a **comment edit**).
- **Latest comment**: the comment with the newest date and time. Of two from the same minute, the one later in the file; undated comments come last. Comments are listed newest first, so it is the one at the top.
- **Comment date change**: giving a comment on a live task another date and time, between the task's creation and now (ADR 0015). It adds a history entry, `Comment date changed from <old> to <new>`. When the comment was the latest comment, date updated becomes its new date and time, so the task's age follows it; any other comment leaves date updated as it was. _Avoid_: edit comment (that's a comment edit, which changes the text), backdate.
- **Comment edit**: changing the text of a comment on a live task (ADR 0018). It adds a history entry, `Comment from <date> edited`, and leaves date updated as it was. The comment keeps its date and is marked **edited**: its heading in the file ends in `(edited)`, and the app shows (edited) beside its date. An undated comment has no heading, so it is never marked. _Avoid_: revise, amend.
- **Move comment**: the optional comment asked for when a task moves to another column, other than from To do to In progress (ADR 0010). It is added by the move's own update, so the move and its comment are one history entry. _Avoid_: move note, reason.
- **Staleness**: how many working days (Monday to Friday, by local date) have passed since the task's date updated, and the **age tier** that follows from it: On track (green), Needs a nudge (amber), Stalling (orange) and Stale (red). Complete and archived tasks are grey and keep their count.
- **Age thresholds**: the working days from which Needs a nudge, Stalling and Stale start, set in Settings under **Age colours**, for each profile. The defaults are 2, 4 and 6, so On track is 0–1, Needs a nudge 2–3, Stalling 4–5 and Stale 6 or more. _Avoid_: legend (the Settings section that shows them), limits.
- **Age chip**: the `Nd` working-day count on every task, coloured by its age tier.

## Archive

- **Archive**: moving a complete task off the board into `archive/`. Only tasks in Done can be archived.
- **Archived task**: a task whose file is in `archive/`. Read-only in the app apart from its project, restore and delete.
- **Restore**: moving an archived task back to the top of Done.
- **Delete**: moving a task's file to the macOS Trash.

## App

- **Shortcut**: a Command key chord, sometimes with Shift, Option or, for profiles, Control, that does what a button or control does. Every control shows its shortcut, faded, at its bottom right. _Avoid_: hotkey, accelerator (that's a native menu item's key).
- **Markdown field**: a text area that shows its markdown rendered until it is clicked, then its source (ADR 0016): the description, the comment boxes and the agent prompt. The text is saved exactly as typed. _Avoid_: rich text editor (nothing is converted), preview.
- **Single column view**: the board showing one column at a time, full width under a tab for each column, for a small window. The header's button just before Settings (⌘\\) turns it on and off; ⇧⌘[ and ⇧⌘] show the previous and next column. mboard remembers it, and the column it shows, for every profile (ADR 0020). The usual board, with all five columns side by side, is the **all columns view**. _Avoid_: list view, compact mode, focus mode.
- **View preferences**: how the person last left mboard's views (the board layout, the Agents view's layout and tasks column, the walking speed and the chat drawer's width), kept in `view-preferences.json` in mboard's app folder and shared by every profile (ADR 0050). _Avoid_: local storage (where they were kept before), UI state.
- **Settings**: the dialog that holds mboard's own settings: the active profile's board folder, age colours and agent, open at login, notifications, the profiles and app updates, in five tabs: General, Board, Agent, Updates and Profiles. Opened with the header's gear, **Settings…** in the app and tray menus, or Cmd+,.
- **Agent**: the person's own AI coding agent, such as Claude Code or Codex, started by a shell command they set in Settings. mboard doesn't include one. _Avoid_: assistant, bot.
- **Open agent**: starting Claude Code through Herdr in the board folder, on no project, under the profile's **Claude config**, with the **agent prompt** as its first message; it shows in the Agents view like any agent (ADR 0058). The header's Open agent opens the **Open agent dialog**, whose Open agent does it.
- **Open agent dialog**: the dialog where a **saved prompt** is chosen, written and edited, its **prompt versions** compared and restored, and the agent opened (ADR 0014).
- **Saved prompt**: a named prompt the person keeps for the agent, with every **prompt version** of it, in the profile's `agent-prompts.json`. The dialog opens on the **selected prompt**, the one last shown. _Avoid_: template, preset.
- **Prompt version**: one save of a saved prompt's name and text, numbered from 1. Every save that changes something adds one, and none is ever changed or removed. The latest is the prompt as it is now.
- **Restore version**: putting an earlier prompt version back in the editor, to save as a new version. _Avoid_: revert (that's a task's, and removes later entries), rollback, undo.
- **Prompt tag**: a word in a saved prompt that names a column, a project, an age (Stale or Not stale) or a due date (Overdue, Due today, Due this week or No due date), such as Done or Acme (ADR 0021). It is dragged or clicked in from the Open agent dialog. It is kept in the text as a token, such as `{{column:Done}}`, and shown as a chip. The agent reads it as its word, with a list of what each tag means. A column tag also adds that column's tasks to the agent prompt. _Avoid_: placeholder, variable, token (that's how a tag is written), label, tag on its own (a project colour isn't a tag).
- **Agent prompt**: what the agent starts with: the latest version of the chosen saved prompt, its prompt tags as words, and what they mean. Then every live task in the **agent's columns** and in the columns its tags name, grouped by project, each with its column, its age and its dates. _Avoid_: context file.
- **Agent's columns**: the columns, chosen in Settings, whose tasks go into the agent prompt. Done unless changed. A prompt's column tags add their columns for that prompt.
- **Agents view**: the view that replaces the board with every **agent session** on this Mac, as the **agents city** or as cards, turned on and off by the header's **Agents** (⇧⌘K). It is the same on every profile (ADR 0022). _Avoid_: fleet view, dashboard, sessions view.
- **Agents city**: the Agents view drawn as a pixel-art scene, where each agent session walks to where its **stage** is done: the neon street (ADR 0024) or the **HQ** (ADR 0028). _Avoid_: game, animation, map.
- **New agent**: starting Claude Code in a Herdr workspace of its own, from the Agents view or from a task, with its first message (ADR 0029, ADR 0030). Its Project list holds every profile's projects under a heading for each profile, and an agent on a project runs under the **Claude config** of that project's profile; one on no project runs under the active profile's (ADR 0061, ADR 0062). Start agent on a task skips it when the task's project's folder is known and the profile has a Claude config mboard reads (ADR 0057). _Avoid_: spawn, launch (that's the task agent launcher's).
- **Claude config**: the Claude config folder, such as `~/.claude-personal`, that every agent of a profile runs under, set in Settings › Agent (ADR 0061). An agent running under it belongs to that profile. _Avoid_: agent workspace, default workspace (both gone with ADR 0061).
- **Project home**: where a project's agents start: the project's folder, kept per profile by the project's name in `profiles.json` (ADR 0051, ADR 0061). _Avoid_: project note (the Obsidian note with its colour), repo.
- **System prompt**: the text, set once in Settings › Agent for every profile, that every agent mboard starts gets added to Claude's system prompt; an agent's details hint at the one it started with (ADR 0057). It replaced the project first messages. _Avoid_: saved prompt (Open agent's), first message (what the agent is sent first).
- **Orchestrator**: _removed_ (ADR 0056). It was the box above the agents that turned a request into a plan of agents, which Claude wrote and the person started with Start all (ADR 0054). Not the stage orchestrating (an agent whose subagents run).
- **Default agent folder**: the folder, set for each profile in Settings, that new agents start in, such as the person's projects folder. Their first message is empty until the person writes it (ADR 0030, ADR 0057). _Avoid_: workspace, root.
- **Start agent**: the button on a task still being worked on that opens New agent for it; once the agent has its message, the task moves to In progress (ADR 0030).
- **Waiting on you**: an agent Claude Code says is waiting, or whose question to the person is still open. The Agents button shows a dot while one is (ADR 0030). _Avoid_: blocked, pending.
- **Clear context**: running `/clear` in an agent from its card, so it starts its context afresh (ADR 0030). While the agent waits on the person, Esc declines what it asked first (ADR 0064). _Avoid_: reset, restart.
- **Docker overlay**: the small box in the agents scene's top right corner with an icon per running Docker container (ADR 0031, replacing the Docker pool of ADR 0030). _Avoid_: container view, Docker pool.
- **HQ**: the agents city as a top-down room, with a **station** for each stage (ADR 0028). _Avoid_: office view, map.
- **Station**: the desk, corner or annex in the HQ for one stage, named on a pill such as RESEARCHING, or COFFEE BREAK - IDLE for the idle one. _Avoid_: workstation, district (that's the street's).
- **Context use**: how full an agent's context window is, from the tokens at its latest reply and the window its model has. Past 30% it is flagged with a warning sign (ADR 0026). _Avoid_: memory, token count.
- **Background work**: tasks an agent started with `run_in_background` that haven't reported back. An idle agent with background work isn't on a break: it stays where it worked (ADR 0026), unless a subagent it started still runs, when it orchestrates (ADR 0046). _Avoid_: job, process.
- **Chat drawer**: the panel beside the Agents view that shows one agent session's conversation and, for one in Herdr, replies to it (ADR 0027). Its left edge resizes it (ADR 0036). _Avoid_: chat window, console, terminal.
- **Open question**: a question call Claude has made that has no answer yet, since Claude last wrote to the person. Several can be open at once when Claude makes more than one in the same message. Claude Code shows them one after another, and the chat drawer's card is for whichever one the terminal shows now. _Avoid_: pending question, latest question.
- **Question hook**: the `PreToolUse` hook mboard adds to Claude Code's settings, only when the person asks, that saves each question Claude asks to mboard's folder as it is asked, so the chat drawer can show it as a card before Claude Code writes it to the transcript (ADR 0040). _Avoid_: plugin, listener.
- **Tick boxes**: how the chat drawer's card shows a question Claude asks that takes several answers: one box per answer, sent with Next or Submit, which mboard answers at the terminal by each answer's digit (ADR 0049). _Avoid_: checkboxes (in prose), multi-pick.
- **Review step**: the step Claude Code shows after the last of several questions in one call, listing each answer by its question's tag above Submit answers and Cancel. The chat drawer shows it as a card to submit (ADR 0044). _Avoid_: confirmation, summary.
- **Handoff**: Claude writing a note on its work, the session being cleared, and the note sent to the fresh session so it carries on, run by main for the session's Herdr pane (ADR 0027). _Avoid_: summary, compaction (that's Claude Code's own `/compact`).
- **Stage**: what an agent session or subagent is doing, as the city shows it: researching, executing, orchestrating, planning, waiting on you or idle. It comes from Claude's status, the latest tool and, for an idle session, whether a subagent it started still runs (ADR 0046). _Avoid_: status (that's Claude Code's own busy or idle flag), state (Working or Idle).
- **Stage group**: the sessions in one stage in the Cards view, under the stage's tag and count; waiting on you first, idle last, an idle session on one line (ADR 0047). _Avoid_: column (that's the board's), lane, section.
- **Profile filter**: the Agents view's **Show the agents of** choice, Show all or one profile's agents, remembered across launches; it replaced hiding agents one by one (ADR 0057, ADR 0061). _Avoid_: hidden agent (gone with ADR 0053), archived, muted.
- **District**: the shop on the city's street for one stage, signed with its name and its status, such as Data Archive (researching). A theme names it. _Avoid_: building, zone, room.
- **Agent session**: one Claude Code session running on this Mac, in the Claude app or a terminal, read from the files Claude Code writes in its config folders. It goes by the name of the project (repository) it works in now, or its chat title in the Claude app (ADR 0026, ADR 0035). Working or Idle; once it ends, it leaves the view. Clicking it opens its chat (ADR 0037); **Stop** ends it. _Avoid_: agent (that's the person's agent), process (a session runs as one, and can be resumed as another), chat, thread.
- **Subagent**: an agent an agent session started for part of its work, shown on the session's card as Running, Quiet 10m+ or Done. It runs inside its session, so it can't be stopped on its own. _Avoid_: child agent, task (that's a board task).
- **Spare**: a Claude Code process the Claude app starts ahead of time, attached to an old session, so a new chat opens at once. The Agents view hides it until it is used. _Avoid_: idle session, ghost.
- **Release**: a published version of mboard: a `vX.Y.Z` tag and its GitHub release, with the macOS zip attached. Every feature or fix merged into `main` makes one (ADR 0008).
- **New version**: a release newer than the running copy of mboard.
- **App update**: replacing the running copy of mboard with a new version, from inside the app. _Avoid_: update (that's a task update), upgrade.
