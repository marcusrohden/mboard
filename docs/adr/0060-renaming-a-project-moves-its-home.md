# 60. Renaming a project moves where its agents start

- Status: accepted (decided by Claude when the user asked it to fix what didn't make sense in the domain, 2026-12-15)
- Supersedes: ADR 0051's consequence that a renamed project keeps its home under the old name

## Context

A project renamed on the board took its colour along, through its project note, but its agents' folder and workspace stayed under the old name. The renamed project had neither. This is the same kind of surprise as projects without a workspace (ADR 0057).

## Decision

- **Once the board has renamed a project, main moves its home to the new name.** The match ignores case, as project names do.
- **Renaming onto a project that already has a home keeps that home.** The new name takes from the old home only what it lacks.
- **The old name is matched as the board matches it**: spaces run together, case ignored. A rename that only changes case leaves the home where it is, since homes are found without regard to case.
- **A failure to move the home doesn't undo the board's rename.** It is logged, and the home can be set again in Settings.

## Consequences

- Homes kept under names no project uses any more no longer pile up from renames.
- A board rename that stops partway moves no home. The home moves once the person renames the rest.
