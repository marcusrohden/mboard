# 39. Keys to move between agents

- Status: superseded: ⌘] and ⌘[ by ADR 0048, ⌘1 to ⌘9 by ADR 0066 (asked for by the user, 2026-12-14)
- Qualifies: ADR 0037 (clicking an agent opens its chat)

## Context

The person wanted to switch between agents' chats from the keyboard: straight to one by its number, or stepping through them in turn.

## Decision

- **⌘1 to ⌘9 open the chat of the agent at that place**, in the order the cards show them: working first, then idle, each newest started first. Each card shows its key beside its name, and its name button carries it in `aria-keyshortcuts`. The city and HQ use the same order, so ⌘1 is the same agent in every layout.
- **⌘] and ⌘[ step to the next and previous agent**, wrapping round. With no chat open, ⌘] opens the first and ⌘[ the last.
- **What was typed to an agent is kept while another's chat shows**, and put back in the reply box when its chat shows again, so stepping through agents mid-reply loses nothing. Attached files aren't kept.
- **These keys have a scope of their own, `agents`:** the Agents view while no dialog and no task is open. Plain ⌘1 to ⌘5 already move an open task to a column, so while a task is open its keys win and the agents' are off. The keymap test checks `agents` against every scope that can work alongside it.

## Consequences

- An agent's number follows the cards' order, which changes as agents start and stop working, so the same number can name another agent a moment later. Its key on its card always says which.
