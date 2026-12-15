# 52. New agent starts on a project, in its folder and workspace

- Status: accepted (asked for by the user, 2026-12-15)
- Qualifies: ADR 0029 (starting agents from mboard), ADR 0030 (the default folder and the first message) and ADR 0051 (project homes)

## Context

New agents started in the profile's default folder and were first asked which project to work on, so every agent began from the root of the person's projects. The person wanted to tag an agent with one of the board's projects and have it start in that project's folder, under that project's Claude config, choosing the folder only the first time.

## Decision

- **The New agent dialog starts with Project**: none, or one of the board's projects, the task's own when the agent is for a task.
- **With a project**, the agent starts in the project's kept folder (ADR 0051). A project without one shows that it has none, and Choose folder… picks it with the system's folder picker and keeps it for next time. The project's workspace, which can be set or changed in the dialog and is kept, gives the Claude config folder; without one, the person chooses a config folder as before.
- **With none**, the dialog works as before: the default folder or one picked, under a config folder chosen.
- **The first message says where the agent is**: with a project, that it is in that project's root folder, with the task's details for a task; with none, the project question as before. It follows the project chosen until the person edits it.
- **Main starts an agent on a project only in the folder it keeps for that project**, and only under that project's workspace's config folder when it has one, whatever the renderer sends, so the renderer still can't name a folder of its own. A start whose folder no longer matches the kept one is refused, to be checked and started again, and the dialog reads the choices again, as Settings may have changed them. A workspace whose config folder mboard no longer reads is refused rather than run under another config: the dialog says so and keeps Start off until another workspace, or none, is chosen.

## Consequences

- An agent's Herdr workspace is named after its task, else its project, else its folder.
- Choosing a folder or workspace in the dialog changes the project's home for every later agent, as it would in Settings.
- The last config folder used is remembered as before, whether it came from a workspace or was chosen.
