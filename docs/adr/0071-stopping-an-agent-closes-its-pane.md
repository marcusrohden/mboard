# 71. Stopping an agent closes its Herdr pane

- Status: accepted (asked for by the user, 2026-12-17)
- Qualifies: ADR 0022 (Stop ends an agent session's process)

## Context

The bin on an agent's card or row stops the agent's process (ADR 0022). For an agent Herdr runs, its pane stayed open after that, showing the shell it ended in or nothing, and the person closed it by hand in Herdr. They asked for Stop to close the pane too.

## Decision

- **Stopping an agent closes the Herdr pane its process ran in, once the process has ended.**
  - The pane is found before the signal. It is the pane, among those Herdr says run the session, whose foreground holds that very process, by pid (`herdr pane process-info`).
  - A session also running in another pane, or outside Herdr, so never has the wrong pane closed.
  - After the signal, main waits up to 10 seconds for the process to end, so Claude Code has saved its session, then runs `herdr pane close`.
  - The stop resolves as soon as the signal is sent. Closing the pane happens in the background.
- **The pane is left open:**
  - when no pane Herdr knows holds the process, as with the Claude app or a plain terminal;
  - when Herdr can't say which pane holds it;
  - when the process hasn't ended within 10 seconds. A forced stop then finds the pane again and closes it once the process ends;
  - when another Claude Code has started in the pane by then, as when someone resumed a session there.
- **Closing happens once per pane.**
  - A second stop while one is closing waits on the first.
  - A pane already gone, or one that goes as it is closed, counts as closed.
  - A pane that can't be closed for another reason is logged, and the stop still counts as done.
- **The stop's confirmation says so.** For an agent Herdr runs, it says the pane closes once the agent has ended, with anything still running in it.

## Consequences

- Whatever else runs in the pane is closed with it: the shell the agent was started from, and anything the agent left running there, such as servers, as `herdr pane close` does. Closing a workspace's last pane is Herdr's business.
- Stop asks Herdr for its agents, and the candidate panes for their processes, before signalling, waiting at most 2 seconds for the list.
