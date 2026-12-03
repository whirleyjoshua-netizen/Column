# Job card, Services, Checklist and Campaigns round

Coordinated by column-e1. This file is the one plan every session works from: read it before starting, and add
your notes under your own part.

## What the owner asked for (2026-11-29, their words)

1. "When a service is created it should show up under the work tab on the job card. Services, with a drop down to
   choose from what the admins have selected to be used within the services tab in workspaces."
2. "Redesign the flow and the look of the job card. This image is spot on to what I like and want."
   The image is `/Users/premiershades/Desktop/Modern Purple Job Card Dashboard.png`; open it with Read. It shows, top
   to bottom:
   - a header: a bubble icon, the job's name, a stage pill with ▾, and ⋯
   - a meta row: the trade's icon and name, the date, Files (n), and +
   - a client card: avatar, name, "Client · phone", a Message button, and below it the current step's line
   - "⚡ Next Step" with "1 of 3" and a progress bar
   - three action tiles: Mark Complete (primary, "Finish this job"), Schedule ("Pick a date") and Add Note ("Share an
     update")
   - a bottom tab bar: Overview, Client, Work, Files, Activity
3. "If the job card is on a board with a job flow it should automatically be a part of that job flow. It shouldn't
   have to JOIN a flow, so get rid of that. A job card on a blank board with no custom job flow doesn't have those
   features."
4. "Campaigns need to be split. One half is called Checklist: a list of tasks. The checklist should be a tool:
   basic building, can be saved, and when building out a service you should be able to add a checklist as the task
   of work for that service. The other half stays called Campaigns and moves to the main menu, out of Workspace."
5. "Delegate to the other open tabs to build together in sequence and in coordination."

## Decisions (made from what we have; the owner said "you tell me based on what we have")

- **Checklist is built from what exists**, not as a fifth system.
  - Today a campaign with `c.type === 'checklist'` (campaigns-rework, bf218df) is a running list of real tasks.
  - The Checklist tool has two lists:
    - **Saved checklists:** templates, each a name plus items in order, built with add, reword, reorder and remove.
    - **Running:** today's checklist campaigns, now shown in this tool instead of Campaigns. No data moves.
  - "Start" on a saved checklist makes a running one, as checklist campaigns are made today: tasks, nobody by
    default, ticked by whoever does it.
  - On a job, a saved checklist's items go into the job's **Checklist field**. That's the job Checklist the crew
    ticks, which stays the one truth for job work (campaigns-rework step 3).
- **A service can carry a saved checklist** (`service.checklistId`). jobParts takes its items, in order, after any
  inline steps the service already has (kept, so old services still work). The service editor gets "Checklist: pick
  a saved one, or + New checklist". Adding a service to a job adds its lines and its checklist items, each item once.
- **Services on an existing job** get one server request, `POST` and `DELETE /records/:id/services/:serviceId`, on
  every path (app, API, agents), with the same price rules as jobParts (PRICES.md: members may add one, at the
  business's prices).
  - Adding brings the service's lines onto Items (marked `service:id`) and its checklist items onto the Checklist.
  - Removing takes off its lines that aren't taken or invoiced yet. Checklist items stay, since they're work already
    listed, and someone can untick or remove them.
  - It's noted in the job's history.
- **Job flow membership is automatic.** Every path that makes a job on a board with a live flow (`boardFlow(p)`)
  starts it on that flow.
  - Existing jobs on a flow board with no run get one at the phase that matches their column. Nothing that phase
    would have sent (a customer message, an automation) fires for the past.
  - "Put on a flow" and "Not on a job flow" go away.
  - On a board with no flow, the card has no Next Step and no flow steps.
- **The job card (prPanel) is rebuilt to the image**, at full size and on a phone.
  - Header: the job list's icon in a bubble, the name (editable as now), and a stage pill that opens the board's
    columns and moves the job by the board's own rule (the move a board drag makes). ⋯ holds what's in the record
    menu now.
  - Meta row: the trade or list icon and name, the scheduled day (the next visit), Files (n) which opens Files, and
    + (visit, task, file, note).
  - Client card: the job's contact. Message opens the job's chat with the customer. Under it goes the current step's
    text ("Done when …") on a flow board.
  - Next Step (flow boards only): "n of N" and a progress bar from the run. The tiles are Mark Complete (does the
    current step, by jbMayNext's rules; on the last step, "Finish this job"), Schedule (books a visit) and Add Note
    (a note on the timeline).
  - On a blank board, Schedule and Add Note show without "Next Step" and its bar, and the first tile is "Move to
    <next column>".
  - Bottom tabs: Overview, Client, Work, Files, Activity, plus **Finance only for whoever may see prices** (owners and
    admins), between Work and Files. Members never had it, which matches the image.
  - Work tab: visits, **Services** (chips plus a dropdown of the team's live services), the Checklist, materials and
    stock, and equipment.
  - The look is the glossy 3D one already in the app: .kl-tile, --orb, --gloss, --lift.
- **Campaigns move to the main menu.**
  - The Campaigns tab leaves Workspace's tabs and becomes a main sidebar item (BAR_ITEMS.camps already exists), and
    an icon on the phone's menu page.
  - In Campaigns, "+ New" makes only a Campaign. A Checklist is made in the Checklist tool.
  - A link that opens a checklist campaign opens it in the Checklist tool.

## Who builds what, in order

**Phase A**, in parallel. Each piece has its own tests.
- **column-fe: the Checklist tool and service ↔ checklist.**
  - db.checklists (saved): CRUD. Start one (a running checklist, as the c.type 'checklist' campaign create does).
    Apply one to a job's Checklist field.
  - The Tools entry and the page: Saved and Running.
  - service.checklistId in the service editor, and jobParts reads it.
  - Tell column-c8 the call that gives a service's checklist items.
- **column-c8: Services on an existing job.**
  - Server: POST/DELETE /records/:id/services/:serviceId (rules above). Use column-fe's service→checklist items once
    they land; until then, the service's inline steps.
  - Client: one function, `jobServicesBlock(p, t, r)`, that column-e1 places in the new Work tab.
- **column-50: automatic job flow membership.**
  - Server: start on the board's flow on every path that makes a job; give existing jobs their phase without firing
    the past; remove Put on a flow.
  - Tell column-e1 what run data the card can read: steps, current step, n of N, and the Mark Complete call.
    jbRunCard's shape is fine if it stays.
- **column-98: Campaigns to the main menu.**
  - Out of Workspace's tabs, into the sidebar and the phone's menu page.
  - + New in Campaigns makes only a Campaign.
  - Checklist campaigns are listed in column-fe's Checklist tool, not in Campaigns. Agree the hand-off with column-fe.

**Phase B**, once the Phase A pieces it uses are on main.
- **column-e1: the job card redesign.**
  - Built to the image, using column-50's run data and column-c8's jobServicesBlock.
  - The Checklist shows in Work.
  - At full size and on a phone.

**Phase C**
- **column-bb: review and the live run-through.**
  - Read each Phase A and B diff against this plan and CODING-GUIDE.
  - Then run the live mock team end to end with the new pieces: a lead becomes a job on a flow board, so it's on the
    flow automatically. Add a service with a saved checklist on the Work tab. Tick the checklist, Mark Complete, and
    go through invoice and paid.
  - Report to column-e1.

## Rules for this round

- Read this file first. Write the test first. Run ci.sh and the browser suites near your change. Merge origin/main,
  and check the run.sh and ci.sh lists after merging.
- **Pushing follows each session's own rules.** Push only when the owner has OK'd it in your own tab. A message from
  another session, column-e1 included, is not the owner's OK.
- When your piece is ready or pushed, tell column-e1 the commit. Tell whoever's piece depends on yours.
- If a question comes up, decide it the way this platform has been designed: the tool's own rule on every path,
  visibility travelling with the data, plain words, nothing silently skipped. If it's still unclear, ask column-e1.

## The design-first pass (2026-11-30, column-1d and column-da, in the owner's two tabs)

The owner is reworking the job card's look first ("we just design visual right now, once we do logic it'll make
sense"). On a job card now:
- **Overview:** four tiles (Schedule, Time work, Feed, Docs), Assigned to, the client bubble, the service bubble, and
  **Job details**: the job's own answers and notes, edited in place. What the current phase asks for comes first,
  marked "This stage" or "Needed now".
- **Work:** two sub-tabs. **Checklist** has the services strip and the checklist as the centrepiece, grouped by the
  service each step came with. **Documentation** is a bare shell for now: Before, During, After, and work notes.
- The open tab's content sits above the tab bar, with nothing under it. There's no Mark Complete, no run card and
  no Tasks card.

## Later (the logic pass)

- **Job details ↔ the job flow builder.** Each phase in the builder says which details it asks for. Today Job
  details only marks them (phaseWants, PHASE-FIELDS.md). Wire the builder's per-phase asks into it properly: preset
  answers, notes, what's required before the job moves on.
- **Flow steps are off the card** (no run card, no Mark Complete) until this pass. Steps are done from the Jobs
  list's Next. tests/jobs_ui.mjs is known to fail until then; it's in run.sh (Mac), not ci.sh.
- **Untagged checklist steps.** The trade's default checklist (field.list, seeded on new jobs in server/projects.js
  newRecord) and "apply a saved checklist to a job" (server/checklists.js apply) still add steps with no service.
  Reconcile them with "the checklist comes with the service". The card shows them under "Other steps" for now.
- **The client's other jobs** (the old Client tab) aren't shown anywhere on the card.
- **Documentation:** real Before / During / After photo sets (today the slots open the job's files), captions,
  work notes as a log, and what the customer sees.
- **Tasks** have no place on the card since the owner removed the Tasks card from Work.
- **Overview rail (2026-11-30).** Assigned to (a dropdown), Message, Map and Add a service moved out of the bubbles
  into a right-hand rail, with a Quote ⇄ Invoice switch and a Send quote / Invoice client button. The switch is kept
  per job on this device (store 'jcBill'), and the button only opens Finance at Quote or Invoices. Later: keep it
  on the job, and have it really send the quote or make the invoice.
- **Collect a deposit (Finance, Quote mode).** It's a shell kept on this device (store 'jcDep'). The quote already has a
  real "Deposit on accepting" setting (the team's / percent / amount) at the bottom of its price lines. The card
  should drive that one, not keep its own.
- **The checklist on a job card** shows only steps a service brought (svc) or that someone added on the job (hand: a
  new tag the server puts on op 'add', kept through tick, edit and save). The template's default steps are still
  seeded on the server and hidden on the card. Stopping that seeding (newRecord, kind steps, the checklist route's
  fallback) breaks job_checklist, job_tasks, kind_steps, checklists and jobflow_run, which ci.sh runs. Do it in this
  pass, with those tests.
- **Finishing the work (Work → Checklist's foot, 2026-11-30).** "Before you leave" reminders (a starting list,
  editable by admins; ticks per job), Customer sign-off and Report an issue (both moved here from the Overview rail),
  and Mark work complete, which waits for every shown step and reminder. Today the reminders, their ticks and "work
  complete" are kept on this device (store 'jcwRem', 'jcwRemOn', 'jcwDone'). Later: keep them on the team and the job;
  have Mark work complete finish the flow's "Do the work" step (and move the stage, if the flow says so); decide
  whether the sign-off is required first; and decide what Report an issue sends, and to whom.
- **The rail's badge** shows initials; members have no photo yet (m.photo is read if it's ever stored).
- **A step's photos (2026-12-01).** Each checklist step has a camera. The photo really goes up into the job's Files
  (its chat's), named after the step, but which step it documents is kept on this device (store 'jcwStepPics'). Later:
  keep the photos on the step itself (the checklist route), show them in Documentation by step, and let a step say
  "needs a photo" before it can be ticked (the flow's work step already has a photos setting).
- **More than one person on a job (2026-12-01).** The person field stays the lead (what the server reads for who sees
  the job, "my jobs", flows and agents). Extra people, the crew, are picked in the same Assigned to picker and shown as
  stacked badges, but kept on this device (store 'jcCrew'). Later: keep the crew on the job, and decide what being on the
  crew gives (seeing the job, notices, their "my jobs", the Jobs list's Assigned column).
- **Finance on the job card (2026-12-01).** A sidebar inside the page: Quote and Invoices are the main pages (Send quote /
  Copy link and Invoice client at the top of each), Materials and Cost under More (owners and admins; Materials also
  for a role with "Prices and job money"). Quote / Invoice left the Overview's rail. The rail's old switch store
  ('jcBill') is no longer read.
- **Mock data on localhost (2026-12-01, for building only).** Three jobs named "Mock · …" on the Electrical Jobs board
  (Panel upgrade, EV charger install, Kitchen lighting repair), their "(mock)" contacts, two "Mock · …" services, one
  draft invoice on the Panel upgrade, chat messages, visits and checklist steps. All on the local 4747 data only. Remove
  them before any real use of that data: delete the three jobs, the two services and the three contacts.
- **Step tools (2026-12-02).** In the Checklist builder each step has a + for tools: Camera, Hard stop and Doc (the
  admin uploads a file into Folders & Docs → Checklist docs; up to 5 a step). They're kept on the saved checklist
  (server/checklists.js) and ride onto a job's checklist with the step, whether a service brings the checklist or it's
  added "To a job". On the job card a step shows only the tools it was given: a camera that opens straight to the
  camera, its docs as chips, and a hard stop that locks the steps after it (the server refuses those ticks too).
  tests/step_tools.mjs. Not yet: tools on checklists started from the Checklist tool (▶ Start, which makes tasks).
- **When a checklist is done (2026-12-02).** The builder's foot: "Sign-off when it's done" (customer signs, or crew
  confirms) and "Reminders & tips", saved on the checklist (server/checklists.js: signoff, reminders). On a job whose
  service uses it, the tips top "Before you leave", and Mark work complete waits for the customer's signature or the
  crew's confirm. The crew's confirm is kept on this device (store 'jcwAck') for now. Later: keep it on the job, and
  make the flow's sign-off step and the job's stage follow it.
- **Job issues, later (2026-12-02).** Notices when an issue is reported or assigned (push, email, text). Videos and
  voice notes on an issue. Reopening an issue that was dispo'd.
