# <picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/wordmark-dark.svg"><img src="assets/brand/wordmark-light.svg" alt="mboard" width="260"></picture>

A personal Kanban board for macOS, kept as markdown files in your Obsidian vault.

Every task is one markdown file in a board folder, so you can read and edit tasks in Obsidian, in any editor, or with a script or an AI agent. mboard picks up those outside edits as they happen. There is no other data store.

- Five columns: To do, In progress, Internal, With client and Done.
- For a small window, the button beside Settings (⌘\\) shows one column at a time, with a tab for each column and ⇧⌘[ and ⇧⌘] to step between them. mboard remembers the view.
- Lives in the menu bar, with a reminder at 09:00 on each task's due date.
- Every task shows how many working days have passed since its last update, coloured by age. You choose the thresholds in Settings.
- Projects can have a colour, and a task can be reverted to an earlier point in its history.
- Descriptions, comments and agent prompts show their markdown formatted, and open the source when clicked. Links open in the browser or Obsidian.
- Comments show newest first. A comment's date can be changed when it was written after the fact, and when it is the latest comment the task's age follows it. A comment's text can be edited too, and then shows (edited) beside its date.
- Moving a task to another column asks for an optional comment, except when work starts (To do to In progress). Every card has a comment button and a tick to complete it, top right, and a bin to delete it, bottom right.
- **Open agent** starts Claude Code in a new Herdr workspace in the board folder, under your profile's Claude config, and opens its chat in the Agents view. First it shows your saved prompts: pick one, or write and edit them there. Every save keeps a version, with a diff of what changed, so an earlier one can be restored. The agent starts with the prompt and the tasks in the columns you choose, Done by default, for example to write up a timesheet.
- Profiles, such as Work and Personal, each with its own board folder, age colours, agent settings, saved prompts and the Claude config folder its agents run under, such as `~/.claude-personal`, set in Settings › Agent. Switch with the profile's name at the top of the board, or ⌃⌘1–9. Your existing board becomes the first profile.
- **Agents** (⇧⌘K) shows the Claude Code sessions running on this Mac, from the Claude app and from terminals, with their subagents. It opens as a pixel-art neon city, where each agent walks to the district for what it is doing (researching, executing, orchestrating its subagents, planning, waiting on you or on a coffee break), each with a gauge of how full its context window is (flagged past 30%), and a click on one opens its chat with its card above; **HQ** shows them instead in a top-down pixel-art office, at a station for each kind of work; **Next agent** (⌘`) steps through every agent's chat in turn; **New agent** starts Claude in a new Herdr tab for a project from any of your profiles' boards, listed under a heading for each profile, in the project's folder, kept once chosen in Settings or the dialog, or in a folder you pick, with your first message, under the Claude config of the project's profile, such as April9's (`~/.claude-april9`), set in Settings; **Start agent** on a task starts a session on it straight away once its project's folder is known; every agent mboard starts gets the system prompt you set in Settings, and its details show a hint of it; clicking a session anywhere opens its conversation beside it, and for one in Herdr you can reply, in a box that grows as you type, type `/` to pick one of its skills or commands, stop Claude's turn from beside the reply box, answer the prompt it waits at, with Claude's questions shown as cards, tick boxes for one that takes several answers, and its several questions submitted from a card too, or hand off, compact or clear it; **Cards** switches to a card per session, grouped by what each is doing, waiting on you first, under a bar and a count of each: each card edged and dotted in its district's colour, the dot filling while it works, with its model, its folder, how long it has run, and, when it waits on you, what it asked and a Reply button; idle sessions take a line each. A session leaves the view as soon as it ends. **Stop** ends one, after asking, with a force stop if it hangs on. Each agent shows the profile it belongs to, by the Claude config it runs under, in a small box beside its name, and **Show the agents of** shows them all or one profile's, remembered. Sessions in the cloud don't show, and neither do the standby processes the Claude app keeps ready.
- Every button and action has a Command shortcut, shown faded on the button. A session card's controls (its name, Reply, Clear context, the eye and Stop) are the exception, as there's a card per session; its name shows ⌘1–⌘9 instead.
- Updates itself from GitHub releases.

## Install

You need a Mac with Apple silicon. An Obsidian vault is recommended, but not required.

### From a release

1. Open the [latest release](https://github.com/marcusrohden/mboard/releases/latest) and download `mboard-darwin-arm64-<version>.zip`.
2. Unzip it and drag **mboard** into your **Applications** folder. mboard can only update itself from a folder it's allowed to change, and not from the temporary copy macOS makes when an app is opened straight from Downloads.
3. Open mboard. It isn't notarised by Apple, so the first time macOS refuses to open it:
   1. Close the warning.
   2. Open **System Settings › Privacy & Security**, scroll to **Security**, and click **Open Anyway** next to the message about mboard.
   3. Open mboard again and confirm with **Open Anyway** and your password or Touch ID.

   Alternatively, clear the quarantine flag in Terminal, then open mboard as usual:

   ```bash
   xattr -dr com.apple.quarantine /Applications/mboard.app
   ```

If there's no release yet, build mboard from source.

### From source

You need Node.js 22.17 or later and pnpm 10.

```bash
git clone https://github.com/marcusrohden/mboard.git
cd mboard
pnpm install --frozen-lockfile
pnpm run package
```

Then move `out/mboard-darwin-arm64/mboard.app` into your **Applications** folder. A copy you built yourself opens without the warning, and updates itself from releases like a downloaded one.

## First run

1. Click **Choose folder…** and pick where the board lives:
   - an **empty folder** starts a new board. mboard creates `tasks/`, `archive/` and a `README.md` that explains the file format to people and agents.
   - a folder that already has a `tasks/` folder opens that board.
   - a folder outside an Obsidian vault works too, after you confirm it.
2. Allow notifications when macOS asks, so that due-date reminders can reach you. If they can't, reminders show in a banner on the board instead.

To keep another board, add a profile with **New profile…** (⌃⌘N) in the list under the board's name, or in Settings › Profiles, then choose its folder the same way.

mboard keeps running in the menu bar when you close its window, so reminders still arrive. Quit it from the menu bar icon or with ⌘Q. It opens at login unless you turn that off in Settings (⌘,).

## Updating

mboard checks for a new version every 6 hours and shows a notice when one is out. Click **Install and restart**, or use **Check for updates** in Settings at any time.

Every release is signed with the same certificate, so a new version keeps what you've allowed mboard to do, such as reaching your board folder. Updating from 0.14.0 or earlier asks for that once more. After that, versions don't ask again, and mboard no longer asks for your login password.

## Uninstalling

1. Turn off **Open at login** in Settings, then quit mboard.
2. Move `/Applications/mboard.app` to the Bin.
3. To remove its settings and profiles too, delete `~/Library/Application Support/mboard`.
4. If you let mboard show Claude's questions as cards, remove its question hook: in each Claude profile's `settings.json` (such as `~/.claude/settings.json`), delete the `PreToolUse` entry whose command mentions `mboard-question-hook`. Until then, Claude Code keeps saving each question it asks to mboard's folder.
5. Versions up to 0.14.0 left an item called **mboard Safe Storage** in your login keychain. Newer versions don't use it, so you can delete it in Keychain Access.

Your board folders and their task files are never touched.

## Documentation

- [Development](docs/development.md): commands, layout, testing and releasing.
- [Specification](docs/spec/v1.md): how mboard behaves, including the full list of keyboard shortcuts.
- [Glossary](GLOSSARY.md) and [architecture decisions](docs/adr/).

## Licence

MIT
