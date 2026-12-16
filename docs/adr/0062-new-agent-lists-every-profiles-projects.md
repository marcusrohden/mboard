# 62. New agent lists every profile's projects, and starts each under its own profile's config

- Status: accepted (asked for by the user, 2026-12-16)
- Qualifies: ADR 0052 (New agent on a project), ADR 0055's dividers, which ADR 0061 removed, and ADR 0061 (a profile is its agents' workspace)

## Context

ADR 0061 made each profile its agents' workspace and dropped New agent's workspace dividers, so New agent listed only the open board's projects. The person keeps April9 and Personal projects on separate boards. They wanted to start an agent on any of them from either board, with the Project list split by profile, as the old dividers did:

```
April9
  project 1
  project 2
Personal
  project 1
```

## Decision

- **New agent's Project list has a heading for each profile with projects**, in the profiles' order, with that profile's projects sorted by name under it. No project stays at the top, outside the headings. When only the active profile has projects, there are no headings, as before; another profile's projects always show under its name.
- **A profile's projects are those on its board, live and archived, plus those it keeps a home for that its board doesn't name.** The open board's come from the board already loaded. Every other profile's are read from its board folder each time New agent opens, through its own call, so neither Settings nor the Agents view reads other boards. The files are read as many at a time as the open board's are. A profile without a board folder, or whose board can't be read, lists only its kept homes, and the failure is logged.
- **An agent on another profile's project runs under that profile's Claude config, in that project's kept folder.** The start request names the project's profile by its id, the active one's too, so a profile switched to meanwhile can't take its place; `null` means the active profile, for an agent on no project and for callers that don't know the ids. Main checks the folder and config against that profile's settings, never the renderer's, and refuses another profile without a project, or one that is gone. New agent drops a project whose profile is no longer listed.
- **A project without a folder asks for one**, and Choose folder… keeps it in the project's own profile, not the active one. A profile that is gone is refused before the folder picker opens.
- **New agent names the config the agent will run under**, with the profile's name when it isn't the active one. When that profile has no Claude config mboard reads, it says to switch to that profile and choose one in Settings › Agent, since Settings only edits the active profile. Start stays off until then.
- **A change to a profile's agent start settings is worked out from the settings inside one read and write of `profiles.json`** (`ProfileStore.updateAgentStart` takes a function of the current settings), the active profile's when no id is given. So a change to a project's homes never lands on a profile switched to meanwhile, nor undoes another change made since. A change that changes nothing writes nothing.

## Consequences

- ADR 0061's "a project can no longer run under another profile's Claude config" still holds: a project always runs under its own profile's config, from whichever board it is started.
- The Agents view tags such an agent with the project's profile, since it runs under that profile's config (ADR 0061).
- Opening New agent reads every task file on the other profiles' boards, 32 at a time. That is fine for boards of a few hundred tasks, but it grows with their size. Spellings of a project that differ only in case on another board are each listed, as on the open board. If it gets slow, keep each profile's project names alongside its homes, or cache them by the files' fingerprints.
- Start agent on a task and Open agent are unchanged: they start for the active profile.
