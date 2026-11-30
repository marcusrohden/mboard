# 18. A comment's text can be edited, and an edited comment says so beside its date

- Status: accepted (asked for by the user, 2026-12-01)
- Reopens: editing comment text in the app, out of v1 in spec section 1, which ADR 0015 kept out
- Qualifies: ADR 0005, ADR 0015

## Context

Comments are written quickly, often as a task moves (ADR 0010), and they are what a timesheet is written from (ADR 0011). A typo, a wrong figure or a missing detail could only be fixed in Obsidian, outside the app and outside the history. The user asked for a way to edit a comment in the app, and for an edited comment to show "edited" next to its date.

ADR 0015 let a comment's date change but kept its text fixed. Nothing about the comment's identity depends on its text staying the same: revert already finds a comment by its time and text, and a date change already records a comment as removed and added again.

## Decision

- **What can change:** the text of any comment on a live task, through the drawer's **Edit**. Archived tasks stay read-only. The text is trimmed and can't be empty, and it may not hold a line that would read back as a comment heading or a section heading, as for a new comment. Text that is the same once trimmed changes nothing.
- **Not an update:** like a comment date change, an edit leaves date updated as it was, so the task's age doesn't move. Fixing how a comment is worded isn't new work on the task.
- **History:** every edit adds `Comment from <date> edited`, or `Undated comment edited`, dated now. Its ledger records the comment as removed with its old text and added with its new one, so a revert puts the old text back.
- **The edited mark:** an edited comment's heading ends in `(edited)`: `### 2026-11-16 14:02 (edited)`. Obsidian shows it too, and the app shows **(edited)** beside the comment's date in the drawer and in Previous comments. It is read ignoring case; anything else after the date still makes the heading comment text. A comment keeps the mark through a date change and a further edit, and loses it only when a revert takes it back to before its first edit.
- **Undated comments** can be edited but are never marked, because they have no heading to carry the mark. Giving one a date first (ADR 0015) and then editing it marks it.
- **In the ledger,** a comment carries `"edited":true` after its time and text only when it is marked, so ledgers written before this decision are read and written back unchanged.
- **Stale view:** the request carries the comment's time and text as the person saw them. When no comment matches any more, for example after an outside edit, main refuses with the same message as a date change and writes nothing.

## Consequences

- A comment's text is no longer fixed in the app. The glossary's **Comment** entry and the spec say so.
- The comment edit is a fourth kind of history entry beside an update, a quiet project change (ADR 0013) and a comment date change (ADR 0015).
- An older mboard reads `### 2026-11-16 14:02 (edited)` as text, not as a heading, so it shows that comment's heading and text inside the comment before it. It writes them back unchanged, so nothing is lost. It reads a ledger line holding `"edited":true` as a legacy entry, so it can't revert past that line.
- Outside edits to a comment's text are still never recorded or marked.
- The board README that mboard writes into a new board folder documents the mark. Existing boards keep the README they were set up with.
