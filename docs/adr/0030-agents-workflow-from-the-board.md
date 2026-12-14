# 30. Starting agents from tasks, and an Agents view to work from

- Status: accepted (asked for by the user, 2026-12-14)
- Qualifies: ADR 0022 (the sessions are now watched while the board shows too), ADR 0025 (the city keeps its own height), ADR 0029 (new agents get a Herdr workspace, a default folder and a remembered config)

## Context

The person runs agents for their board's tasks and wanted to get from a task to a working agent in one step. Every new agent should start in their projects folder and first ask which project to work in. Telling agents apart, and seeing which one needs them, took too much looking: two agents could share a colour, an answered question kept an agent in "waiting on you", and nothing outside the Agents view said an agent was waiting. They also wanted the Docker containers they run in sight, and the city's empty bands put to use.

## Decision

- **Each profile keeps a default folder for new agents** (Settings → Agent → New agents), picked with the system's folder picker and stored by main. The starter accepts it, or a folder picked in the dialog, and nothing the renderer names. Each profile also keeps the **Claude config folder its last agent started under**, which New agent chooses first while mboard still reads it.
- **New agents get a Herdr workspace of their own**, not a tab, named after their task or their folder. A start that fails closes the workspace.
- **The first message starts as the project question**: ask which project folder to work on, find it in the default folder, and `cd` into its root. For an agent on a task, the task's title, project and description follow, without control characters and cut to the chat's limit. The person can change it before Start.
- **Every live task not yet complete has a Start agent button** (⇧⌘J on the selected task). It opens New agent for that task. Once Claude has the message, the task moves to the top of In progress. A move out of Internal or With client asks for its move comment as usual (ADR 0010).
- **The sessions are watched while the window shows**, from the board screen, not only while the Agents view does. The Agents button shows a dot while an agent waits on the person: Claude Code says it is waiting, or a question it asked is still open. This costs a poll a second while the window is visible. It still stops while the window is hidden.
- **A question counts as open until it is answered**, a new prompt is typed, or the turn ends. The last tool call being a question is no longer enough.
- **Agents in the same folder go by their chat titles.** Agents started in the default folder all have that folder as their working folder. Sessions that would share a folder label are named by Claude's chat title when each has its own, else by the folder and the start of their id.
- **Every running agent has a colour of its own.** A session keeps its colour while it runs. A new one takes the colour its key hashes to when that is free, else a free one. Past the theme's palette, mboard turns the theme's hues round the colour wheel.
- **The view is in boxes: In progress, then Live agents, then the scene.** The In progress tasks have a box of their own, and every agent's name, in a box of its colour, sits in a Live agents box under it; the Cards layout puts its cards there. The city keeps its own height and follows straight under the boxes, rather than being pushed to the bottom of the view. Clicking a name selects the agent as clicking it in the scene does. Clicking another agent while one is selected switches to it at once.
- **Clicking an agent in Herdr brings its pane forward there**, without a word if it can't. The opener first asks Herdr's `agent list` for the session's pane, and falls back to scanning every pane's processes.
- **Clicking an agent opens its chat**, beside the view, with the focus in the reply box, as well as showing its card; a subagent opens its session's chat. Every chat the person opens puts the focus in the reply box, or on its title while it has none. The card no longer takes the focus, and a press in the chat leaves it open.
- **How fast agents walk is a setting** (Settings → General → Agents view), from 0.25× to 3× the usual speed. Their steps keep time with it. Like the layout, it is kept in the renderer's local storage and shared by every profile.
- **An agent's card has Clear context**, which runs `/clear` through Herdr. Stop moves to a bin in the card's bottom corner and still asks first.
- **The idle station in the HQ is called "Coffee break - idle".**
- **A Docker pool** sits in a spot nothing else uses: on a roof in the street, in a corner of the HQ. One swimmer shows per running container. Main runs `docker ps` at most every five seconds, from the usual install folders or `MBOARD_DOCKER_BIN`. When Docker isn't installed or isn't running, the pool is just empty.

## Consequences

- One click on a task gets an agent working on it, and the board shows the task in progress.
- The Agents view now shows the active profile's tasks, though its agents are the same on every profile.
- mboard reads the session files every second while its window shows, and runs `docker ps` every five seconds while it does.
- Starting in the projects folder means Claude reads that folder's settings, not the project's, until it is told to move; the project's own `CLAUDE.md` loads only when Claude reads files there.
