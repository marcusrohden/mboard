# 27. Chatting with agents in Herdr from the Agents view

- Status: accepted (asked for by the user, 2026-12-13)
- Qualifies: ADR 0022, for what mboard does with the sessions it shows; ADR 0011, for which programs mboard runs

## Context

The person runs their Claude Code sessions in Herdr, a terminal workspace manager. They wanted to manage those agents from mboard: click one, see its conversation and reply to it, as in a chat, without going to its terminal. They also wanted to stop Claude's turn, answer the approvals and questions Claude waits at, and hand off or clear a session whose context is filling up.

Herdr's CLI drives the agents it hosts. `herdr agent list` names each agent's pane and the Claude Code session it runs. `agent get` says whether it is idle, working, blocked at a prompt or done. `agent prompt` types a message and Enter, and refuses while the agent is blocked. `agent send-keys` presses keys, and `agent read` gives the screen as text. mboard already reads each session's transcript.

## Decision

- **A drawer, beside the city or the cards.** A card's **Chat** button opens it, and the city's popover shows the same card. The city or the cards keep the rest of the width; the city fills what is left (ADR 0025).
- **The conversation comes from the transcript.** It shows the person's messages, Claude's replies as markdown with the links rules of ADR 0016, and a line per tool call, such as "Bash · Run tests". Thinking, tool results, notes and side chains are left out, and the harness's added blocks are stripped. A compaction shows as a divider. The latest 200 lines are kept. The transcript is read with a reader of the chat's own, only while the drawer shows, renewed every 10 seconds and stopped while the window is hidden, like the Agents view's watch.
- **Replies go through Herdr.** main finds the session's pane by matching `agent list`'s session id with the session's, from its own snapshot; the renderer names only the session's key. The message is typed with `herdr agent prompt <pane> -- <text>`, so text that looks like an option is typed as it is. It is trimmed, may not be empty, and is at most 20,000 characters. A message starting with `/` runs a Claude Code command, and one starting with `!` runs a shell command in the session: the person is typing to their own agent, so both go through as they would in the terminal. A sent message shows as "Sending…" until the transcript records it.
- **What Herdr says the agent is doing** heads the drawer, read every second while it shows:
  - **Working** offers **Stop turn**, which presses Esc once.
  - **Waiting on you** (Herdr's `blocked`) disables the reply box and shows what the terminal shows, with keys to answer: 1, 2, 3, ↑, ↓, Enter and Esc. Main presses only keys from a fixed list: Esc, Enter, the arrows, Tab and 1 to 9.
  - **Idle** and **Done** allow everything.
- **Hand off & clear, Compact and Clear,** each after asking, and only while Claude isn't mid-turn:
  - **Compact** and **Clear** type `/compact` and `/clear`.
  - **Hand off & clear** asks Claude for a handoff note as its whole reply. Once the note is there and Claude is idle, it types `/clear`. Once the pane runs a fresh session and it is idle, it sends that session the note with "carry on". If no note comes within five minutes, it gives up and clears nothing, saying so.
- **The drawer follows the pane.** A clear gives the pane a new Claude Code session. When the pane's session changes, the drawer moves to the new session's conversation.
- **Only sessions in Herdr can be replied to.** A Claude app session, or a terminal outside Herdr, can be read but not replied to, and the drawer says so.
- **Logs never hold the text.** A failed Herdr command is logged by its command name only, never its arguments, which would include the message.

## Consequences

- mboard can now type into the person's agents. It only does so for a message they wrote and sent, an answer key they pressed, or a command they confirmed, and only into the pane Herdr says runs that session.
- The conversation depends on Claude Code's transcript format, like the rest of the Agents view (ADR 0022), and replying depends on Herdr's CLI.
- Starting a new agent from mboard comes next, in its own change.
