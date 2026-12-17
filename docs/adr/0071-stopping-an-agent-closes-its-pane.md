# 71. Stopping an agent closes its Herdr pane

- Status: accepted (asked for by the user, 2026-12-17)
- Qualifies: ADR 0022 (Stop ends an agent session's process)

## Context

The bin on an agent's card or row stops the agent's process (ADR 0022). For an agent Herdr runs, its pane stayed open after that, showing the shell it ended in or nothing, and the person closed it by hand in Herdr. They asked for Stop to close the pane too.

## Decision

- **Stopping an agent Herdr runs closes its pane, once the agent has ended.**
  - The pane is found before the signal, while Herdr still names the session in it. When several panes report the session, mboard picks one the same way as everywhere else (ADR 0070).
  - After the signal, main waits up to 10 seconds for the process to end, so Claude Code has saved its session, then runs `herdr pane close`.
  - The stop resolves as soon as the signal is sent. Closing the pane happens in the background.
- **The pane is left open:**
  - when Herdr doesn't run the session, as with the Claude app or a plain terminal;
  - when Herdr can't say which pane runs it;
  - when the process hasn't ended within 10 seconds. A forced stop then finds the pane again and closes it once the process ends;
  - when the pane runs another session by then, as when someone resumed a session in it.
- **A pane that can't be closed is logged.** The stop still counts as done.

## Consequences

- Whatever else ran in the pane is closed with it, such as the shell the agent was started from, as `herdr pane close` does. Closing a workspace's last pane is Herdr's business.
- Stop asks Herdr for its agents once before signalling, waiting at most 2 seconds.
