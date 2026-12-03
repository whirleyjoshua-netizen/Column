# Job Issues Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Report an issue real. Issues live on the job record and run Open → Assigned → Resolved → Dispo'd. A
stop-work issue locks its steps and everything after them, enforced on the server. Each job shows its issues on Work →
Issues, and a Workspace → Jobs → Issues tab lists them across jobs.

**Architecture:** Issues are stored on the job record (`rec.issues`) in server/projects.js, so visibility, save and
broadcast come with the record. A shared `stepLocked()` check covers Hard stop and blocking issues on every checklist
write path. The client adds a report sheet, a third Work sub-tab and a Jobs tab, all in client/app.js and
client/style.css.

**Tech Stack:** Node 24 server (plain `node:http` router in server/projects.js), plain-JS client (`h()` DOM helper,
`renderProjects()`), tests as standalone `.mjs` scripts that spawn the server.

**Spec:** `docs/superpowers/specs/2026-12-02-job-issues-design.md`. Read it first; this plan argues from it.

## Global Constraints

- Follow docs/CODING-GUIDE.md's checklist on every change. Outside text is data. Text goes into pages as text (never
  `html:` with user text). Cap what costs.
- Caps: 200 issues per job. 10 photos per issue. `text`, `resolveNote` and `dispoNote` ≤ 1000 chars (`cleanText`).
- `kind` ∈ `parts | extra | damage | safety | customer | other`. `stage` ∈ `open | assigned | resolved | dispod`.
  `dispo` ∈ `fixed | use_as_is | change_order | return_visit | declined | vendor`.
- Dispo labels: Fixed on site · Use as is · Extra work / change order · Return visit · Customer declined · Vendor /
  warranty.
- Change-order line text: `Extra work: <issue text>`, qty 1, price 0. Never "Issue #n" on anything the customer sees.
- The lock message: `Issue #<n> is stopping work from “<step text>”. It opens again once it’s dispo’d.` (whole job:
  `Issue #<n> is stopping work on this job. It opens again once it’s dispo’d.`)
- Tests first: write the test, see it fail on the old code, then build.
- **Shared files.** column-99 (another Claude tab) edits client/app.js, client/style.css and server/*.js too. Before
  each task, send it `editing <area>`; after, send `done <area>`. Re-read a file right before each edit. Never copy a
  shared file out and back.
- **No commits or pushes without the owner's OK.** main has other sessions' uncommitted work. Each task ends with a
  "checkpoint" (the tests pass, column-99 is told), not a commit. When the owner OKs a commit, stage only this plan's
  files and hunks.
- The live 4747 server runs in the owner's PowerShell window. Don't restart it without the owner's OK. Tests use their
  own port and data folder.

## Review Focus

1. **A member who can't see a job** must get nothing about its issues: 404 on `/records/:id/issues` and no rows from
   `GET /issues`. → Task 1 test `issues: a member off the job sees none`.
2. **Ticking a locked step through a whole-record PATCH** (`values: { [checkF]: { items: [...done:true] } }`) must be
   refused with 409, not just through `/checklist`. → Task 3 test `lock: PATCH can't tick past a blocking issue`.
3. **A stop-work issue whose steps were later removed** from the checklist locks the whole job, not nothing. → Task 3
   test `lock: an issue whose steps are all gone locks the whole job`.
4. **Change order when the job has an invoice** (requote refuses with 409): the dispo must still succeed, with no line
   made and a `note` telling the office to bill it on the invoice. → Task 4 test `dispo: change order with an invoice
   still closes, with a note`.
5. **Location denied or slow on a phone**: the report still saves with `loc: null` within 10 seconds. → Task 5 step
   (`navigator.geolocation` stub in the browser test).

---

### Task 1: Server — report and read issues

**Files:**
- Modify: `server/projects.js` (record sub-routes beside `c === 'log'` ~2168; `publicRecord`; the `route()` head for
  `GET /issues`)
- Create: `tests/job_issues.mjs` (port **5681**, data dir `dk/job_issues`, modelled on `tests/step_tools.mjs`: an owner
  creates the workspace, `POST /projects { template: 'trades', trades: ['hvac'] }`, and members join with the invite
  code as in `tests/job_tasks.mjs:40`)
- Modify: `tests/ci.sh:15` (add `job_issues` to the list)

**Interfaces:**
- Produces:
  - `POST /api/records/:id/issues` `{ kind, text, steps: [stepId], stop: bool, photos: [itemId], loc: {lat,lng,acc}|null }`
    → `200 { issue, record }`
  - `GET /api/records/:id/issues` → `200 Issue[]` (newest first)
  - `GET /api/issues?stage=open|assigned|resolved|dispod&mine=1` → `200 [{ ...Issue, recordId, projectId, job: name }]`
  - `publicRecord(rec)` includes `issues` (so broadcasts carry them)
  - `newIssueNo(rec) → number` (max existing `n` + 1)
  - Activity: `logTo(rec, { kind: 'issue', note, issueId, by, memberId })`

- [ ] **Step 1: Write the failing tests** in `tests/job_issues.mjs`:
  - `report: a tech on the job reports a stop-work issue on two steps` → 200, `issue.n === 1`, `stage === 'open'`,
    `stop === true`, `steps` equals the two ids, `by` is the tech's name, `at` within 5s of now.
  - `report: unknown kind, empty text, unknown step ids and other people's photos are refused or dropped` → kind `'x'`
    → 400; text `''` → 400; an unknown step id is dropped; a photo id from another workspace is dropped.
  - `report: the 201st issue is refused` (loop 200, then 400).
  - `report: loc is kept only when lat/lng are finite numbers` (`{lat:'a'}` → `loc === null`).
  - `issues: a member off the job sees none` → member not on the job: `GET /records/:id/issues` 404 (or 403, whatever
    `seesJob` gives today), `GET /issues` has no row for it.
  - `issues: the job's log has "reported issue #1"` → `GET /records/:id/log` has an entry `kind === 'issue'`.
  - `issues: GET /issues?stage=open lists it with its job's name`.
- [ ] **Step 2: Run** `node tests/job_issues.mjs .` → FAIL (404 on the new routes).
- [ ] **Step 3: Implement the routes.** Report: whoever may tick the job's steps (the same check as the tick route,
  ~2047: `mayEditJob(...) || visitorsOf(rec.id)?.has(auth.memberId)`); only `isJobT(t)` records. Photos are kept only if
  `db.items[id]?.wsId === ws.id`. Read: `seesJob`. `GET /issues` walks `db.records` the way `records/for-contact` does
  (~1755: `sees(p)` + `seesJob`). `mine=1` filters `assignee === auth.memberId`. Broadcast the record and `save()`.
- [ ] **Step 4: Run** `node tests/job_issues.mjs .` → all PASS. Also run `node tests/step_tools.mjs .` and
  `node tests/job_tasks.mjs .`; they must not lose any check they passed before (job_tasks' db.json-after-kill check
  fails on Windows already).
- [ ] **Step 5: Checkpoint.** Send column-99 `done issues server: report/read`.

### Task 2: Server — assign, resolve, dispo, edit

**Files:**
- Modify: `server/projects.js` (beside Task 1's routes)
- Test: `tests/job_issues.mjs`

**Interfaces:**
- Consumes: Task 1's issue shape and routes.
- Produces: `PATCH /api/records/:id/issues/:iid` with
  - `{ op: 'assign', assignee: memberId }` (admins; the assignee must pass `seesJob`) → stage `assigned`
  - `{ op: 'resolve', note? }` (assignee or admin; admin may resolve from `open`) → `resolved`
  - `{ op: 'dispo', dispo, note }` (admins; note required; from `open`/`assigned`, the server stamps the resolve too)
    → `dispod`
  - `{ op: 'edit', text?, kind?, steps?, photos? }` (reporter or admin, not after `dispod`)
  - Each returns `200 { issue, record }` and logs one `kind: 'issue'` line.

- [ ] **Step 1: Write the failing tests:**
  - `roles: a member can't assign or dispo; an admin can` (403 / 200).
  - `assign: someone who can't see the job can't be the assignee` → 400.
  - `resolve: the assignee resolves; another member can't` → 200 / 403.
  - `dispo: needs a note and a known dispo` → 400 without a note; 400 for `'scrap'`.
  - `dispo: an admin can dispo straight from open; resolvedAt and dispoAt are both stamped`.
  - `nothing moves backward: dispo'd can't be assigned or edited` → 409.
  - `activity: assign, resolve and dispo each add one issue line`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** the four ops. Admin is `amAdminOf(ws, auth)` or whatever the tick route's neighbours use
  for owner/admin (match `mayEditJob`'s admin test). `change_order` and `return_visit` dispos just record here; Task 4
  adds their effects.
- [ ] **Step 4: Run** `node tests/job_issues.mjs .` → all PASS.
- [ ] **Step 5: Checkpoint.** `done issues server: lifecycle`.

### Task 3: Server — the stop-work lock on every path, and the flow gate

**Files:**
- Modify: `server/projects.js`: the tick route's Hard stop line (~2064); the `applyValues` `case 'checklist'` (~1269)
- Modify: `server/jobflows.js`: `case 'work'` (~427)
- Test: `tests/job_issues.mjs`, `tests/step_tools.mjs` (add one Hard stop PATCH check; tell column-99, its owner)

**Interfaces:**
- Produces: `stepLocked(rec, items, i) → null | string` in server/projects.js. Returns the refusal message for ticking
  `items[i]`, or null. Order of checks: Hard stop (an earlier unticked, needed step with `tools` incl. `'stop'`, message
  unchanged), then blocking issues (`stop && stage !== 'dispod'`). An issue's lock starts at the earliest of its steps
  still on the checklist (by index). If none of its steps remain, or `steps` is empty, it locks every step.
- Produces: `openIssues(rec) → Issue[]` (not dispo'd), exported to jobflows.js the way other helpers are shared.

- [ ] **Step 1: Write the failing tests:**
  - `lock: a stop-work issue on step 2 blocks ticking steps 2 and 3, not 1` (POST `/checklist`, 409 with the exact
    message from Global Constraints).
  - `lock: a whole-job stop-work issue blocks every step`.
  - `lock: a keep-working issue blocks nothing`.
  - `lock: dispo opens the work again` → tick → 200.
  - `lock: PATCH can't tick past a blocking issue` → `PATCH /records/:id { values: { [checkF]: { items } } }` with the
    locked step `done: true` → 409, and the record's step is still not done.
  - `lock: an issue whose steps are all gone locks the whole job` (remove its step via `op: 'remove'`, then step 1 → 409).
  - `lock: unticking is never blocked`.
  - In step_tools.mjs: `a step after an unticked hard stop can't be ticked by PATCH either` → 409.
  - `flow: the work step isn't met while an issue is open` (start a flow on the job, tick all steps, an open
    keep-working issue → the run's work step is not done; dispo → done). Use the flow setup from
    `tests/job_tasks.mjs`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `stepLocked` and call it from the tick route (replacing the inline Hard stop line) and from
  `applyValues`' checklist case for each item that goes from not done to done (throw `bad(msg)` with status 409;
  check that `bad` supports a status, or add one). In jobflows `case 'work'`, `ticked && photos && !openIssues(rec).length`.
- [ ] **Step 4: Run** `node tests/job_issues.mjs .`, `node tests/step_tools.mjs .`, `node tests/job_tasks.mjs .`,
  `node tests/job_checklist.mjs .` → PASS (apart from the known Windows db.json check).
- [ ] **Step 5: Checkpoint.** `done issues server: lock` (tell column-99 Hard stop now also holds on PATCH/API/agents).

### Task 4: Server — change-order effect

**Files:**
- Modify: `server/projects.js` (the `dispo` op), `server/jobflows.js` (export the requote steps as a function if they
  only exist inside the route at ~1507)
- Test: `tests/job_issues.mjs`

**Interfaces:**
- Consumes: the job's line items field (`type: 'items'`), `quoteLocked(t, rec, before)` (~2439), the requote logic
  (jobflows.js ~1507).
- Produces: `requoteJob(ws, rec, auth) → { ok: true } | { error, status }` in jobflows.js (the route calls it too, so
  there's one rule). The `dispo` op with `change_order` returns `{ issue, record, note? }`, and `issue.links` gets
  `{ quoteLineId, quoteId? }`.

- [ ] **Step 1: Write the failing tests:**
  - `dispo: change order on a draft quote adds "Extra work: <text>", qty 1, price 0`.
  - `dispo: change order on an accepted quote starts a new quote and adds the line there; the accepted answer goes to
    the timeline` (accept via the existing quote accept path used in `tests/job_quote.mjs`).
  - `dispo: change order with an invoice still closes, with a note` → 200, `stage === 'dispod'`, no line,
    `note` mentions the invoice.
  - `dispo: no "Issue #" text reaches the quote` (scan the record's items field).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Draft quote (not sent, not locked): add the line through `applyValues` on the items field.
  Otherwise call `requoteJob`, then add the line. If `requoteJob` returns an error, finish the dispo without a line and
  return `note: 'This job has an invoice, so add the extra work to the invoice.'` (or the requote error's text).
  `return_visit` stays record-only on the server (the client opens booking).
- [ ] **Step 4: Run** `node tests/job_issues.mjs .`, `node tests/job_quote.mjs .` → PASS.
- [ ] **Step 5: Checkpoint.** `done issues server: change order`.

### Task 5: Client — the report sheet

**Files:**
- Modify: `client/app.js`: `jcIssueBtn` (~19917); the checklist row ⋯ menu in `jcwChecklist` (~19543); a new
  `jcIssueSheet(p, t, r, { steps })`
- Modify: `client/style.css` (append a `.jci-*` block at the end)

**Interfaces:**
- Consumes: Task 1's `POST /records/:id/issues`; `uploadFile(file, await jcJobDest(r))` (as in `jcwStepCam`);
  `sheetOrPage` or the card page pattern of `jcSignPage`.
- Produces: `jcIssueSheet(p, t, r, { steps = [] } = {})`. On a wide screen it renders as the card's own page in
  `.jc-main` (set `PR.jcIssue = r.id`, like `PR.jcSign`); on a phone, a sheet. `data-act` hooks for tests: `jci-kind`,
  `jci-text`, `jci-where`, `jci-step`, `jci-photo`, `jci-stop`, `jci-keep`, `jci-send`.

- [ ] **Step 1: Build the sheet** to the spec's sketch: kind chips, text, Whole job / steps (the job's checklist steps
  as checkboxes; `steps` pre-ticked), photos (≤ 10, uploaded as picked), the two big buttons Stop work / Keep working
  (one must be picked), and a footer line "📍 Location added · <time> · <you>", or "Location off" if denied.
  `navigator.geolocation.getCurrentPosition` starts when the sheet opens, with `{ timeout: 10000, maximumAge: 60000 }`.
  Report it sends whatever `loc` is ready (or null). Success: toast "Issue #<n> reported", back to Work → Issues.
  A 4xx shows the server's error.
- [ ] **Step 2: Wire it.** `jcIssueBtn` opens it with the whole job. Each checklist row's ⋯ menu gets "Report an
  issue", which opens it with that step pre-ticked. A new stop-work issue clears `PR.jcwDone[r.id]` (store `jcwDone`).
- [ ] **Step 3: Check in the browser** on http://localhost:4747 once the owner has restarted 4747 with Tasks 1–4.
  Report a stop-work issue on a step from its ⋯, then a whole-job one from the finish column, desktop and at 390px wide.
  Deny location once and confirm it still saves.
- [ ] **Step 4: Checkpoint.** `done issues client: report sheet`.

### Task 6: Client — Work → Issues, step flags and locks, Mark work complete

**Files:**
- Modify: `client/app.js`: `jcWork` (~19436: the sub-tab list and `sub`), `jcwChecklist` rows, `jcwFinish` (~19494),
  `ACT_IC` (the activity icon map), the `headX` lift (unchanged, but check that it still finds `.jcw-seg`)
- Modify: `client/style.css` (`.jci-*` block)

**Interfaces:**
- Consumes: `r.issues` (from Task 1's `publicRecord`); Task 2's PATCH ops; Task 5's `jcIssueSheet`.
- Produces: `jcwIssues(p, t, r) → Node[]` and `jcIssueDetail(p, t, r, issue)`; `PR.jcwSub` accepts `'issues'`;
  `issueLockOf(r, items) → Map<stepId, issue>`, the client mirror of `stepLocked` for display only.

- [ ] **Step 1: Sub-tab.** `[['list','Checklist'],['docs','Documentation'],['issues','Issues']]`. The Issues button
  shows the not-dispo'd count; with any blocking one, add class `alert` (red badge).
- [ ] **Step 2: `jcwIssues`.** Open (not dispo'd) then Closed groups, newest first. Each row: ⛔ or 📝, `#n`, the kind
  label, text (as text), steps (names, or "Whole job"), who · when, stage chip, assignee. A "+ Report an issue" button
  at the top. A tap opens `jcIssueDetail`: photos (open with `openPreview`), a map link
  `https://maps.google.com/?q=<lat>,<lng>` if `loc` (no personal data in the URL beyond the coordinates the user chose
  to record), the issue's activity lines, and the role's buttons (Assign via `pickPop`, Resolve, Dispo).
- [ ] **Step 3: Rows.** A step with a not-dispo'd issue gets a small flag with `#n`. A step locked by a blocking issue
  renders locked like Hard stop's locked rows, with the title "Issue #n is stopping work". Ticking it anyway shows the
  server's 409 message as a toast.
- [ ] **Step 4: Mark work complete** is disabled while any issue is not dispo'd, with the sub-line
  "<k> issue(s) to dispo".
- [ ] **Step 5: Activity.** Add `ACT_IC.issue` (the flag icon `JCR_IC_ISSUE`). Timeline lines read from the log `note`.
- [ ] **Step 6: Check in the browser** (desktop and 390px): badge counts, flags, a locked step's toast, the Mark work
  complete gate, Activity lines.
- [ ] **Step 7: Checkpoint.** `done issues client: work tab`.

### Task 7: Client — Workspace → Jobs → Issues tab, assign and dispo

**Files:**
- Modify: `client/app.js`: `jbTabs()` (~22457), `jobsTool()` (~22465), new `jbIssues()`, `jcDispoPop(anchor, r, issue)`
- Modify: `client/style.css` (`.jbi-*` block at the end)

**Interfaces:**
- Consumes: Task 1's `GET /issues`; Task 2's PATCH; `pickPop(anchor, { title, placeholder, groups, foot })`
  (column-99's shared dropdown); the job's visit booking (`prVisits` / the existing "book a visit" call).
- Produces: `JB.tab === 'issues'`; `JB.issueStage` (store `jbIssueStage`, default `'open'`); `JB.issueMine` (bool).

- [ ] **Step 1: Tab.** `['issues', 'Issues']` after Map, for everyone.
- [ ] **Step 2: `jbIssues()`.** A segmented control Open · Assigned · Resolved · Dispo'd with counts, plus a "Mine"
  toggle. Rows as in the spec's sketch: mark, `#n`, job name, steps or "whole job", text, who · ago, then an Assign ▾
  button (admins) or the assignee's name. Refetch on a `record` broadcast for a job in the list (debounced, like
  `jbSoon`). A tap on the job name opens its card on Work → Issues (`PR.jcwSub = 'issues'`).
- [ ] **Step 3: Assign** uses `pickPop` with the workspace members who can see the job (members with access; the
  server re-checks).
- [ ] **Step 4: Dispo** (`jcDispoPop`, shared by the Issues tab and the job card): the six labels as choices, a
  required note, and Dispo. After `change_order`, toast the server's `note` if any, else "Added to a draft quote". After
  `return_visit`, open the job's visit booking with the issue text as the visit note; save its id with
  `PATCH … { op: 'edit' }`, or skip it if the server doesn't take `links` on edit (the dispo already stands).
- [ ] **Step 5: Check in the browser** as the owner (http://localhost:4747) and as a member
  (http://crew.localhost:4747, sign-ins in `server/data/MOCK-ACCOUNTS.md`): the member sees only their jobs' issues and
  no Assign or Dispo.
- [ ] **Step 6: Checkpoint.** `done issues client: jobs tab`.

### Task 8: Browser test and wrap-up

**Files:**
- Create: `tests/job_issues_ui.mjs` (Mac `run.sh` only, like `tests/jobcard_ui.mjs`; port **5682**)
- Modify: `tests/run.sh` (add it), `docs/plans/JOBCARD-ROUND.md` (Later: issue notifications; issue videos and voice
  notes; reopening a dispo'd issue)

- [ ] **Step 1: Write the UI test** (it can only run on the Mac): with geolocation stubbed to fail, report a stop-work
  issue from a step's ⋯ → `.jcw-seg [data-sub=issues]` shows `1`; the next step is locked; as the owner, Jobs →
  Issues → Assign → Resolve → Dispo `fixed` with a note → the step ticks; Mark work complete is enabled.
- [ ] **Step 2: Run** `bash tests/ci.sh` on this machine and confirm `job_issues` passes. Tell the owner the UI test
  runs on the Mac only.
- [ ] **Step 3: Hand over.** Tell the owner what to restart (4747, in their window) and ask whether to commit. Stage
  only this plan's files and hunks if they say yes.
