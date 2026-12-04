# 21. Prompt tags are words the agent reads

- Status: accepted (asked for by the user, 2026-12-04)
- Qualifies: ADR 0011, for which tasks the agent gets and what it is told about each; ADR 0014, for what a saved prompt's text holds

## Context

The user wants to write prompts such as "filter all {Stale} items from {Acme} that are {Done}", dragging the board's words into the prompt instead of typing them. They asked for a tag for every column, every project, stale and not stale, and the due date, dragged into the prompt in the Open agent dialog.

Until now, the agent got only the tasks in the agent's columns (Settings, Done by default). Each task said its column only when there was more than one column, and said nothing about its age. So that example couldn't work: the agent would never see a stale task, and couldn't tell which ones were stale.

Two meanings were weighed:

- **Tags filter:** mboard hands the agent only the tasks that match the prompt's tags, as the header's filters do. That's exact and keeps the prompt short. But a tag in a sentence such as "skip {Acme}" would still select Acme.
- **Tags are words:** each tag becomes its word, and mboard gives the agent the facts the tags refer to, so the agent does the filtering. The prompt reads as written, negation included, but it's longer, and it relies on the agent reading the facts.

The user chose words.

## Decision

- **Syntax:** a tag is kept in the prompt's text as `{{<kind>:<value>}}`, with kind `column`, `project`, `age` or `due`. For example: `{{column:Done}}`, `{{project:Acme}}`, `{{age:Stale}}`, `{{due:Overdue}}`.
  - Only a known kind with a value of that kind is a tag. Kind and value match ignoring case.
  - Anything else in double braces, such as a template variable or JSON, stays text.
  - A project name holding `{` or `}` can't be a tag.
- **The tags:**
  - the five columns, from `COLUMNS`, so they would follow if columns ever became configurable
  - every project, live or archived, from A to Z
  - **Stale**: Needs a nudge, Stalling or Stale. It is amber or worse, as the Stale only filter judges it.
  - **Not stale**: On track only. A task in Done is neither.
  - the header's due choices other than Any: Overdue, Due today, Due this week and No due date
- **Kept as text:** the tags are part of the saved prompt's text. Versions, the diff, the 20,000-character limit and `agent-prompts.json` are unchanged. Saved versions are never rewritten (ADR 0014), so a project rename or merge leaves the old name in tags already saved. In the rendered view, a project tag naming no project on the board shows dashed.
- **What the agent gets:**
  - Each tag becomes its word, so the example reads "filter all Stale items from Acme that are Done".
  - After the `---` line, a list says what each tag in the prompt means in terms of the task facts, with today's dates. For example: "Overdue: a task with a Due date before 2026-12-04". Due this week runs from today to Sunday.
  - Every task now lists its **Column**, and its **Age**: its age tier and its working days since the last update.
- **Column tags widen the hand-over:** the agent gets the live tasks in the agent's columns, plus those in every column the prompt's column tags name. Age, due and project tags add nothing, so "{Stale}" with the agent's columns left at Done reaches no stale task. The dialog's header and its **Open agent** button follow the prompt as it is typed. Main works the columns out again from the saved text at launch.
- **Editor:**
  - The tags sit above the prompt, in four groups: Columns, Projects, Age and Due.
  - A tag is dragged with native HTML5 drag and drop, carrying its token as `text/plain`, so the textarea inserts it where it is dropped. dnd-kit, which moves cards on the board, isn't used for this.
  - Dragging text over the rendered prompt opens its source. A drag that leaves without dropping shows it rendered again.
  - Clicking a tag, or pressing Enter or Space on it, puts it in place of the last selection in the prompt, or at its end. A space is added where a word would touch it, and the caret goes after it. This is how keyboard users add tags.
  - The rendered prompt shows each tag as a chip holding its word (ADR 0016). The source shows the token. Tags in code stay as typed.

## Consequences

- A tag dropped by dragging goes in exactly as its token, with no spaces added. Clicking it adds them.
- Every agent prompt is a little longer: two more lines for each task. Prompts with many tags carry a legend too. Both count against the 256 KiB limit (ADR 0011).
- The agent can still misread the facts. The legend's concrete dates and tier names are there to keep that rare.
- A prompt's tags that name a renamed project carry the old name. Saving the prompt again with the new tag fixes that.
- An earlier version of mboard opening these prompts shows the tokens as typed, and hands them to the agent as they are.
