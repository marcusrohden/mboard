# 27. Chatting with agents in Herdr from the Agents view

- Status: accepted (asked for by the user, 2026-12-13)
- Qualifies: ADR 0022, for what mboard does with the sessions it shows; ADR 0011, for which programs mboard runs

## Context

The person runs their Claude Code sessions in Herdr, a terminal workspace manager. They wanted to manage those agents from mboard: click one, see its conversation and reply to it, as in a chat, without going to its terminal. They also wanted to stop Claude's turn, answer the approvals and questions Claude waits at, and hand off or clear a session whose context is filling up.

Herdr's CLI drives the agents it hosts. `herdr agent list` names each agent's pane and the Claude Code session it runs. `agent get` says whether it is idle, working, blocked at a prompt or done. `agent prompt` types a message and Enter, and refuses while the agent is blocked. `agent send-keys` presses keys, and `agent read` gives the screen as text. mboard already reads each session's transcript.

## Decision

- **A drawer, beside the city or the cards.** A card's **Chat** button opens it, and the city's popover shows the same card. The city or the cards keep the rest of the width; the city fills what is left (ADR 0025).
- **The conversation comes from the transcript.** It shows the person's messages, Claude's replies as markdown with the links rules of ADR 0016, and a line per tool call, such as "Bash · Run tests". Thinking, tool results, notes and side chains are left out, and the harness's added blocks are stripped. A compaction shows as a divider. The latest 200 lines are kept, and they are read again from the start when the transcript is rewritten. The transcript is read with a reader of the chat's own, only while the drawer shows, renewed every 10 seconds and stopped while the window is hidden, like the Agents view's watch.
  - **The person's messages show as they sent them.** Pasted text is kept: Herdr types every message as a paste, which Claude Code records inside a `pasted_content` tag. A message sent while Claude works shows once Claude Code hands it over, recorded as a queued command; background task notices recorded the same way are left out. A shell command shows as `!cmd`, without its output, and a Claude Code command as `/name args`. Compaction summaries and the note an interrupted turn leaves are left out.
  - **The Agents view's prompt summary keeps pasted text too** (qualifying ADR 0022): it is what the person wrote themselves, or what they pasted when they wrote nothing else, so a message sent from mboard sums up a card.
- **Replies go through Herdr.** main finds the session's pane by matching `agent list`'s session id with the session's, from its own snapshot; the renderer names only the session's key. The message is typed with `herdr agent prompt <pane> -- <text>`, so text that looks like an option is typed as it is. It is trimmed, may not be empty, is at most 20,000 characters, and may hold no control characters but newlines and tabs, which the terminal would act on. A message starting with `/` runs a Claude Code command, and one starting with `!` runs a shell command in the session: the person is typing to their own agent, so both go through as they would in the terminal. A sent message shows as "Sending…" until the transcript records a new message from the person, or for a minute when Claude queues it mid-turn. When Herdr doesn't answer in time, the person is told the message may have gone through.
- **What Herdr says the agent is doing** heads the drawer, read every second while it shows. Main reads it afresh before every action, and refuses one the agent's state doesn't allow:
  - **Working** offers **Stop turn**, which presses Esc once, only while Claude works, and stops a handoff under way. The button is disabled while the request is in flight.
  - **Waiting on you** (Herdr's `blocked`) disables the reply box and shows what the terminal shows, with keys to answer: 1, 2, 3, ↑, ↓, Enter and Esc. Main presses one key per request, only while the agent is blocked, and only from a fixed list: Esc, Enter, the arrows, Tab and 1 to 9.
  - **Idle** and **Done** allow everything.
  - **Herdr missing or not answering** leaves the session read only until it answers again. mboard looks for the `herdr` command again only after a minute, and asks Herdr for a session it doesn't run only every 10 seconds.
- **Hand off & clear, Compact and Clear,** each after asking, and only while Claude is idle or done. Nothing can be sent or run while a handoff is under way.
  - **Compact** and **Clear** type `/compact` and `/clear`.
  - **Hand off & clear** asks Claude for a handoff note as its whole reply. Once Claude has finished its turn, it types `/clear`. Once the pane runs a fresh session and it is idle, it sends that session the note with "carry on".
  - **A handoff is main's job, by pane.** It runs on its own clock whether or not the drawer shows it, so closing the drawer, hiding the window or following the pane to its fresh session doesn't lose the note. It reads the transcript with a reader of its own.
  - **The note is everything Claude writes after the ask**, found by the ask's text, not by its place in the conversation, so it works however long the session is. It is taken once Herdr has said Claude is working since the ask and idle again, or once Claude has stayed idle with the note for three seconds, after a turn too quick to see.
  - **Each step types at most once.** The handoff moves to its next stage before typing. Before `/clear` it checks the pane still runs the session that wrote the note; after it, only a session other than that one counts as the fresh one.
  - **It gives up, saying so,** when no note comes within five minutes, the session moves on first, Stop turn interrupts it, the pane doesn't start a fresh session within a minute of `/clear`, or Herdr refuses a step. It clears nothing unless the note was written.
- **The drawer follows the pane.** A clear gives the pane a new Claude Code session. When the pane's session changes, the drawer moves to the new session's conversation, in the same pane, even before the Agents view has seen the new session. The drawer is mounted afresh for each session, so a half-written reply to one is never sent to another.
- **The drawer works from the keyboard.** Focus moves to its title when it opens, Esc closes it, and focus goes back to the Chat button that opened it. The conversation is a log, which a screen reader reads out as lines arrive.
- **Only sessions in Herdr can be replied to.** A Claude app session, or a terminal outside Herdr, can be read but not replied to, and the drawer says so.
- **Logs never hold the text.** A failed Herdr command is logged by its command name, Herdr's error code, its exit status and the signal that ended it, never its arguments or its output, which could include the message.

## Consequences

- mboard can now type into the person's agents. It only does so for a message they wrote and sent, an answer key they pressed, or a command they confirmed, and only into the pane Herdr says runs that session.
- The conversation depends on Claude Code's transcript format, like the rest of the Agents view (ADR 0022), and replying depends on Herdr's CLI.
- Starting a new agent from mboard comes next, in its own change.
