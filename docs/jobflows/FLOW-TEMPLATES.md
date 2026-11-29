# Board templates in the flow editor (flow editor rework, step 4)

The owner, 2026-11-28: "all the templates for boards should go in job flow editing?? where it can be seen before
published as a board". Job Flows is now where a job board is started from a template: you see its board with a
start's steps before anything is made, then make the board and the flow together.

## Server (server/jobflows.js, owners and admins)

- `GET /api/job-flows/templates`: the job board templates (the trades), by family: `{ families: [{ key, name, about,
  trades: [{ key, name, icon }] }] }`.
- `GET /api/job-flows/templates/:trade?start=service|install|cleaning`: one template, previewed, with nothing made:
  `{ key, name, icon, singular, family, stages: [{ label, color }], fields: [{ key, name, type }], starts, suggested,
  start, steps }`. The steps are that start laid onto the template's phases (startSteps). An unknown start falls back
  to the suggested one; an unknown template is 404.
- `POST /api/job-flows/:id/copy { list?: { projectId, typeId } }`: a copy as a draft, onto another board's job list
  when list is given (the same list otherwise).
  - Steps keep only the phases that list has: a step moving jobs to a phase it hasn't got moves them nowhere.
  - Phase fields keep the phases and fields the list has.
  - A list that isn't a job list of this team is refused.

## The app

- **Jobs → Job Flows → From a board template:** pick a kind of work and a start. The template's board shows read only
  (`jbTplBoard`, using the `.fb-*` look): its phases as columns, the steps where their work is done, and each phase's
  worker card with its next step. Name the flow, then **Make the board and flow**: it makes the board (POST /projects
  template trades, named "<Trade> jobs") and the flow on it as a draft, and opens the board editor (step 2), where
  phases, steps and fields are all changed before publishing.
- **+ New flow with no job board yet** opens From a board template.
- **A flow's ⋯ → Copy onto another board…:** pick the board; the copy opens in the editor on that board.

## Tests

- tests/flow_templates.mjs (5518): the list, the preview (phases, fields, steps on phases, starts, fallbacks, nothing
  made), a flow made from it, copying onto another list (phases and phase fields kept where they exist), refusals.
- tests/flow_templates_ui.mjs (5519/9970): preview before making, making opens the editor on the new board, Copy onto
  another board.
