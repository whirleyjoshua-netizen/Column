# Board access (flow editor rework, step 3)

The owner, 2026-11-29: admins preset the boards in a worker's workspace, "rather it be one or two or free with no
constraints". This is the advice the owner accepted: set it per person or per role, as every board / only these /
the one Boards opens on.

## The setting

`ws.boardAccess = { people: { [memberId]: rule }, roles: { [roleId]: rule } }`, where `rule = { mode: 'all' | 'only',
boards: [projectId], start: projectId | null }`.

- Set with `PATCH /api/workspace { boardAccess: { who: 'person' | 'role', id, rule } }`. Owners and admins only.
  `rule: null` clears it.
- Boards are this team's (not the workspace profile), up to 50. "Only these" needs at least one board. A start board
  outside "only these" is dropped. "Every board" with no start is the same as no setting.
- Only owners and admins are sent `workspace.boardAccess`. Everyone gets their own `workspace.myBoards`
  (`{ mode, boards, start, via }`, where via is `person`, `role` or null).

## Who gets what (`boardsFor(ws, memberId)` in server/index.js)

1. A person's own setting wins.
2. Otherwise, their roles' settings: a role giving every board wins; else the boards of all their roles together.
   The start board is the first role's that has one.
3. With neither, they get every board.
4. Owners and admins always get every board, but their own start board counts.
5. Deleting a board takes it off every list. "Only these" with none left stays as only (none), not every board.

## What it shapes

It's a workspace preset, not a wall. Private boards are the wall. Someone can still open a job they're on that sits on
another board (from Jobs, Calendar, a link), so their own work never disappears.

- **Boards:** the list of boards (and search's Boards group) shows only theirs, through `boardsFor()` / `boardsOnly()`
  in app.js.
- **Opening on:** the first time Boards opens in a session, it opens on their start board (`myStartBoard()`).
- **New jobs:** they go only on their boards' job lists (`jbLists()`).
- **Settings → Team → What members can use → Boards in each person's workspace:** a row per role and per member,
  each with Change (Every board | Only these, the boards, Boards opens on, Clear).

column-98's Boards redesign (board tabs, All boards) uses `boardsFor()` and `myStartBoard()` for its tabs.

## Tests

- tests/board_access.mjs (5516): person, role, both roles together, person wins, clearing, every board wins, owners,
  refusals, a deleted board.
- tests/board_access_ui.mjs (5517/9969): an owner sets Sam's boards in Settings; Sam's Boards opens on HVAC jobs and
  lists only his boards.
