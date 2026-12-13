# 24. The agents city: the Agents view as a neon street

- Status: accepted (asked for by the user, 2026-12-13; variant A of a throwaway prototype, chosen by them, on branch `prototype/agents-city`)
- Qualifies: ADR 0022, for how the Agents view shows sessions; ADR 0020, for what local storage holds

## Context

The person wanted the Agents view to be fun as well as useful: a futuristic city where their agents, drawn as pixel art, walk to a district for what they are doing, such as researching, executing or taking a coffee break. They first asked for a cyberpunk, neon look, made so another theme can replace it later. Seeing it, they asked for something closer to a reference they shared: a dark slate-navy night with soft violet, teal, amber and rose accents, and clean glowing panels rather than harsh neon. They also asked that it cost almost nothing in processing power and memory. mboard is a menu-bar app that runs all day.

A throwaway prototype tried three layouts: a side-on street, a top-down map and a tower with a lift. The person chose the street, with each district's sign naming its status in brackets underneath, such as DATA ARCHIVE over (RESEARCHING).

## Decision

- **City or Cards:** the Agents view opens as the city. A **City | Cards** switch at its top right brings back the cards of ADR 0022. The choice is kept in local storage under `mboard.agentsLayout` (`city` or `cards`), shared by every profile, and anything unknown reads as the city (as in ADR 0020). It has no shortcut: ⌘\\ is the board's layout, and is off in the Agents view.
- **Stages:** each session is in one of six stages, from what mboard already reads. The rules are in `src/domain/agentCity.ts`:
  - **Waiting on you:** Claude Code's record says `waiting`, or the latest tool is AskUserQuestion.
  - **Idle:** the session is idle.
  - **Researching:** Read, Grep, Glob, WebSearch, WebFetch, LSP or ToolSearch.
  - **Executing:** Bash, Edit, Write or NotebookEdit.
  - **Delegating:** Agent, Task or SendMessage.
  - **Planning:** TodoWrite, plan mode or a skill, and any tool the city doesn't know, or none yet.
  - **Subagents:** a running subagent goes by its tool, researching when it has none. A quiet one is idle. A done one flies off and isn't shown again.
- **No bouncing:** an agent walks away from its district only once it has been doing something else for 4 seconds, and then goes to whatever it is doing by then. Flitting between other stages meanwhile doesn't restart the count; coming back to its own stage cancels the move. Going to or leaving waiting or idle is at once, since those are what the person most needs to see. A busy session changes tool every second or so, and walking takes seconds, so without this it would never be seen working.
- **The street:** six shops left to right: Data Archive, Exec Forge, Drone Port, Think Tank, Needs You and Kafe 24/7. Each has a two-line neon sign, its name and its status. Sessions already running when the city opens stand in their place at once; a session that starts later walks in from the left along the pavement. Sessions work in front of their shop (typing, reading a datapad, tapping a foot, sipping coffee) and walk out to the right when they end, turning back if they reappear before they're gone. Each has a name tag and the district's icon; the waiting icon blinks. Subagents are drones in their session's colour. An agent's colour comes from a hash of its key, so it keeps it whatever the order.
- **Themes:** every colour, district name, tower word, the billboard, the rain and the canvas frame (its border, its glow, and whether scanlines sit over it) come from one `CityTheme` object (`src/renderer/agent-city/city-theme.ts`). Two themes exist: **pastel night**, the one shown, and **cyberpunk**, the first look, kept to prove a theme swaps in one line. `ACTIVE_CITY_THEME` in `themes/index.ts` chooses between them. The status words aren't part of a theme, because they explain what a stage means. The popover and the switch use the app's own styles.
- **Cost:**
  - One canvas of 480×270 pixels, scaled up by CSS to the largest whole multiple that fits both the width and the height left in the view, so pixels stay square and the street stays in sight. The view keeps its scrollbar gutter, so a scrollbar appearing can't make the scale flip back and forth.
  - Everything that never moves is painted once into a layer of its own. Each frame copies that layer and draws the few moving things: agents, traffic, rain, shop lights.
  - Sprites and signs are drawn once per colour. Name tags are drawn once per agent and dropped when it leaves.
  - Frames come from a `setTimeout` at 12 a second, never from every display refresh. With reduced motion it is 2 a second, agents jump to their place, and there's no rain.
  - It stops while the Cards layout shows, the window is hidden or the view is closed, and for good if a frame throws, after logging the error once.
  - With reduced motion the scenery holds still (no traffic, rain, flicker or changing poses) and agents jump to their place.
  - React doesn't re-render per frame: the engine runs outside React and is given each snapshot.
  - Measured in the packaged app over 20 seconds with the city open: about 3% of one core across all of mboard's processes (renderer 0.9%, GPU 1.7%, main 0.1%), against about 5% for Cards. With six agents in Chrome, a frame takes about 0.2 ms of the main thread, and memory holds steady.
  - The working dot on a session card used to pulse by animating `box-shadow`, which repaints on every display refresh and cost Cards about a third of a core. It now pulses a ring with `transform` and `opacity` only, which the compositor runs without repainting.
- **Reaching an agent:** clicking an agent on the canvas shows a popover. For a session it is the session's own card, with Open and Stop working as in ADR 0022. For a subagent it is its type, task, state and latest tool, with no actions, since a subagent can't be stopped on its own. The popover sits above the agent when there's room, else below it, outside the canvas's frame so it is never cut off. Esc, or a click outside, closes it, and it closes when its agent leaves or a subagent is done. The canvas is hidden from screen readers. A list names each agent and what it is doing, and each entry opens the same popover, so the keyboard, screen readers and tests reach every agent. The list is hidden until it holds focus, then shows over the city while the agent in focus is outlined on the street. Opening moves focus into the popover; closing it returns focus to the entry that opened it.

## Consequences

- The Agents view has a second way to show the same sessions. Stop, Open and their confirmations are shared by both, so they can't drift apart.
- The mapping from tools to stages will need new tools added as Claude Code gains them. Until then, an unknown tool reads as planning.
- A new theme is a new `CityTheme` object. Picking one in Settings would be a later decision.
- The street is one scene. The person also wants a top-down HQ room, a workstation per stage, as a second scene to switch to. Scenes share the engine, the walkers and the theme, so that is a new scene rather than a new city.
- A canvas can't be checked with role queries, so the tests check the engine's model of agents and the hidden list, and the look was checked by eye.
