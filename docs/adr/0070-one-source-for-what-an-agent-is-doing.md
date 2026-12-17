# 70. One source for what an agent is doing: Herdr for its agents, Claude Code for the rest

- Status: accepted (asked for by the user, 2026-12-17)
- Supersedes: ADR 0026's rule that an idle session with background work stays where it worked
- Qualifies: ADR 0046 (orchestrating while subagents run), which now holds only for sessions Herdr doesn't run; ADR 0022 (the Agents view reads Claude Code's files)

## Context

An agent was asked to start two servers in the background, then finished its turn. Herdr's sidebar, in Ghostty, showed it idle. The Agents view showed it EXECUTING, and kept it there as long as the servers ran.

There were three sources for what an agent is doing:

- **The Agents view** read Claude Code's own status, from its `sessions/<pid>.json`. That file said `shell`, a value mboard didn't know, so mboard guessed from the transcript. The guess was idle, but ADR 0026 then kept an idle session with background work at the stage of its last tool, Bash, so the stage was executing.
- **The chat drawer's header** read Herdr's status.
- **Herdr's sidebar** read Herdr's status too.

So the Agents view and the sidebar disagreed, and the Agents view stayed wrong for as long as a server ran. The person asked for one reliable source. For agents Herdr runs, it should be what Ghostty shows.

## Decision

- **A session Herdr runs goes by what Herdr says**, exactly as Herdr's sidebar shows it:
  - working: working, at the stage its latest tool says;
  - blocked: waiting on you;
  - idle or done: idle.

  Nothing overrides it: no background work, and no subagent running for the session. The Agents view asks Herdr once per poll, with one `herdr agent list`, for every agent it runs, matched by Claude Code session id.

- **Any other session goes by Claude Code's own status:**
  - `busy`: working;
  - `waiting`: waiting on you;
  - `idle`: idle;
  - `shell`: idle. Claude Code writes `shell` when it is idle with background shells running.
  - Any other value: idle.
  - No status at all, as in older versions, or `waiting`: the 30-second activity guess decides whether the session is working, as before.

  ADR 0046 still holds for these sessions: an idle one orchestrates while a subagent it started runs.

- **When Herdr says `unknown`, or can't be asked**, every session goes by Claude Code's status until Herdr answers again.
- **A question Claude asked that is still unanswered waits on you** either way (ADR 0063).
- **Background work is shown beside the stage, never as it.** "N tasks in background" shows on the card and on an idle agent's one-line row, and as the hourglass in the city. The stage stays idle.
- **The chat drawer keeps Herdr's status** for what it lets the person do, as before. For sessions in Herdr, it is now the same source as the Agents view.

## Consequences

- The Agents view and Herdr's sidebar agree for every agent Herdr runs. An agent waiting on servers it started is idle, with its tasks beside it.
- While the Agents view shows, mboard runs `herdr agent list` once a second. Herdr answers it over its socket.
- A session Herdr runs no longer shows orchestrating while idle with a background subagent running. It shows idle, with its subagents on its card.
- How Herdr decides an agent's status, from Claude Code's hooks or its screen, is Herdr's business: mboard follows it rather than repeat it.
