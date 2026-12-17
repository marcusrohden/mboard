# 72. Agents not active swim in the pool

- Status: accepted (asked for by the user, 2026-12-17)
- Qualifies: ADR 0067 (agents idle past a limit go to the pool)

## Context

ADR 0067 sent agents not active to a pool in the street and the HQ, but they stood beside it. The person asked for them to swim.

## Decision

- **A session not active swims in the water.** Its places are inside the pool, four across and three rows deep: in the HQ's pool each row close behind the next, as standing rows are, so a row's labels cover little of the heads in front of it; in the strip of water in the Pool Club's shop on the street, each row a little lower and in front, shoulders under the surface. It walks there like any agent, and climbs in.
- **It is drawn swimming**: head, shoulders and one arm over the water at a time, the arms changing with each stroke. It paddles a couple of pixels either side of its place, facing the way it goes, with splashes at its sides on the waterline. It and its splashes stay inside the water. Its name tag, gauge, the chat drawer and the place it can be clicked stay on its place, not on its paddle, and only its head and shoulders can be clicked.
- **Drones don't swim.** A quiet subagent of a session not active hovers by the pool: in the HQ above it, clear of the swimmers.
- **The HQ's pool is no longer furniture.** Its swimmers climb in over its rim, and no one else's way crosses it.

## Consequences

- With reduced motion, swimmers hold one stroke and stay on their place, as the scenery holds still.
- In the HQ, whose room over an agent's head has space for two rows of labels, a crowded pool's tags overlap one another, as they do at every crowded station.
- The pool fits twelve swimmers before they share places, as every station and district does.
