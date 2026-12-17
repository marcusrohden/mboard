# 67. Agents idle past a limit are not active, and go to the pool

- Status: accepted (asked for by the user, 2026-12-17)
- Qualifies: ADR 0024 and ADR 0028 (the street and the HQ, which grow to 560 pixels wide), ADR 0047 (cards grouped by stage) and ADR 0048 (Next agent)

## Context

Sessions left idle for hours sit among the ones in use, in the idle group and the café, so finding the agents the person works with means looking past the ones they've left. The person asked for a category of agents not active, set by a limit in the app, shown in every layout, and in Cards as a last group that opens and closes. In the city and the HQ they asked for a new spot, a pool.

## Decision

- **Not active is a stage**, `inactive`, after idle. `sessionStage(session, now, limitMs)` is the one rule: an idle session whose last transcript event and start, whichever is later, are the limit or more before the snapshot's time is not active, so a session just resumed on an old transcript isn't. Nothing else is: a session waiting on the person, working, orchestrating or awaiting background work never is. A quiet subagent of a session not active follows it to the pool. The Cards view settles it, the city and HQ walk it there, and the name boxes say it, all from this one rule, which the layout contract passes as `observedStageOf` (ADR 0065).
- **The limit is a view preference**, `mboard.agentsInactiveAfter`, shared by every profile: Never, 2, 4, 8, 12 or 24 hours, 8 by default. Settings › Agents view › Not active after sets it, and ⌥⌘P steps through the choices. Main republishes the sessions every 15 seconds, so an agent crosses the limit on screen without a timer of its own.
- **Going to and leaving not active is at once**, as for waiting and idle.
- **Cards: a last group, Not active**, whose head is a button that opens and closes it. It starts closed, and whether it is open is remembered in `mboard.agentsInactiveOpen`. Opening one of its agents' chats opens it, and it can't be closed while that chat is open (its button says so, with `aria-disabled`), so the ring on the open agent can be seen and focus goes back to the agent's name when the chat closes. Its agents show on one line, as idle ones do.
- **Street: a seventh district, the Pool Club**, at the right end, with a strip of water, a ladder, a lounger and a parasol, and light drifting on the water. The street grows from 480 to 560 pixels wide.
- **HQ: a pool in the top-right corner**, between the servers and the aisle, with a lounger each side, its pill "Pool - not active". The room grows from 480 to 560 pixels wide; its doors and walls stay at its edges.
- **Next agent skips agents not active**, and is disabled when every agent shown is. Their chats open from their name boxes, the pool, or their row once the group is open.

## Consequences

- The street and the HQ need 560 pixels before they scale down rather than 480, so a narrow view shows them a little smaller.
- An agent idle past the limit moves to the pool the moment the limit is lowered, and back as soon as it does anything, or the limit is raised or set to Never.
- A session whose transcript has no event and whose start isn't known is never not active.
- The Not active group stays open after the person closes the chat of one of its agents; they close it themselves.
