# 31. An agent's details sit above its chat, not in a popover

- Status: accepted (asked for by the user, 2026-12-14)
- Supersedes: the popover of ADR 0024 and ADR 0030, and the Docker pool of ADR 0030
- Qualifies: ADR 0027 (the drawer shows the agent's details on top, in its colour)

## Context

Clicking an agent showed its card in a popover over the city and opened its chat beside it, so the same agent showed in two places, and the popover covered the scene. The person wanted one place for an agent: its chat, with what the popover showed on top. They also wanted every agent's name always in sight in the scene, the chat in the agent's colour, the Docker pool to take less room, and New agent and the layout choice in the Live agents box rather than a toolbar of their own.

## Decision

- **Clicking an agent opens its chat with its details on top.** In the city, the HQ or the names above them, a click opens the session's chat. The chat's top shows the session's card: its state, model, uptime, tool calls, context use, pid, folder, latest tool and prompt, subagents, Open by its name and Stop in its bin. A subagent's details, with no actions, sit above its session's card. The drawer's own Clear stands in for the card's Clear context. The selected agent stays outlined in the scene until the chat closes; a click on empty ground does nothing. There is no popover.
- **Every session's name is always over its head**, walking or not and however crowded its district. Each place in a district has a row of its own over the agents, a gauge and a tag high, so tags don't overlap while the scene has room: the street has room for eleven, the HQ, under its stations' pills, for two, after which a third session at a station shares the first one's row. Subagents' drones stay unlabelled.
- **Each session's colour is the same everywhere.** `useAgentColours` gives the colours in the Agents view, for the scene, the names and the chat. The person's bubbles are tinted with it and Claude's replies edged with it; the text keeps the theme's own colour, so it stays readable on any hue.
- **The Docker containers show in a small overlay**, in the scene's top right corner, on a 70% alpha backdrop: `DOCKER` and the count, then a small box icon per container, up to 16, with the rest counted. Nothing shows while none run. The pool is gone.
- **New agent and the layout sit in the Live agents box's heading**: a small button, and a City, HQ or Cards dropdown.

## Consequences

- One place shows an agent, and the scene is never covered.
- A crowded district stacks more rows of tags over its agents.
- In the HQ, three or more sessions at one station can have overlapping tags, since only two rows fit under the pills.
