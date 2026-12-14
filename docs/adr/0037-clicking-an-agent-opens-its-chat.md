# 37. Clicking an agent opens its chat, and cards say what it is doing

- Status: accepted (asked for by the user, 2026-12-14)
- Supersedes: ADR 0022's opening a session from its name (in the Claude app or its Herdr pane), ADR 0030's bringing an agent's Herdr pane forward on a click, and ADR 0031's Open by the name in an agent's details
- Qualifies: ADR 0027 (the chat drawer's Stop turn) and ADR 0026 (the card's status)

## Context

Since ADR 0027 the chat drawer is where the person works with an agent. A click on an agent in the city or HQ still brought its Herdr pane forward as it opened the chat, a card's name opened the session in the Claude app or Herdr, and a separate Chat button opened the chat. The person found the bring-forward pointless, the Chat button redundant, and the card's state, an orange border and a grey word, too vague. They also wanted Stop where they type, and kept seeing a question asked as terminal text when it should have been a card.

## Decision

- **Clicking an agent opens its chat, everywhere.** In the city and HQ a click opens it as before, without bringing anything forward. A card opens it from its name, which is the card's button for keyboards and screen readers, or from a click anywhere else on it, except its own controls, and not while text is selected on it, so its folder can still be copied. The Chat button is gone.
- **mboard no longer opens a session where it lives.** Opening in the Claude app or bringing the Herdr pane forward is removed throughout, the IPC call included. The person opens Herdr or the Claude app themselves.
- **A card says what its agent is doing in the city's words and colours.** Its label is the agent's stage (researching, executing, delegating, planning, waiting on you or idle), on a pill in its district's colour from the active city theme, the colours of the city's signs and the HQ's stations. The orange border for a working card is gone.
- **A card's dot is in the agent's colour**, the one the city and chat give it, as a ring while idle and filled, pulsing, while it works. The colour is blended a little towards the text colour, so a pale hue still shows on a light card.
- **Stop sits beside the reply box**, above Send, and presses Esc while Claude works, as Stop turn in the drawer's header did. It stays in place, disabled, otherwise.
- **A context bar sits between the conversation and the reply box**, showing how full the session's context window is, in the agent's colour and amber once past 30% (ADR 0026), with its percentage beside it. It replaces the figure in the drawer's header.
- **The drawer can't show a question without its transcript entry.** Each poll reads the screen first and the transcript second, since Claude Code writes a question to the transcript before it draws it: a question on the screen always comes with the entry the card is built from. And a renewed watch's answer that arrives after a newer push is dropped, so the drawer never goes back to an older picture and stays there until something changes.

## Consequences

- Reading the screen first means that for one poll after a question is answered, the screen can still show it while the transcript has moved on, so the drawer shows the terminal's keys for about a second rather than a card. Answering still checks the screen in main.
- An agent's stage on its card isn't settled as the city's walkers are (ADR 0024), so it can change at once with each tool call.
- A Claude app session is read in the chat only; replying needs the Claude app, opened by the person.
