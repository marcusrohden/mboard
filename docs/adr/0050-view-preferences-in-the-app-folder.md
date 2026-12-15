# 50. View preferences kept in the app folder

- Status: accepted (asked for by the user, 2026-12-15)
- Supersedes: where ADR 0020 (the board layout), ADR 0024 (the Agents view's layout), ADR 0030 (the walking speed), ADR 0033 (the Agents view's tasks column) and ADR 0036 (the chat drawer's width) keep their choice: the renderer's local storage. The rest of each stands.

## Context

The person asked how mboard saves its settings, and wanted them all in config files in its app folder. Most were: `settings.json`, `profiles.json`, `reminders.json` and each profile's `agent-prompts.json` sit in `~/Library/Application Support/mboard`. Five view choices didn't: the board layout, the Agents view's layout and tasks column, the walking speed and the chat drawer's width were kept in the renderer's local storage, inside Chromium's own database, where they can't be read, backed up or changed as files.

## Decision

- **They are kept in `view-preferences.json`** in the app folder, beside `settings.json`, shared by every profile as they were. Each is kept as the one line of text its view wrote to local storage, under the same key, so the views' own rules for reading them don't change.
- **Main keeps the file**, as it does the others: reads go to disk, each change is a serialised, atomic read-modify-write, and only the five known keys, with values of one line and at most 500 characters, are taken from the renderer or read back.
- **The renderer loads them once, before showing anything**, so every view opens as the person left it rather than changing a moment later. A change shows at once and is sent to main to keep; one main can't keep holds until the app closes.
- **What an earlier mboard kept in local storage moves once**: at the first launch, each preference the file doesn't hold is written to it and cleared from local storage. One the file already holds wins, and local storage is cleared. One that can't be moved is shown meanwhile and stays in local storage for the next launch; one main could never keep is cleared. When the file can't be read at all, the views start from what local storage holds, and it is left there.

## Consequences

- Every setting mboard keeps is now a JSON file in its app folder; only Chromium's own caches stay in its databases there.
- The window shows "Loading…" for the moment it takes to read the file at launch.
- A preference that can't be moved at the first launch, as when the file can't be written, stays in local storage and is tried again at the next launch.
- A copy of mboard run with its own user data folder (`MBOARD_USER_DATA`) keeps its own view preferences.
- The packaged app and a `pnpm start` run now share them, as they share the other settings; before, each origin kept its own in local storage. The first of them to run moves its values into the file, and those win over the other's.
