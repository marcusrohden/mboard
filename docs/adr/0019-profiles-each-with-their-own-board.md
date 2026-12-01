# 19. Profiles, each with its own board and board settings

- Status: accepted (asked for by the user, 2026-12-01)
- Qualifies: ADR 0001, for what the user-data folder holds; ADR 0014, for where saved prompts are kept

## Context

mboard showed one board. Its folder, age colours and agent settings were kept in `settings.json`, the saved prompts in `agent-prompts.json` and the fired reminders in `reminders.json`, all in the user-data folder. The user wants named profiles to switch between, each with its own board, without losing the board they already have.

`settings.json` is rewritten whole by every settings change, including each window move, and its sanitiser keeps only the keys it knows. Fired reminder keys are pruned whenever they don't match a task on the open board.

## Decision

- **A profile** is a name, a board folder and the settings that go with that board: the age colours, the agent settings (terminal, command, columns) and the saved prompts. Open at login, the window bounds, notifications and app updates stay shared by every profile.
- **Store:** the profiles live in `profiles.json` in the user-data folder, as `{ activeId, profiles: [{ id, name, boardPath, ageThresholds, agent }] }`. Writes are atomic and one at a time; a file that can't be read is moved aside as `profiles.unreadable-<date and time>.json`. A separate file, not a key in `settings.json`, so an older mboard, which drops keys it doesn't know, can never wipe the profiles.
- **Moving the board:** the first launch with no `profiles.json` makes one profile, with the id `default`, from the `boardPath`, `ageThresholds` and `agent` that `settings.json` kept, named after the board folder, or "Default" without one. It runs before anything else in main. When `settings.json` is there but can't be read, or the profile can't be saved, mboard doesn't start, so no profile is made without the board and nothing is written over; the next launch tries again. `settings.json` keeps those keys exactly as they were, untouched by later writes, so a downgraded mboard still opens that board.
- **Saved prompts:** the `default` profile keeps the root `agent-prompts.json` where it was. Every other profile has `profiles/<id>/agent-prompts.json`, starting with the default prompt.
- **Fired reminders:** `reminders.json` keeps the fired keys of each board folder on its own, as `{ boards: { <board folder>: [keys] } }`, so a switch never prunes another board's keys. The keys of an earlier mboard stay aside until the board folder its `settings.json` kept opens, and then become that board's.
- **Active profile only:** one board is open at a time, the active profile's. Reminders, the menu-bar count, the agent and the reminder banner follow it. A reminder missed on another profile fires as soon as that profile's board opens again, as at launch.
- **Switching** runs inside board setup's queue: the active profile changes, the age colours and agent settings are read again and pushed, the banner is cleared, and the new profile's board opens. `MBOARD_BOARD_PATH` applies at launch only.
- **One folder, one profile:** a board folder another profile uses is refused, with the profile's name.
- **Creating** a profile switches to it, so its setup screen asks for its board folder. It starts with the default age colours, agent settings and prompt.
- **Deleting** a profile never touches its board folder. Its saved prompts move to the Trash (its `profiles/<id>/` folder, or for `default` only its `agent-prompts.json`). The last profile can't be deleted, and deleting the active one switches to the next first.
- **Where:** the header's board name is now the active profile's name, a button (⌃⌘0) that lists the profiles, with **New profile…** (⌃⌘N). ⌃⌘1 to ⌃⌘9 switch to the first nine. The setup and "Can't open your board" screens offer the same list once there are two profiles. Settings has a fifth tab, **Profiles**, after Updates, to make, rename and delete them.
- **Safe switching:** switching is off, in the header, the shortcuts and Settings alike, while a task is open in the drawer or the Open agent dialog is open, so an edit being typed can't be saved to the other board, whose task files may have the same names, or dropped. While a switch runs, the board is taken off the screen, so no command can reach the board being left once the next one starts opening. Each board folder gets a board screen of its own, so search, filters and the archived view start afresh.
- **Control:** profile shortcuts are the first to use Control, always together with Command. Control alone still moves the caret in macOS text fields, so it is still never used on its own.

## Consequences

- The header shows the profile's name, not the board folder's. For the board an earlier mboard kept, they are the same.
- Settings' Board and Agent tabs, and the board folder, now belong to the active profile, and say so once there are two.
- A downgraded mboard opens the board it had, with its settings as they were before profiles; changes made since live in `profiles.json` and come back on upgrading again. It reads `reminders.json` as nothing fired, so it may repeat overdue reminders once.
- Fired keys of a board folder no profile uses any more stay in `reminders.json`. They are a few lines, and pruning them can wait until it matters.
- A tenth profile and any after it have no shortcut; they are still in the list.
