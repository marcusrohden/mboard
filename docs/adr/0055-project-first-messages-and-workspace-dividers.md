# 55. Each project keeps its own first message, and New agent lists projects by workspace

- Status: accepted (asked for by the user, 2026-12-15)
- Qualifies: ADR 0030 (the first message), ADR 0051 (project homes) and ADR 0052 (New agent on a project)

## Context

New agents were offered a first message mboard wrote: with a project, that the agent was in the project's root folder; with none, a question asking which project folder to work on. The person wanted the message to depend on the project, set by them, and new projects to start with nothing. They also wanted New agent's project list split by workspace, such as April9 and Personal, since that is how they think of their projects.

The person also asked whether the projects' settings are kept as JSON. They are: project homes sit in the profile's `agentStart.projects` in `profiles.json` (ADR 0051). Project colours stay in the vault's project notes (ADR 0013), which is where the person wants them, so nothing moves.

## Decision

- **A project home keeps a first message** beside its folder and workspace, in `profiles.json`. It is set in Settings › Agent, under the project's row in Project folders, kept when its box loses focus or when Settings closes, and put back with the reason when it can't be kept. A blank one keeps none. Its text is kept as written, up to the chat's length limit, with any control characters other than newlines and tabs stripped by main rather than refused, so a paste isn't lost. Forget clears it with the folder and workspace.
- **New agent offers the project's first message**, or nothing for a project without one and for no project. For an agent on a task, one line asking it to work on the task, then the task's title, project and description, follow it. The message still follows the project chosen until the person edits it. mboard no longer writes an opening of its own, so the project question for agents without a project is gone.
- **New agent's Project list has a divider for each workspace** with projects, in the workspaces' order, then one for projects without a workspace, or whose workspace is gone. Projects are sorted by name within each. No project stays at the top, outside the dividers.

## Consequences

- Agents the orchestrator plans (ADR 0054) don't get their project's first message: Claude writes each one's message, as before.

- An agent with no project, or on a project without a first message, can't start until the person writes one, as with any empty message.
- Choosing a workspace for a project in New agent moves it under that workspace's divider at once.
- An older mboard, such as a dev build run beside the release, drops the first messages the next time it writes the agent start settings, as ADR 0051 says of the homes it doesn't know.
