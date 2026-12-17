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

  Nothing overrides it: no background work, and no subagent running for the session. The Agents view asks Herdr once per poll, with one `herdr agent list`, for every agent it runs, matched by Claude Code session id. When several panes report one session, as a stale pane beside a resumed one, the Agents view and the chat drawer both take the one doing the most pressing thing (blocked, then working, idle, done), then the first.

- **Any other session goes by Claude Code's own status:**
  - `busy`: working;
  - `waiting`: waiting on you;
  - `idle`: idle;
  - `shell`: idle. Claude Code writes `shell` when it is idle with background shells running.
  - No status at all, as in older versions, `waiting`, or a value mboard doesn't know: the 30-second activity guess decides whether the session is working, as before.

  ADR 0046 still holds for these sessions: an idle one orchestrates while a subagent it started runs.

- **When Herdr says `unknown`, or can't be asked**, every session goes by Claude Code's status until Herdr answers again. Herdr is asked alongside reading Claude Code's files, waited on for at most a second, and, after it fails, left alone for 10 seconds. Its last answer stands in for 3 seconds, so one slow answer doesn't flip every stage.
- **A question Claude asked that is still unanswered waits on you**, unless Herdr says idle or done: Herdr may not flag a second question while Claude works (ADR 0063), but once it says the agent rests, the question no longer waits.
- **Background work is shown beside the stage, never as it.** "N tasks in background" shows on the card and on an idle agent's one-line row, and as the hourglass in the city, where the agent sips at the café like any idle one. The stage stays idle.
- **The chat drawer keeps Herdr's status** for what it lets the person do, as before. For sessions in Herdr, it is now the same source as the Agents view.

## Consequences

- The Agents view and Herdr's sidebar agree for every agent Herdr runs. An agent waiting on servers it started is idle, with its tasks beside it.
- While the Agents view shows, mboard runs `herdr agent list` once a second, or every 10 seconds while Herdr isn't answering.
- A session Herdr says is blocked counts as working for its card's dot and its place in the list, as one waiting on you.
- A session Herdr runs no longer shows orchestrating while idle with a background subagent running. It shows idle, with its subagents on its card.
- How Herdr decides an agent's status, from Claude Code's hooks or its screen, is Herdr's business: mboard follows it rather than repeat it.
