# 41. The question hook's inbox, offer and consent, after review

- Status: accepted (from a review of ADR 0040's change, 2026-12-15)
- Qualifies: ADR 0040 (a hook shows the questions Claude asks on its own)

## Context

A fresh review of the question hook, shipped in 0.33.0, found that the set-up dialog promised more than the hook keeps to, that the hourly sweep was never stopped, that the inbox measured file ages by a clock tests can fix, that it parsed every saved file once a second while a session waited at any prompt, and that a profile whose hooks mboard won't change was offered a set-up that could only fail.

## Decision

- **The set-up dialog says what ADR 0040's consequences say.** While mboard runs, it keeps a question for at most a day; while it doesn't, questions wait in its folder until it next starts. mboard can't take the hook out again, and the dialog says how: delete the `PreToolUse` entry mentioning `mboard-question-hook` from each `settings.json`. The README's uninstall steps say the same.
- **The chat service runs the sweep.** It sweeps once when it starts and every hour after, and stops when it closes.
- **The inbox measures file ages by the wall clock**, which the files' times are written by, not mboard's own clock.
- **The inbox parses a file once**, and again only when its size or time changes. Anything in the folder that isn't a file is passed over.
- **A profile whose settings mboard won't change reads as unreadable, not off**, so the drawer says it can't set it up rather than offering a set-up that would fail.
- **Set-up says how it went in plain words.** A file mboard isn't allowed to write, on a read-only disk or a full one says so, and a set-up that changed some profiles but not others names those it changed.

## Consequences

- The hook's own folder is still read once a second, a directory listing and a `stat` per saved file, while the drawer is open on a session waiting at a prompt with no open question in its transcript.
- Right after set-up, the offer can show for about a second more, until the next poll reads the changed settings.
