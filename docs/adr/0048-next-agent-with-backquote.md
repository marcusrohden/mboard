# 48. ⌘` steps to the next agent, through the app menu

- Status: accepted (asked for by the user, 2026-12-15)
- Supersedes: ADR 0039's ⌘] and ⌘[ (the rest of ADR 0039 stands)

## Context

The person wanted one key to flick through every agent, ⌘`, in one direction only, and something on screen that shows it. ⌘] and ⌘[ already stepped forward and back, but nothing showed them.

macOS keeps ⌘` to switch between an app's windows. Chromium, and so Electron, holds back a key the system keeps from the page, so the page never sees ⌘` pressed. An item in the app menu with ⌘` as its key does get it, and wins over the system's window switching.

## Decision

- **⌘` opens the next agent's chat**, in the cards' order, wrapping round, starting from the first when no chat is open. ⌘] and ⌘[ no longer step between agents, and there is no key to step back.
- **The app menu carries it**: an **Agents** menu with **Next Agent ⌘`**. Its item sends the page `menuShortcut` with `nextAgent`, and the page runs it as it would a key pressed there: only in the Agents view with no task or dialog open (the `agents` scope), and not at all elsewhere. The page also knows ⌘` as its own key, in case it ever does see it, and a key the page handles never reaches the menu, so it never runs twice.
- **Next agent shows it**: a button beside New agent in the Live agents box, in every layout, with ⌘` faded on it, which does the same. It is off while no agent runs.

## Consequences

- ⌘` no longer switches between mboard's windows. mboard shows one main window, so little is lost.
- The Agents menu's item shows and works on every screen, but does nothing outside the Agents view.
- A key macOS keeps can be added the same way: a menu item and a `MenuShortcut`.
