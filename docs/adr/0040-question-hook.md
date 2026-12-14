# 40. A hook shows the questions Claude asks on its own

- Status: accepted (asked for by the user, 2026-12-14)
- Qualifies: ADR 0032 (a question's card is built from the transcript)

## Context

A question Claude asked showed in the chat as the raw terminal, not as a card. Claude Code (2.1.346) writes a question asked on its own to the transcript only once the person answers it. A question asked in the same message as another tool call reaches the transcript straight away, because that call's result is written first. Timing the transcript against the prompt showed it four times: the question entry landed within a few hundred milliseconds after the answer each time it was asked alone, and before the prompt each time it was batched. With no entry, the card had nothing to show, and main refused an answer from the chat.

## Decision

- **A `PreToolUse` hook on `AskUserQuestion` saves each question as Claude asks it.** Its command copies what Claude Code sends on stdin (the session, the tool call's id and its input) to a new private file, `q.XXXXXX`, in `asked-questions` in mboard's user data folder, and reads stdin to the end even when it can't save. It needs only a POSIX shell, sends nothing to stdout or stderr and always exits 0, so it can't block, change or slow a question. A marker word in the command, `mboard-question-hook`, marks it as mboard's.
- **mboard adds the hook only when the person asks.** While a session waits at a prompt and its profile's `settings.json` doesn't run the hook, the chat offers to set it up below the terminal and asks before changing anything. Setting up adds it to the settings of every Claude profile, keeping every other setting and hook, and replacing an earlier copy of mboard's own. A settings file that is a link is changed where it points, so profiles that share one get it once, and keeps its permissions. A file that isn't valid JSON, whose hooks aren't laid out as Claude Code expects, or a link to a file that isn't there, is left as it is, and the person is told which.
- **The chat shows the saved question while the transcript doesn't hold it.** Only while the session is blocked and its transcript has no open question does main read the session's latest saved question, and it counts only while the terminal shows it, by the rule of ADR 0034. It shows at the end of the conversation, as a card, and an answer is checked against it as against one from the transcript. Once the transcript holds that tool call, its own entry stands for it.
- **The inbox cleans up after itself.** A session waits on one question at a time, so its earlier saved questions are removed when its latest is read, as is one the transcript holds. Every hour, and when mboard starts, files older than a day are removed, whichever session saved them; the chat service runs this sweep and stops it when it closes. A file that still doesn't parse after ten seconds, or is too large to be a question, is removed too; one that doesn't parse yet is taken to be still being written. File ages are measured by the wall clock, which wrote them, not mboard's own clock. Each file is parsed once, and again only when its size or time changes, since the drawer reads the folder every second while a session waits at a prompt.
- **A profile whose settings mboard won't change reads as unreadable**, not off, so the drawer doesn't offer a set-up that would only fail. The set-up dialog says how long questions are kept and how to take the hook out again.

## Consequences

- Sessions started before the hook was added may need a restart to run it, though Claude Code usually picks up changes to its settings files.
- Settings that turn off the person's hooks, such as `disableAllHooks` or a managed `allowManagedHooksOnly`, keep the terminal showing.
- Sessions in Docker containers can't reach the inbox, so their questions still show as the terminal.
- Saved questions hold what Claude asked. They are readable only by the person, and kept no longer than a day while mboard runs. With mboard not running they pile up until it next starts.
- mboard can't take the hook out again. To remove it, delete the `PreToolUse` entry whose command holds `mboard-question-hook` from `settings.json`. Until then it keeps saving questions, even with mboard gone.
- Setting up reads and rewrites `settings.json` as two-space JSON, so a write Claude Code makes to it at that very moment could be lost, and a settings file kept in a dotfiles repository shows the whole file as changed.
- A copy of mboard run with its own user data folder (`MBOARD_USER_DATA`) points the hook at its own folder when set up, and the installed app then offers to set it up again.
- If Claude Code starts writing a question to the transcript as it is asked, the hook does no harm: the transcript's entry wins.
