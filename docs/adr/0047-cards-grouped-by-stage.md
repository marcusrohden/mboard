# 47. Cards grouped by stage, in their stage's colour

- Status: accepted (asked for by the user, 2026-12-15)
- Qualifies: ADR 0022 (the Agents view's cards), ADR 0024 (each session keeps one colour everywhere) and ADR 0039 (the agents' order and keys)

## Context

A design for the Agents view's cards came from Claude Design. The person went through its differences from the cards one at a time and chose which to take. The flat grid put a session waiting on them beside the rest, so the one that needed them didn't stand out, and an idle session took as much room as a busy one.

## Decision

- **The Cards layout groups the sessions by stage**, in this order: waiting on you, executing, researching, planning, orchestrating, idle. Each group starts with its stage's tag and how many are in it, over a rule. A stage with no sessions has no group. Within a group the sessions keep the order main gives them. There is no separate layout: Cards is grouped.
- **Above the groups, a bar and a count of each stage.** The bar has a stretch in each stage's colour as long as its share of the sessions; under it, every stage's name and count, faded at nought.
- **Groups use the settled stage**, as the city does (ADR 0024): a session moves to another group only once it has been doing something else for 4 seconds, and to or from waiting and idle at once, so cards don't jump between groups on every tool call.
- **A card is in its stage's colour:** its border, its dot and a tag beside its name, outlined in the stage's colour and written in monospace capitals. The dot no longer takes the agent's own colour, which stays in the city, the HQ and its chat. The dot is still filled while Claude works and a ring while idle.
- **The folder has a line of its own**, under the model, uptime, tool calls and pid.
- **High context is amber text alone**, without the box with "!" beside it.
- **A card waiting on the person has Reply**, a wide button in the stage's colour at its foot, beside the bin, which opens its chat ready to type to. Under its latest tool call it shows what Claude last said to them since their latest prompt, such as its question, in place of that prompt; with nothing said since, the prompt as before.
- **An idle session is one line:** its dot, its name and key, how long it has run and its tool calls, Clear context for a terminal session (ADR 0030), and the bin. A click on it opens its chat, as a card's does. Above an open chat its full card still shows.
- **⌘1 to ⌘9, the steps between agents and every layout take the sessions in the groups' order**, so ⌘1 is the first card of the first group, and the city and HQ list them in the same order.
- **Not taken from the design:** buttons in place of the layout menu, a Chat button and a menu of actions on each card, a closing line naming the stages with no sessions, and taking away the cards' keys.

## Consequences

- A card or line that moves to another group is drawn afresh, so when the chat closes focus goes to the agent's name where it is now, not to the control that opened the chat.
- A session's number can change as it moves between groups, more often than when cards sorted only by working and idle. Its key on its card always says which.
- What Claude last said is its question when it asks one, or the last line of its latest text. A question asked on its own reaches the transcript only once answered (ADR 0040), so until then the card shows the last line Claude wrote before asking, if any, else the prompt.
- The stage's colour is mixed toward the text colour for the tag's words and the dot, so they read on light and dark backgrounds alike in the pastel night theme; the cyberpunk theme's brighter colours read less well on light backgrounds.
- Reply shows on a waiting session's card even where its chat can only be read, as for a session in the Claude app, since the card doesn't know where the session runs.
- The city's hidden list names each agent's stage as it is now, while it lists them in the cards' order, which follows the settled stage, so for up to 4 seconds an agent can be listed among the stage it is leaving.
