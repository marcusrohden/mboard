# mboard

## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage roles, each label string equal to its role name (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Asking the user

Always ask the user with the AskUserQuestion tool, never in prose. They answer from mboard's own chat drawer, which turns the tool's questions into cards (ADR 0032, ADR 0034, ADR 0040). Keep each question's text short, about two lines, and put detail in the options' descriptions, so the whole prompt fits in the terminal.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
