# 57. Agents by workspace, one system prompt, and starting on a task straight away

- Status: accepted (asked for by the user, 2026-12-15)
- Supersedes: ADR 0053 (hide agents), all of it; ADR 0055's project first messages
- Qualifies: ADR 0051 (agent workspaces), ADR 0052 (New agent on a project) and ADR 0055 (workspace dividers)

## Context

The person asked for five changes to the Agents view and to starting agents:

- hiding agents one by one was more than they needed; a filter on workspace would do;
- starting an agent from a task should start a new session, not open a dialog;
- each project's first message should become one system prompt for every agent, set in Settings, with a hint of it in an agent's details;
- each agent should show the workspace it belongs to beside its name;
- a project on the Personal board without a workspace of its own showed as having none, where the person expected the profile's own workspace.

## Decision

- **A workspace filter replaces hiding.** Beside the layout picker, **Show the agents of** offers Show all and each workspace. The stage bar, the city, the HQ, ⌘1–⌘9 and ⌘\` follow it. It is the view preference `mboard.agentsWorkspaceFilter`, kept across launches. A filter on a workspace that no longer exists shows every agent. The eye on cards and idle rows, Show hidden, ⇧⌘H, and the view preferences `mboard.hiddenAgents` and `mboard.showHiddenAgents` are gone.
- **The Agents button's dot counts every agent waiting on the person.** The filter only changes what the view shows; it doesn't dismiss anyone.
- **Each agent shows its workspace in a small box beside its name**: on its card, its idle row, its name box in the city and the HQ, and its details above the chat. The workspace is worked out in this order:
  - that of the project whose kept folder holds the folder the agent works in, the deepest such folder first, when the agent runs under that workspace's config folder;
  - else the profile's default workspace, when the agent runs under its config folder;
  - else the one workspace using the agent's config folder;
  - else none, as when two workspaces share it.
- **A profile keeps a default workspace**, set in Settings › Agent under New agents, or stepped through with ⌥⌘W. It is `defaultWorkspaceId` in the profile's `agentStart`, and it is cleared when its workspace is removed. It is the workspace of every project without one of its own, in New agent's dividers, its Workspace box (shown as "Default workspace: …"), Settings' Project folders ("Default (…)") and the start itself. It also gives the Claude config that New agent without a project starts with.
- **One system prompt for every agent mboard starts**, shared by every profile, is set in Settings › Agent. It is kept as `agentSystemPrompt` in `settings.json`, without control characters other than newlines and tabs, and cut to 20,000 characters. Herdr refuses arguments with line breaks, so mboard writes the prompt to a private file in the app folder's `system-prompts/`, named by a hash of its text, written whole under another name and then linked into place, and never changed once written, and starts Claude with `--append-system-prompt-file` after Herdr's own options.
- **An agent's details above its chat hint at the system prompt it started with**: its first 160 characters on one line. They are read once for each process from the command line `ps` shows, and only from a file in that folder. An agent started without one, or outside mboard, shows none.
- **Project first messages are gone.** New agent offers an empty first message, or the task's details. Old `firstMessage` values in `profiles.json` are dropped when read.
- **Start agent on a task starts a new session straight away** when its project's folder and workspace (its own or the default) are known and mboard still reads the workspace's config folder. This covers its card, ⇧⌘J and the Agents view's tasks. The first message is the task's details, the task moves to In progress, and the chat opens as from New agent. Otherwise New agent opens on the task, as before. The task's buttons wait while its agent starts, so it can't start twice, profiles can't be switched meanwhile, and a failure shows as a toast. The task is moved to In progress only if, once the agent has started, it is still being worked on.

## Consequences

- Agents hidden before this change show again.
- An agent started before the system prompt changed keeps the hint of the one it started with, since its file stays.
- Files in `system-prompts/` are never cleaned up. There is one per prompt text kept, so they stay few.
- A task whose project has a folder and workspace can no longer be started with an edited first message from its card. New agent, with the task's project chosen, still allows that.
- An older mboard drops the default workspace the next time it writes the agent start settings, as ADR 0051 says of what it doesn't know.
