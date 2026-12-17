# 66. No key of its own for each agent

- Status: accepted (asked for by the user, 2026-12-17)
- Supersedes: ADR 0039's ⌘1 to ⌘9 (ADR 0048's ⌘` stands)
- Qualifies: ADR 0047 and ADR 0053, which list ⌘1 to ⌘9 among what follows the cards' order

## Context

⌘1 to ⌘9 opened the chat of the agent at that place in the cards' order, and each card showed its key. That place changes as agents start, stop and move between stages, so a number named a different agent from one moment to the next. The person asked for them to go.

## Decision

- **⌘1 to ⌘9 no longer open an agent's chat**, in any layout. Cards and idle rows show no key, and their name buttons carry no `aria-keyshortcuts`.
- **⌘`, Next agent and the app menu's Next Agent still step through the agents** in the cards' order (ADR 0048).
- The `agents` shortcut scope stays, for ⌘`.

## Consequences

- An agent's chat opens from the keyboard only by stepping with ⌘`, or by moving focus to its name and pressing Enter.
- Plain ⌘1 to ⌘5 belong to an open task alone, as they did while a task was open.
