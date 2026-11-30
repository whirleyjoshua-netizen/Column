# A board's job flow (2026-11-29)

The owner: "the job flow dictates whats on the boards tab, as far as the columns literal titles need to be what was
created in the job flow builder.. all this 'flow a job belong to' OR 'borrow flow from another board' is wrong and needs
to go … when switching the job flow from the job flow icon on the boards page.. the current page should switch (the
titles and flow of the columns) to what the job flow is created to be. if users want to use multiple job flows on
different boards they can always open new tabs of boards."

## The rules

- **Flows keep their own columns.** `body.columns` holds `[{ id, label, color }]` on the draft and on every version
  (`cleanColumns`, at most 30). A draft from before this change starts with its board's columns. Step stages and the
  flow's phase fields are checked against these names, not against the board's.
- **A board is on one flow at a time** (`p.flowId`). Its columns are that flow's.
- **Switching** (board ⚡ ▾ → a flow): `GET /job-flows/:id/use?projectId&typeId` says what would happen (the columns,
  which jobs move, the renames). `POST` does it. Owners and admins only; a draft or archived flow is refused.
  `PJ.setStages` (projects.js):
  - Each board column becomes the flow's column with the same id or, failing that, the same name. Its jobs stay and
    take the flow's name.
  - A job in a column the flow hasn't got goes to the flow's first column. No job is left without a column.
  - The stage field's default (where new jobs start) follows the same mapping.
  - Board phase fields keyed by column id are moved over. Renames go through `stageRenamed`, so running jobs' steps
    follow.
  - Nothing is copied: there's one flow, and every board on it shows its columns.
- **Publishing** a flow gives every board on it the flow's columns (`syncBoards`). That covers the boards switched to
  it and the board it's built on, when that board isn't on another flow. A board that is on no flow yet is put on this
  one.
- **The builder** edits the flow's columns: rename a phase, + Phase. Boards get the change when the flow is published.
  "Every flow" phase fields can only go on columns the board already has; "this flow" ones can go anywhere.
- **Renaming a column on the board itself** also renames it in the board's flow's draft, so the next publish keeps the
  new name.
- **Jobs on a switched board** start on its flow. `POST /jobs { flowId, list }` and `POST /jobs/:id/flow` accept a flow
  when the job's board is on it (`runsOn`). A member may read a flow that's on a board they can see.

## Gone

- The board menu's "Use a flow from another board" (it copied the flow onto the board).
- Job Flows ⋯ "Copy onto another board".
- The board menu showing only the flows built on that board. It now lists every flow of the team.

## Later (the owner's vision, not built yet)

- At sign-up, the team picks its trade and either picks a job flow or designs one. Its first board opens on that flow,
  or on a plain board if it picked none. See memory `onboarding-flow-pick`.

Tests: tests/flow_switch.mjs (5543, ci.sh) and tests/boards_flow_ui.mjs (5536/9806, run.sh).
