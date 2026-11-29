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

## The builder, simpler (2026-11-29, round 2)

The owner: everything above the steps was noise; the flow makes the board; billing belongs in Money; the templates should
live here and open in this format; a small title row with a library of icons; phase titles renamed here.

- **Title row** (`.jb-titlebar`): ← back, the icon (opens `iconLibrary`: emojis by kind of work, a search, or type your
  own), the name, the board as a chip (opens it), and Draft / vN live. Then **Phases & steps**. Gone from the page:
  "For the jobs on" (a flow's list is set when it's made), the Files stack (jobs have their chat and folder; the
  setting still works through the API), billing, default items (services fill a job's lines now) and due days. Who
  starts jobs moved down beside Save and Publish.
- **Phase titles** are edited on their columns (`.fb-colname`). It's the board's stage choice (ids kept), so the board
  shows it too. On the server, `stageRenamed` (jobflows.js, from projects.js updateField) makes every flow on that list,
  their versions and the steps of jobs running on them follow the new name. A step named after its phase takes the new
  name too.
- **Templates:** + New flow opens the gallery (`jbGallery`). It has every template: the trades by family, plus creative
  (agency client work, UGC content), business operations (team projects, sales deals, bids), software work, and start
  blank (jobs & installs, blank job board). Each card shows its phases; "On a board you already have" is the first card.
  A card opens `jbTplPage`: the board in the builder's look with a start's steps, a name, an icon and the start. **Use
  this template** makes the board and the flow as a draft, and the builder opens on it.
  - A template that isn't a trade is made with `POST /projects { template, flowList }`: just that list, made a job list
    (key `jobs`, a Customer field added, links dropped).
  - Its start is **One step per phase** (`phases`): one custom step per phase, moving the job to the next. Side phases
    (On hold, Lost…) are left out.
- **Billing:** flows saved by the builder have `billing: 'steps'`. A Send the quote step means quote first. Otherwise the
  team's setting decides: `ws.settings.jobBilling = { auto, dueDays }`, set in **Money → Brand & look → How jobs are
  billed** (`PATCH /workspace { jobBilling }`, owners and admins). Unset, it's automatic if one of the team's flows was.
  A flow's own billing, given through the API, still counts. Due days: the flow's own, else the team's.

Tests: tests/flow_builder2.mjs (5523); flow_templates_ui covers the gallery, the preview, the icon library, renaming a
phase and Money's billing; jobs_ui follows the new builder.
