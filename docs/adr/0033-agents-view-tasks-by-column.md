# 33. The Agents view shows a column's tasks, picked along the top

- Status: accepted (asked for by the user, 2026-12-14)
- Qualifies: ADR 0030 (the In progress tasks box becomes a Tasks box for any column)

## Context

The Agents view showed only the In progress tasks. The person wanted to see any column's tasks there, so they could start agents on work waiting in other columns too.

## Decision

- **The Tasks box has a block per board column along its top**, each with how many tasks the column holds. Clicking one shows that column's tasks, as the board orders them; the column shown is highlighted. In progress shows until another is picked, and the pick is remembered across launches in the renderer's local storage, like the layout.
- **Each task opens in the task drawer**, and one still being worked on (not Done, not archived) has the button that starts an agent on it.

## Consequences

- The box's heading counts the tasks of the column shown.
