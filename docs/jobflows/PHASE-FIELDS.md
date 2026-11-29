# Fields per phase (flow editor rework, step 1)

The owner, 2026-11-28/29: an admin sets what the worker collects in each phase of a board ("Lead: year the house was
built, insurance info; Quote: how many windows, covering type"). Several flows share one board. A phase can collect
fields on every flow, and a flow can ask for more of its own. The worker's card in a phase shows what that phase
needs first.

## Two layers

- **Board fields** (every flow, and jobs on no flow): `t.phaseFields = { [stageChoiceId]: [{ id: fieldId, req }] }`
  on the job list. They are set with the schema op `setPhaseFields { typeId, stage: choiceId, fields: [{ id, req }] }`
  (up to 30 per phase, fields of this list, no duplicates; an empty list removes the phase). Only those who manage
  the project (its maker and admins: `canManage`) set them. Removing a field or a stage choice drops it from
  phaseFields.
- **Flow fields** (this flow only): `body.phases = { [stageLabel]: [{ key, req }] }` in the flow's draft and versions,
  cleaned like the steps (stage labels of the list, field keys of the list, up to 30 per phase). They go live when the
  flow is published, like every other flow change.
- **A field for one flow:** `addField` takes `onlyFlow: flowId` (a flow of this list in this workspace) and the field
  gets `f.flows = [flowId]`. The job card hides it on jobs on no flow or on another flow. Tables and the API still
  show it.

## Required: leaving a phase needs its required fields

A required field is filled before a job moves on from that phase. "Moves on" means forward past it to a later stage.
Moving back is always fine.

- **A person, the API or an automation moving the stage:** `stageGate` (the same gate that holds open steps) refuses a
  forward move while the phase the job leaves, or any phase it passes, has required fields empty. These are board
  fields, plus the flow fields when the job has an active run. The refusal is 409 and names the fields
  (`missing: [{ id, name, stage }]`). An owner or admin can move it anyway with a reason (`override`), which goes on
  the timeline.
- **A flow's run:** a step that moves the job to a new stage isn't met while the phase it leaves has required fields
  empty. The phase it leaves is the stage of the nearest earlier step that has one, or the list's first stage. The
  run shows "Still to fill in for Quote: …".
- **Not held:** moves that are the work happening (a customer accepting or signing, a visit done, and a trade job's
  quote moving it to Quoted when sent or to Approved when accepted: quoteMove sets the stage directly), as with
  open steps. The customer is never refused.
- **Jobs already past a phase** aren't moved back when a phase asks for more later. A step that's finished stays
  finished (the check is only for steps not finished yet), and stageGate only looks at forward moves.

## The card

- `runView` gives `phases` (the version's flow fields) and `flowId`, and the app takes the board fields from the
  list.
- On a job's Overview: when its current stage has phase fields, a box "<Stage>: what to fill in" comes first, with
  those fields (board ones, then the flow's), required ones marked and empty required ones flagged. Every other field
  follows under "More details", collapsed for members.
- With no phase fields the card is as it was.

## Setting them (step 1's editor; step 2 makes it the board-style editor)

The flow builder has "Fields per phase": each stage of the list, its fields with a Required toggle and an "every flow
/ this flow" tag, plus "+ Field" (pick one the list has, or make a new one for every flow or only this flow). Board
fields save at once, because they're the board's. Flow fields save with the draft.

## Tests

- tests/phase_fields.mjs (5509): setPhaseFields rules and permissions; flow phases cleaned and published; onlyFlow;
  stageGate refusal, override and moving back; the run waiting with its missing text; the field and choice removal
  clean-up; a member doesn't set phase fields.
- jobs_ui gets the builder's Fields per phase and the card's phase box.
