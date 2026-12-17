# 65. The Agents view's layouts share one contract, and each marks the open agent

- Status: accepted (asked for by the user, 2026-12-17)
- Qualifies: ADR 0024 (the street), ADR 0028 (the HQ), ADR 0037 (clicking an agent opens its chat) and ADR 0047 (cards grouped by stage)

## Context

The Agents view shows the same agents three ways: cards, the street and the HQ. Each was handed which chat is open in its own shape. The city got a key and outlined the agent; the cards were drawn inside the view itself and each was told on its own whether its chat was open. Until #100 the cards didn't mark the open agent at all, and the ring #100 added was a copy of the city's name boxes' style. When the person flicks through chats with ⌘` (and, until ADR 0066, ⌘1–⌘9), each layout should show which agent is open, the same way, without one falling behind.

## Decision

- **One contract, `AgentLayoutProps`, that every layout takes.** It holds the agents shown in the cards' order, the open agent (`SelectedAgent | null`: a session, or a subagent of one picked in the city), each agent's colour, `onOpen`, each agent's profile, and the Live agents box's actions, empty note and what goes above it. A layout adds only what it alone needs: the cards their stage, keys and stop and clear actions; the city its scene, Docker containers and colour indexes.
- **The view keeps the open chat; a layout only shows it.** `AgentsView` works out the open agent once and renders the chosen layout from a `Record<AgentsLayout, …>`, so a new layout is a compile error until it is added there. The street and the HQ are the same `AgentsCity` with a different scene.
- **Each layout marks the open agent's entry with `aria-current` and the shared `OPEN_AGENT_RING` class**, which rings it in the agent's own colour, given as `--agent-hue`, mixed 70% with the text colour so a pastel hue shows on the light theme. Cards also tint the card; the city also outlines the agent in the scene.
- **What counts as open depends on what an entry stands for.** The city's name boxes list subagents apart, so a subagent's box is marked when its chat is open (`openAgentKey`). A card stands for a session and its subagents, so a session's card is marked when its own chat or a subagent's is open (`isSessionOpen`). When the picked subagent finishes, the chat stays on its session, and the session counts as open in every layout.
- **One test runs across every layout**: no entry is marked with no chat open; ⌘` marks the first agent in its chat's colour, then moves the mark to the next in another colour, and closing the chat clears it.

## Consequences

- The city's name boxes now ring the open agent in the same text-mixed colour as the cards, and their border takes that colour too, where before the ring was the plain hue.
- The ring is an `outline`, so the city's keyboard focus outline, whose rule is the more specific, replaces it on a box that has focus.
- A layout that doesn't mark the open agent fails the shared test.
