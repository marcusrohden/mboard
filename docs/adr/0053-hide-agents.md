# 53. Hide agents from the Agents view

- Status: accepted (asked for by the user, 2026-12-15)
- Qualifies: ADR 0047 (cards grouped by stage), ADR 0039 and ADR 0048 (the agents' keys) and ADR 0050 (view preferences)

## Context

The person wanted an eye on each agent's card, and a show and hide at the top, so agents they don't need to see aren't listed.

## Decision

- **An eye on each card and idle line hides its agent**, from everywhere in the Agents view: the cards, the city, the HQ, the stage bar and counts, ⌘1–⌘9 and ⌘`, and the Agents button's dot that flags agents waiting on the person.
- **Show hidden (n)**, beside Next agent while any are hidden, with ⇧⌘H, shows them anyway, faded, each with its eye to show it again. It is a toggle, and remembered.
- **Hidden agents are kept until their session ends**: their keys are a view preference, `mboard.hiddenAgents`, kept across launches (ADR 0050). A key is forgotten once its session has been missing from the sessions read for 30 seconds, so a session missed by one read, as when its record was being written, stays hidden. Whether hidden agents show is `mboard.showHiddenAgents`, which turns itself off once nothing is hidden, so the next agent hidden leaves the view.
- **View preferences may now be up to 16,000 characters**, not 500, to hold the keys of many hidden agents.

## Consequences

- An agent waiting on the person but hidden no longer flags the Agents button; the person chose to hide it.
- An open chat stays open when its agent is hidden; ⌘` then goes to the first agent shown.
- Agents hidden while the Agents view isn't open are forgotten only when it next reads the sessions.
- Clear context and Hand off & clear give the pane a new session, so its agent shows again, unhidden.
