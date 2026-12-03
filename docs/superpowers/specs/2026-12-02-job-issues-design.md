# Job issues: report, block, assign, resolve, dispo

Owner's request, 2026-12-02. Status: design, not built.

## Intent

A tech on a job hits a problem: a wrong part, damage, a safety concern, extra work, or the customer. Today **Report
an issue** (Work → Checklist, the finish column, `jcIssueBtn` in client/app.js) only shows a "coming" toast. The
owner wants it to be real:

- The person reporting decides whether the problem **stops work** or whether they're **just documenting it and
  carrying on**.
- The office works each issue through a short lifecycle, **Open → Assigned → Resolved → Dispo'd**. "Dispo" is the
  owner's aerospace word for the final ruling that closes an issue. A stop-work issue's dispo opens the work back up.
  A documented issue's dispo files it as reported.
- Every job keeps its issue history, and a Workspace → Jobs → **Issues** page shows issues across all jobs.
- A job's work can't be marked complete while any of its issues is not yet dispo'd.

## Goals

1. Report an issue from the job card. It can be on one or more checklist steps or on the whole job, with a type, a
   description, photos, a time, who reported it, and where they were (geolocation).
2. Stop work or keep working, chosen by the reporter.
3. A stop-work issue locks its steps and every step after them, enforced on the server like Hard stop. On the whole
   job, it locks the whole checklist.
4. The lifecycle with roles: anyone on the job reports; admins assign; the assignee or an admin resolves; only admins
   dispo, with a required note.
5. Dispos: Fixed on site, Use as is, Extra work / change order (adds a quote line), Return visit (asks to book a
   visit), Customer declined, Vendor / warranty.
6. On the job card, Work gets a third switch option, **Issues** (with an open count). Affected steps show a flag. The
   job's Activity timeline gets a line for each issue event.
7. Mark work complete waits for every issue on the job to be dispo'd.
8. A Workspace → Jobs → **Issues** tab lists issues across the jobs the viewer can see, filtered by stage, where
   admins assign and dispo.

## Non-goals

- Notifications by push, email or text when an issue is reported or assigned. Later: note it in
  docs/plans/JOBCARD-ROUND.md under Later. The Issues tab's open count and the job card badge are the signal for now.
- Issues not tied to a job.
- Reopening a dispo'd issue (report a new one instead).
- Customer-facing issues: the customer never sees issues, and nothing goes on the quote PDF except the line a change
  order adds.
- Video or voice notes. Photos and text only.

## Anti-goals (would make this a failure even if it works)

- A crew member who can't see a job seeing its issues on the Issues tab. Visibility must come from the job.
- The stop-work lock enforced only in the browser. It must hold on the server, for every path (CODING-GUIDE: one rule
  on every path), as Hard stop already does.
- Reporting being slow on a phone on site. One sheet, few taps; time, who and where are filled in, not typed.
- A geolocation prompt that blocks reporting. If location is denied or slow, the issue still saves without it.

## Constraints

- Read docs/CODING-GUIDE.md and follow its checklist. Outside text is data. Text into pages as text. Limits on what
  costs: cap issues per job, photos per issue, and text lengths.
- Tests first (CLAUDE.md): write each server test and see it fail on the old code. Server tests go in `tests/ci.sh`.
- Other Claude sessions edit the same files (client/app.js, client/style.css, server/projects.js). Before editing, send
  "editing <area>" to the other session (column-99 at the time of writing), and "done <area>" after. Re-read before each
  edit. Never commit or push without the owner's OK. The older job card split between column-1d and column-da no longer
  applies: both are offline, and column-99 is the active session.
- The local 4747 server runs in the owner's own PowerShell window. Server changes need the owner's OK to restart it.

## Approaches considered

- **A. Issues stored on the job record (picked by the owner).** `rec.issues`, beside the job's checklist and log.
  Visibility, broadcast and save come with the record. The stop-work lock goes in the same checklist tick route that
  enforces Hard stop. The Issues tab lists issues across the records the viewer can see.
- **B. A separate per-workspace issues store pointing at jobs.** Faster at very large sizes and allows issues without a
  job, but repeats the job's permission rules, which is the duplication the coding guide warns against. Not picked.
- **C. On the device only**, like other design-first pieces. The office would never see what the crew reports, and the
  lock and assignment couldn't work across people. Ruled out.

## Design (decided with the owner)

### Data: an issue on a job record

`rec.issues: Issue[]`, stored on the job record in server/projects.js. Only job boards (`isJobT(t)`) carry them.

```
Issue {
  id                 rid(6)
  n                  per-job number, 1, 2, 3… (shown as "#2")
  kind               'parts' | 'extra' | 'damage' | 'safety' | 'customer' | 'other'
  text               what's wrong (required, cleanText, ≤ 1000)
  steps              [checklist step id]   (empty = the whole job)
  stop               true = stop work, false = keep working (documenting)
  photos             [file item id]         (≤ 10, team files on the job, like step photos)
  at, by, memberId   when and who reported it
  loc                { lat, lng, acc } | null   (from the reporter's device; null if denied or unavailable)
  stage              'open' | 'assigned' | 'resolved' | 'dispod'
  assignee           memberId | null          assignedAt, assignedBy
  resolvedAt, resolvedBy, resolveNote (≤ 1000, optional)
  dispo              'fixed' | 'use_as_is' | 'change_order' | 'return_visit' | 'declined' | 'vendor' | null
  dispoNote          required with a dispo (≤ 1000)
  dispoAt, dispoBy
  links              { quoteLineId?, quoteId?, visitId? }   what a dispo made
}
```

Caps: 200 issues per job (refuse past that).

### Lifecycle and who may do what

| Move | Who | Rule |
|---|---|---|
| Report | anyone who can tick the job's steps (on the job, its lead, admins) | stage starts `open` |
| Assign / reassign | admins | assignee must be a member who can see the job; `open`/`assigned` → `assigned` |
| Resolve | the assignee or an admin | `assigned` (or `open`, admin only) → `resolved`, optional note |
| Dispo | admins only | `resolved` → `dispod`, a dispo choice and a note are required |
| Edit text/photos/steps | the reporter or an admin, until dispo'd | |

An admin can do Resolve and Dispo in one go from `open` or `assigned` (the server walks the stages, stamping each).
Nothing moves backward.

### The stop-work lock (owner picked "B")

A **blocking issue** is one with `stop: true` and `stage !== 'dispod'`.

- On steps: its earliest step (by checklist order) and every step after it can't be ticked. The tick route in
  server/projects.js (next to the Hard stop check, ~line 2064) refuses with 409, for example: `Issue #2 is stopping
  work from “Mount the new panel”. It opens again once it's dispo'd.`
- On the whole job (`steps: []`): no step can be ticked.
- **Every path (designer's call, after the builder check):** Hard stop is checked only in the tick route today. The
  general checklist write in `applyValues` (record PATCH, the public API, agents' checklist writes, server/agents.js)
  can tick any step. Put one shared check, `stepLocked(rec, items, i)`, covering Hard stop and blocking issues, and
  call it from the tick route and from `applyValues`' checklist case. A whole-record save that would tick a locked
  step is refused with 409 and the same message, not quietly reverted, so API and agent callers learn why. This fixes
  Hard stop on those paths too. Tell column-99, which built Hard stop, before changing it.
- Unticking is never blocked. Adding, rewording or skipping steps is not blocked.
- If a linked step is later removed from the checklist, the issue keeps the id. A missing step counts as "the whole
  job" for locking only if none of its steps remain.

### Dispos

| Dispo | Label | Extra effect |
|---|---|---|
| `fixed` | Fixed on site | none |
| `use_as_is` | Use as is | none |
| `change_order` | Extra work / change order | See "Change order" below. |
| `return_visit` | Return visit | Opens the job's existing visit booking with the issue as the note. If a visit is saved, its id goes in `links.visitId`. The dispo itself doesn't wait for the booking. |
| `declined` | Customer declined | none |
| `vendor` | Vendor / warranty | none |

### Change order (owner picked "A", after the builder check)

An accepted quote's lines are locked (`quoteLocked`, server/projects.js ~2439; the line route refuses with "Make a new
quote for the changes"). Work is usually under way when this dispo happens, so:

- **If the job's quote is still a draft** (not sent): add one line to it.
- **If it's sent, viewed, accepted or otherwise past draft:** start a new draft quote for the job, the same way the
  existing **New quote** button does (`jbRequote`, client ~app.js:23228, and its server route), and add the line there.
  The office prices it, edits it and sends it, and the customer approves the extra work separately. The accepted quote
  isn't touched.
- **The line:** description `Extra work: <issue text>` (no internal "Issue #n" on anything the customer sees), qty 1,
  price 0. The office edits it before sending.
- `links.quoteLineId` holds the new line's id, plus `links.quoteId` if a new quote was made. The issue detail links to
  it.
- Only admins can dispo, and this is an admin-only finance action, so no new permission is needed.

### Activity

Each move writes one line to the job's log (`logTo` / `recordActivity`) with a new kind, `issue`. For example: "Rico
reported issue #2 (stop work) · Mount the new panel", "Alex assigned #2 to Priya", "Priya resolved #2", "Alex dispo'd
#2: Return visit". The Activity tab's Timeline shows them, and they need their own icon in `ACT_IC`.

### Mark work complete

`jcwFinish` (client) already gates Mark work complete on checklist steps and sign-off. Add: every issue on the job is
`dispod`.

On the server, the only "work complete" is the job flow's `work` step (server/jobflows.js, ~427–433), met once every
step is ticked or not needed. Mark work complete itself is device-only for now (store `jcwDone`). Designer's call,
after the builder check:

- **Forward only.** While any issue is not dispo'd, the flow's `work` step isn't met, so the flow can't move past it.
- **No rollback.** An issue reported after the flow has passed `work` doesn't move the flow back or recall anything
  already sent (sign-off request, review, invoice). It's still tracked and must be dispo'd, and it shows on the Issues
  tab.
- A new **stop-work** issue clears that job's device-side Mark work complete (`jcwDone`), so the card shows the work
  as open again.

### Server API (shape; the builder fits it to the existing router)

- `GET /records/:id/issues` → the job's issues (anyone who can see the job).
- `POST /records/:id/issues` `{ kind, text, steps, stop, photos, loc }` → report.
- `PATCH /records/:id/issues/:iid` `{ op: 'assign'|'resolve'|'dispo'|'edit', … }` → moves and edits, with the role
  rules above.
- `GET /issues?stage=…` → issues across the workspace's job records the caller can see (the same visibility check as
  the job list), newest first, each with its job's id and name.
- A record update broadcasts as today, so open job cards and the Issues tab refresh.

### Client: reporting (job card)

`jcIssueBtn` opens one sheet (on a phone, the existing sheet; on desktop, the card's own page in `.jc-main`, like the
sign-off page `jcSignPage`):

```
 Report an issue                                   ✕
 What kind?  [Parts] [Extra work] [Damage] [Safety] [Customer] [Other]
 What's wrong?  [ text …                                   ]
 Where?      (•) Whole job   ( ) Steps: [☐ Pull and label circuits] [☐ Mount the new panel] …
 [ 📷 Add photos ]  ▢ ▢ ▢
 Does this stop work?
   [ ⛔ Stop work ]   [ 📝 Keep working, just documenting ]
 📍 Location added · 2:41 PM · Rico
                                         [ Report it ]
```

- Location is asked for when the sheet opens. A denial or a 10-second timeout leaves `loc: null`. The geolocation code
  at ~app.js:20599 is the pattern.
- Photos upload to the job's files, as step photos do (`uploadFile(…, await jcJobDest(r))`).
- Each checklist step's ⋯ menu also gets **Report an issue**, pre-ticking that step.

### Client: job card

- Work's top switch becomes **Checklist | Documentation | Issues**. Issues shows a count of not-dispo'd issues, red if
  any is blocking. `PR.jcwSub` gains `'issues'`. The head-lifted switch (`headX`) keeps working.
- **Work → Issues** lists the job's issues, newest first, grouped "Open" (not dispo'd) and "Closed". Each row has a
  stop/document mark, #n, kind, text, steps, who and when, stage, and assignee. Tapping a row opens the issue's detail:
  photos, a small map link if `loc`, its history, and the buttons the viewer's role allows (Assign, Resolve, Dispo).
- Checklist rows: a step with a not-dispo'd issue shows a flag. Steps locked by a blocking issue look locked, like Hard
  stop's locked steps, with the issue's number.
- The finish column's Report an issue button stays where it is.

### Client: Workspace → Jobs → Issues

- A new tab in `jbTabs()`, after Map and visible to everyone. Members see the issues on jobs they can see; admins see
  all.
- Stage filter as a segmented control, **Open · Assigned · Resolved · Dispo'd**, with counts. Default: Open. A "Mine"
  toggle shows issues assigned to me.

```
 ISSUES        [Open 3] [Assigned 1] [Resolved 0] [Dispo'd 12]     ☐ Mine
 ⛔ #2 Panel upgrade · Mount the new panel   Wrong breaker size    Rico · 2h    [Assign ▾]
 📝 #1 EV charger · whole job                Gate code wrong       Priya · 1d   Alex ▸
```

- Assign uses `pickPop` (column-99's shared small dropdown) listing members who can see that job.
- Dispo is a small pop or sheet with the six choices and a required note.
- Tapping the job name opens its job card on Work → Issues.

## Left to the builder

- Exact router wiring, broadcast and file layout in server/projects.js (or a small server/issues.js helper required by
  projects.js, as long as the data stays on the record).
- The exact quote-line, requote and visit-booking calls for change order and return visit, using the paths that exist.

## Calls the designer made (for the owner to check)

- No notifications yet. The Issues tab and job card badges are the signal.
- A dispo'd issue can't be reopened. Report a new one instead.
- Photos and text only, no video or voice.
- The customer never sees issues. Only a change order's line reaches them, worded "Extra work: …".
- Report an issue is also in each step's ⋯ menu, with that step pre-selected.
- An admin can resolve and dispo in one go.
- Location is automatic. If it's denied or slow, the issue saves without it.
- One shared lock check on every path, which also fixes Hard stop on the whole-record save, API and agent paths.
- Late issues don't roll the flow back or recall sent messages. They gate forward moves, and a new stop-work issue
  reopens a device-side "work complete".
- Icons, colours and spacing, matching the job card's Work tab (`.jcw-*`) and the Activity page (`.jca-*`).
- Test files: server tests for report, lock, roles, dispo and visibility (in `tests/ci.sh`); a browser test for the
  sheet, Work → Issues and the Issues tab (Mac `run.sh`).
- Where in the server "work complete" is marked, and adding the issues check there.
