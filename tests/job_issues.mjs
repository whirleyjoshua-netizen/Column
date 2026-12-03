// Job issues, the server's report and read side (the owner, 2026-12-02): whoever can tick a job's steps reports an issue
// (kind, text, steps, stop work or just documenting, photos, where they were); it's kept on the job, starts open, goes on
// the job's timeline, and is listed for whoever sees the job, here and across jobs at GET /issues.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/job_issues';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5681, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1' } });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
for (let i = 0; i < 100; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(150); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let b2 = null; try { b2 = JSON.parse(text); } catch { b2 = text; }
  return { status: r.status, body: b2 };
};
const upload = async (tok, name) => {
  const r = await fetch(B + '/api/upload?' + new URLSearchParams({ name, type: 'image/png' }), { method: 'PUT', headers: { authorization: 'Bearer ' + tok }, body: 'png bytes' });
  return (await r.json().catch(() => ({}))).id;
};
const t = Date.now();
try {
  const r0 = await call()('POST', '/auth', { mode: 'create', workspace: 'JI ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = call(r0.body.token);
  let st = (await dana('GET', '/state')).body;
  const join = async (name, n) => call((await call()('POST', '/auth', { mode: 'join', workspace: 'JI ' + t, code: st.workspace.inviteCode, name, email: `${name.split(' ')[0].toLowerCase()}${t}@t.test`, password: 'longenough' + n, device: 'Mac', deviceId: 'd' + n })).body.token);
  const luis = await join('Luis Ortega', 2), kim = await join('Kim Lee', 3);
  st = (await dana('GET', '/state')).body;
  const idOf = (name) => st.workspace.members.find((m) => m.name === name)?.id;
  await dana('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true }, visibility: 'own' });
  const p = (await dana('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  const tp = p.types.find((x) => x.key === 'trade_hvac');
  const cf = tp.fields.find((f) => f.type === 'checklist');
  const crewF = tp.fields.find((f) => f.type === 'person');
  const job = (await dana('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { [tp.primary]: 'Chen panel', [crewF.id]: idOf('Luis Ortega') } })).body;
  const steps = ((await dana('GET', `/projects/${p.id}/records`)).body.find((x) => x.id === job.id)?.values[cf.id]?.items || []);
  ok(steps.length >= 2, '(setup) the job has a checklist: ' + steps.length + ' steps');
  const [s1, s2] = steps;

  // Photos: one of the team's, one of another team's.
  const mine = await upload(r0.body.token, 'panel.png');
  const other = await call()('POST', '/auth', { mode: 'create', workspace: 'Other ' + t, name: 'Olga', email: `olga${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'o1' });
  const theirs = await upload(other.body.token, 'theirs.png');
  ok(!!mine && !!theirs, '(setup) a photo in each team');

  let r = await luis('POST', `/records/${job.id}/issues`, { kind: 'parts', text: 'Wrong breaker size', steps: [s1.id, s2.id], stop: true, photos: [], loc: { lat: 30.1, lng: -97.7, acc: 12 } });
  const iss = r.body?.issue;
  ok(r.status === 200 && iss?.n === 1 && iss.stage === 'open' && iss.stop === true && iss.steps?.join() === [s1.id, s2.id].join() && iss.by === 'Luis Ortega' && iss.memberId === idOf('Luis Ortega') && Math.abs(Date.now() - iss.at) < 5000 && iss.assignee === null && iss.dispo === null && !!r.body.record?.issues?.length, 'report: a tech on the job reports a stop-work issue on two steps: ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 300));
  ok(iss?.loc?.lat === 30.1 && iss.loc.lng === -97.7 && iss.loc.acc === 12, 'report: where they were is kept');

  r = await luis('POST', `/records/${job.id}/issues`, { kind: 'x', text: 'hmm' });
  const badKind = r.status;
  r = await luis('POST', `/records/${job.id}/issues`, { kind: 'damage', text: '   ' });
  const badText = r.status;
  r = await luis('POST', `/records/${job.id}/issues`, { kind: 'damage', text: 'Cracked panel', steps: ['nope', s1.id], stop: false, photos: [mine, theirs, 'nope'] });
  ok(badKind === 400 && badText === 400 && r.status === 200 && r.body.issue.steps.join() === s1.id && r.body.issue.photos.join() === mine && r.body.issue.stop === false && r.body.issue.n === 2, 'report: unknown kind and empty text are refused; unknown steps and other teams’ photos are dropped; numbers count up: ' + badKind + ' ' + badText + ' ' + JSON.stringify(r.body).slice(0, 200));

  r = await luis('POST', `/records/${job.id}/issues`, { kind: 'other', text: 'No location', loc: { lat: 'a', lng: 3 } });
  ok(r.status === 200 && r.body.issue.loc === null, 'report: loc is kept only when lat/lng are finite numbers');

  // Visibility: Kim isn't on the job (the team sees only theirs).
  r = await kim('GET', `/records/${job.id}/issues`);
  const kimGet = r.status;
  r = await kim('POST', `/records/${job.id}/issues`, { kind: 'other', text: 'sneaky' });
  const kimPost = r.status;
  r = await kim('GET', '/issues?stage=open');
  ok(kimGet === 404 && kimPost === 404 && Array.isArray(r.body) && !r.body.some((x) => x.recordId === job.id), 'issues: a member off the job sees none and can’t report: ' + kimGet + ' ' + kimPost + ' ' + JSON.stringify(r.body).slice(0, 100));

  r = await luis('GET', `/records/${job.id}/issues`);
  ok(r.status === 200 && r.body.length === 3 && r.body[0].n === 3 && r.body[2].n === 1, 'issues: the job’s list is newest first');
  r = await luis('GET', `/records/${job.id}/log`);
  ok(r.body?.some((e) => e.kind === 'issue' && /reported issue #1/.test(e.note || '') && e.issueId === iss.id), 'issues: the job’s log has “reported issue #1”: ' + JSON.stringify((r.body || []).slice(0, 2)));

  r = await dana('GET', '/issues?stage=open');
  const row = r.body?.find((x) => x.id === iss.id);
  ok(r.status === 200 && row?.recordId === job.id && row.projectId === p.id && row.job === 'Chen panel', 'issues: GET /issues?stage=open lists it with its job’s name: ' + JSON.stringify(row));
  r = await dana('GET', '/issues?stage=resolved');
  ok(r.status === 200 && r.body.length === 0, 'issues: a stage with none is empty');
  r = await dana('GET', '/issues?stage=open&mine=1');
  ok(r.status === 200 && r.body.length === 0, 'issues: mine=1 is those assigned to me (none yet)');

  // Lifecycle: assign, resolve, dispo, edit.
  const lui = idOf('Luis Ortega'), kimId = idOf('Kim Lee');
  const P = (id) => `/records/${job.id}/issues/${id}`;
  const logCount = async () => ((await dana('GET', `/records/${job.id}/log`)).body || []).filter((e) => e.kind === 'issue').length;
  r = await luis('PATCH', P(iss.id), { op: 'assign', assignee: lui });
  const memAssign = r.status;
  r = await luis('PATCH', P(iss.id), { op: 'dispo', dispo: 'fixed', note: 'done' });
  const memDispo = r.status;
  let before = await logCount();
  r = await dana('PATCH', P(iss.id), { op: 'assign', assignee: lui });
  ok(memAssign === 403 && memDispo === 403 && r.status === 200 && r.body.issue?.stage === 'assigned' && r.body.issue.assignee === lui && r.body.issue.assignedBy === 'Dana Brooks' && r.body.issue.assignedAt > 0 && !!r.body.record, 'roles: a member can’t assign or dispo; an admin can: ' + memAssign + ' ' + memDispo + ' ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 200));
  ok((await logCount()) === before + 1, 'activity: assign adds one issue line');
  r = await dana('PATCH', P(iss.id), { op: 'assign', assignee: kimId });
  const kimAssign = r.status;
  r = await dana('PATCH', P(iss.id), { op: 'assign', assignee: 'nobody' });
  ok(kimAssign === 400 && r.status === 400, 'assign: someone who can’t see the job can’t be the assignee: ' + kimAssign + ' ' + r.status);

  // A second issue assigned to Dana: Luis can't resolve it.
  const i2 = (await luis('POST', `/records/${job.id}/issues`, { kind: 'other', text: 'second' })).body.issue;
  await dana('PATCH', P(i2.id), { op: 'assign', assignee: idOf('Dana Brooks') });
  r = await luis('PATCH', P(i2.id), { op: 'resolve' });
  const other403 = r.status;
  before = await logCount();
  r = await luis('PATCH', P(iss.id), { op: 'resolve', note: 'Swapped the breaker' });
  ok(other403 === 403 && r.status === 200 && r.body.issue.stage === 'resolved' && r.body.issue.resolvedBy === 'Luis Ortega' && r.body.issue.resolveNote === 'Swapped the breaker' && r.body.issue.resolvedAt > 0, 'resolve: the assignee resolves; another member can’t: ' + other403 + ' ' + r.status);
  ok((await logCount()) === before + 1, 'activity: resolve adds one issue line');

  const i3 = (await luis('POST', `/records/${job.id}/issues`, { kind: 'parts', text: 'third' })).body.issue;
  r = await luis('PATCH', P(i3.id), { op: 'resolve' });
  const openResolve = r.status;
  r = await dana('PATCH', P(i3.id), { op: 'dispo', dispo: 'fixed' });
  const noNote = r.status;
  r = await dana('PATCH', P(i3.id), { op: 'dispo', dispo: 'scrap', note: 'x' });
  ok(openResolve === 403 && noNote === 400 && r.status === 400, 'dispo: needs a note and a known dispo: ' + openResolve + ' ' + noNote + ' ' + r.status);
  before = await logCount();
  r = await dana('PATCH', P(i3.id), { op: 'dispo', dispo: 'use_as_is', note: 'Fine as it is' });
  const d3 = r.body.issue;
  ok(r.status === 200 && d3.stage === 'dispod' && d3.dispo === 'use_as_is' && d3.dispoNote === 'Fine as it is' && d3.dispoBy === 'Dana Brooks' && d3.dispoAt > 0 && d3.resolvedAt > 0 && d3.resolvedBy === 'Dana Brooks', 'dispo: an admin can dispo straight from open; resolvedAt and dispoAt are both stamped: ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 200));
  ok((await logCount()) === before + 1, 'activity: dispo adds one issue line');
  r = await dana('PATCH', P(iss.id), { op: 'dispo', dispo: 'change_order', note: 'Bigger panel' });
  ok(r.status === 200 && r.body.issue.dispo === 'change_order' && r.body.issue.stage === 'dispod', 'dispo: from resolved');

  r = await dana('PATCH', P(d3.id), { op: 'assign', assignee: lui });
  const a409 = r.status;
  r = await luis('PATCH', P(d3.id), { op: 'edit', text: 'late' });
  const e409 = r.status;
  r = await dana('PATCH', P(d3.id), { op: 'dispo', dispo: 'fixed', note: 'again' });
  ok(a409 === 409 && e409 === 409 && r.status === 409, 'nothing moves backward: dispo’d can’t be assigned or edited: ' + a409 + ' ' + e409 + ' ' + r.status);
  r = await dana('PATCH', P(i2.id), { op: 'resolve' });
  const adminRes = r.status;
  r = await dana('PATCH', P(i2.id), { op: 'assign', assignee: lui });
  ok(adminRes === 200 && r.status === 409, 'nothing moves backward: resolved can’t be assigned: ' + r.status);

  // Edit: the reporter or an admin; not a stranger.
  const i4 = (await luis('POST', `/records/${job.id}/issues`, { kind: 'other', text: 'fourth' })).body.issue;
  r = await luis('PATCH', P(i4.id), { op: 'edit', text: 'fourth, better', kind: 'damage', steps: ['nope', s2.id], photos: [mine, theirs] });
  ok(r.status === 200 && r.body.issue.text === 'fourth, better' && r.body.issue.kind === 'damage' && r.body.issue.steps.join() === s2.id && r.body.issue.photos.join() === mine, 'edit: the reporter edits text, kind, steps and photos: ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 200));
  r = await luis('PATCH', P(i4.id), { op: 'edit', kind: 'bogus' });
  const badEditKind = r.status;
  r = await luis('PATCH', P(i4.id), { op: 'edit', text: '  ' });
  ok(badEditKind === 400 && r.status === 400, 'edit: an unknown kind or empty text is refused');
  r = await dana('PATCH', P(i4.id), { op: 'edit', text: 'by admin' });
  const adminEdit = r.status;
  r = await dana('PATCH', P(i4.id), { op: 'bogus' });
  ok(adminEdit === 200 && r.status === 400, 'edit: an admin may edit; an unknown op is 400');
  r = await dana('PATCH', P('zzzzzz'), { op: 'resolve' });
  ok(r.status === 404, 'issue: unknown id is 404');

  // The cap: 200 per job.
  let last;
  for (let i = 7; i <= 200; i++) last = await luis('POST', `/records/${job.id}/issues`, { kind: 'other', text: 'n' + i });
  ok(last.status === 200 && last.body.issue.n === 200, 'report: the 200th is kept');
  r = await luis('POST', `/records/${job.id}/issues`, { kind: 'other', text: 'one too many' });
  ok(r.status === 400, 'report: the 201st issue is refused: ' + r.status);

  // ---- the stop-work lock (Task 3): one rule on every path (the tick, a whole-list save, a step's task) ----
  const lj = (await dana('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { [tp.primary]: 'Lock house', [crewF.id]: lui } })).body;
  const lItems = async () => ((await dana('GET', `/projects/${p.id}/records`)).body.find((x) => x.id === lj.id)?.values[cf.id]?.items || []);
  const lgo = (who, body) => who('POST', `/records/${lj.id}/checklist/${cf.id}`, body);
  for (let n = (await lItems()).length; n < 3; n++) await lgo(dana, { op: 'add', text: 'Extra step ' + n });
  let li = await lItems();
  const [L1, L2, L3] = li;
  const LP = (id) => `/records/${lj.id}/issues/${id}`;
  const dispo = (id) => dana('PATCH', LP(id), { op: 'dispo', dispo: 'fixed', note: 'Sorted' });
  const stepMsg = (n, txt) => `Issue #${n} is stopping work from “${txt}”. It opens again once it’s dispo’d.`;
  const jobMsg = (n) => `Issue #${n} is stopping work on this job. It opens again once it’s dispo’d.`;
  const iA = (await luis('POST', `/records/${lj.id}/issues`, { kind: 'safety', text: 'Live wire', steps: [L2.id], stop: true })).body.issue;
  r = await lgo(luis, { op: 'tick', itemId: L2.id });
  const t2 = r;
  r = await lgo(luis, { op: 'tick', itemId: L3.id });
  const t3 = r;
  r = await lgo(luis, { op: 'tick', itemId: L1.id });
  ok(t2.status === 409 && t2.body?.error === stepMsg(iA.n, L2.text) && t3.status === 409 && t3.body?.error === stepMsg(iA.n, L2.text) && r.status === 200, 'lock: a stop-work issue on step 2 blocks ticking steps 2 and 3, not 1: ' + t2.status + ' ' + JSON.stringify(t2.body?.error) + ' ' + t3.status + ' ' + r.status);
  r = await lgo(luis, { op: 'untick', itemId: L1.id });
  ok(r.status === 200, 'lock: unticking is never blocked: ' + r.status);
  li = await lItems();
  r = await dana('PATCH', `/records/${lj.id}`, { values: { [cf.id]: { items: li.map((x) => ({ id: x.id, text: x.text, done: x.done || x.id === L2.id })) } } });
  li = await lItems();
  ok(r.status === 409 && r.body?.error === stepMsg(iA.n, L2.text) && !li.find((x) => x.id === L2.id)?.done, 'lock: PATCH can’t tick past a blocking issue: ' + r.status + ' ' + JSON.stringify(r.body?.error));
  const ts = (await dana('GET', `/records/${lj.id}/steps`)).body?.tasks || [];
  const task3 = ts.find((x) => x.text === L3.text);
  r = task3 ? await luis('PATCH', '/tasks/' + task3.id, { done: true }) : { status: 0 };
  li = await lItems();
  ok(r.status === 409 && r.body?.error === stepMsg(iA.n, L2.text) && !li.find((x) => x.id === L3.id)?.done, 'lock: a step’s task can’t be ticked past a blocking issue either: ' + r.status + ' ' + JSON.stringify(r.body?.error));
  // I1: a refused whole-record save leaves nothing written.
  r = await dana('PATCH', `/records/${lj.id}`, { values: { [tp.primary]: 'Renamed by refused save', [cf.id]: { items: (await lItems()).map((x) => ({ id: x.id, text: x.text, done: x.done || x.id === L2.id })) } } });
  const lrec = (await dana('GET', `/projects/${p.id}/records`)).body.find((x) => x.id === lj.id);
  ok(r.status === 409 && lrec?.values[tp.primary] !== 'Renamed by refused save', 'I1: a refused whole-record save leaves the other field unchanged: ' + r.status + ' ' + lrec?.values[tp.primary]);
  // I2: a done task created or moved into the job's Checklist goal is locked too.
  const jgoal = task3?.goalId;
  r = await dana('POST', '/tasks', { goalId: jgoal, text: 'Sneaky done step', done: true });
  li = await lItems();
  ok(!!jgoal && r.status === 409 && !li.some((x) => x.text === 'Sneaky done step' && x.done), 'I2: POST /tasks done into a stop-work job’s checklist goal is refused: ' + r.status + ' ' + JSON.stringify(r.body?.error));
  r = await dispo(iA.id);
  const dA = r.status;
  r = await lgo(luis, { op: 'tick', itemId: L2.id });
  ok(dA === 200 && r.status === 200, 'lock: dispo opens the work again: ' + dA + ' ' + r.status);
  const iB = (await luis('POST', `/records/${lj.id}/issues`, { kind: 'other', text: 'Scuffed wall', steps: [L3.id], stop: false })).body.issue;
  r = await lgo(luis, { op: 'tick', itemId: L3.id });
  ok(!!iB && r.status === 200, 'lock: a keep-working issue blocks nothing: ' + r.status);
  await lgo(luis, { op: 'untick', itemId: L3.id });
  const iC = (await luis('POST', `/records/${lj.id}/issues`, { kind: 'safety', text: 'Gas smell', stop: true })).body.issue;
  r = await lgo(luis, { op: 'tick', itemId: L1.id });
  const c1 = r;
  r = await lgo(luis, { op: 'untick', itemId: L2.id });
  ok(c1.status === 409 && c1.body?.error === jobMsg(iC.n) && r.status === 200, 'lock: a whole-job stop-work issue blocks every step (and unticking still works): ' + c1.status + ' ' + JSON.stringify(c1.body?.error) + ' ' + r.status);
  await dispo(iC.id);
  const iD = (await luis('POST', `/records/${lj.id}/issues`, { kind: 'parts', text: 'No part', steps: [L3.id], stop: true })).body.issue;
  r = await lgo(luis, { op: 'tick', itemId: L1.id });
  const d1 = r.status;
  await lgo(luis, { op: 'untick', itemId: L1.id });
  await lgo(dana, { op: 'remove', itemId: L3.id });
  r = await lgo(luis, { op: 'tick', itemId: L1.id });
  ok(d1 === 200 && r.status === 409 && r.body?.error === jobMsg(iD.n), 'lock: an issue whose steps are all gone locks the whole job: ' + d1 + ' ' + r.status + ' ' + JSON.stringify(r.body?.error));
  await dispo(iD.id);

  // ---- the flow gate: the Work step isn't met while an issue reported during the work is open ----
  const until = async (f, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await f()) return true; return false; };
  const fl = (await dana('POST', '/job-flows', { name: 'Issue flow', list: { projectId: p.id, typeId: tp.id }, steps: [{ kind: 'work', name: 'Do the work' }, { kind: 'custom', name: 'Wrap up', who: { type: 'admins' }, canSkip: false, settings: { text: 'Wrap it up.' } }] })).body;
  r = await dana('POST', `/job-flows/${fl?.id}/publish`);
  ok(r.status === 200, '(setup) a flow with a Work step: ' + r.status + ' ' + (r.body?.error || ''));
  r = await dana('POST', '/jobs', { flowId: fl?.id, values: { [tp.primary]: 'Flow house' }, key: 'k-issue-flow' });
  const fj = r.body?.job;
  ok(r.status === 200 && !!fj?.id, '(setup) a job on the flow: ' + r.status + ' ' + (r.body?.error || ''));
  const workDone = async () => (await dana('GET', `/jobs/${fj.id}/run`)).body?.run?.steps?.[0]?.state === 'done';
  let fItems = ((await dana('GET', `/projects/${p.id}/records`)).body.find((x) => x.id === fj.id)?.values[cf.id]?.items || []);
  if (!fItems.length) { await dana('POST', `/records/${fj.id}/checklist/${cf.id}`, { op: 'add', text: 'Do it' }); fItems = ((await dana('GET', `/projects/${p.id}/records`)).body.find((x) => x.id === fj.id)?.values[cf.id]?.items || []); }
  r = await dana('POST', '/automations', { name: 'Step done', trigger: { kind: 'step.done', projectId: p.id }, actions: [{ kind: 'post', text: 'STEP {step} done on {record}', channelId: 'general' }] });
  ok(r.status === 200, '(setup) an automation that posts on step.done: ' + r.status + ' ' + (r.body?.error || ''));
  const stepPosts = async () => (await dana('GET', '/state')).body.items.filter((it) => it.type === 'message' && /STEP Do the work done on Flow house/.test(it.text || '')).length;
  // (a) An issue reported while the work is under way holds it: everything ticked, still not met; dispo'd, it's met.
  const iF = (await dana('POST', `/records/${fj.id}/issues`, { kind: 'other', text: 'Touch-up needed', stop: false })).body?.issue;
  r = await dana('PATCH', `/records/${fj.id}`, { values: { [cf.id]: { items: fItems.map((x) => ({ ...x, done: true })) } } });
  await sleep(1500);
  ok(!!iF && r.status === 200 && !(await workDone()), 'flow: the work step isn’t met while an issue is open (even a keep-working one), every step ticked: ' + r.status);
  r = await dana('PATCH', `/records/${fj.id}/issues/${iF.id}`, { op: 'dispo', dispo: 'fixed', note: 'Done' });
  ok(r.status === 200 && await until(workDone), 'flow: dispo’d, the work step is met: ' + r.status);
  ok(await until(async () => (await stepPosts()) === 1), '(setup) step.done fired once');
  // (b) Forward only, no rollback: an issue reported once the work is met leaves it done, with no step.done again.
  const iG = (await dana('POST', `/records/${fj.id}/issues`, { kind: 'damage', text: 'Scratch found after', stop: false })).body?.issue;
  await sleep(1500);
  const doneStill = await workDone();
  r = await dana('PATCH', `/records/${fj.id}/issues/${iG?.id}`, { op: 'dispo', dispo: 'use_as_is', note: 'Fine' });
  await sleep(1500);
  const posts = await stepPosts();
  ok(!!iG && doneStill && r.status === 200 && (await workDone()) && posts === 1, 'flow: once the work is met, a new issue leaves it done, and no step.done fires again: ' + doneStill + ' ' + r.status + ' ' + posts);

  // ---- the change order (Task 4): the extra work lands on the quote as a line; never "Issue #n" ----
  const itF = tp.fields.find((f) => f.type === 'items');
  const linesOf = async (id) => (await dana('GET', `/projects/${p.id}/records`)).body.find((x) => x.id === id)?.values[itF.id] || { rows: [] };
  const raise = async (id, text) => (await dana('POST', `/records/${id}/issues`, { kind: 'parts', text })).body.issue;
  const change = (id, iid, extra = {}) => dana('PATCH', `/records/${id}/issues/${iid}`, { op: 'dispo', dispo: 'change_order', note: 'Charge for it', ...extra });
  const vOf = async (u) => (await (await fetch(u)).text()).match(/name="v" value="([^"]+)"/)?.[1] || '';
  const quoteFlow = (await dana('POST', '/job-flows', { name: 'Quote flow', billing: 'quote', list: { projectId: p.id, typeId: tp.id }, steps: [{ kind: 'quote', name: 'Send quote' }, { kind: 'custom', name: 'Do it', who: { type: 'anyone' }, settings: { text: 'Do it.' } }, { kind: 'invoice', name: 'Send invoice' }] })).body;
  r = await dana('POST', `/job-flows/${quoteFlow?.id}/publish`);
  ok(r.status === 200, '(setup) the quote flow publishes: ' + r.status + ' ' + (r.body?.error || ''));
  const newQJob = async (name) => (await dana('POST', '/jobs', { flowId: quoteFlow?.id, values: { [tp.primary]: name, [itF.id]: { rows: [{ desc: 'Panel swap', qty: 1, price: 100 }] } } })).body?.job;
  // (a) A draft quote: the line is added to it, as it stands.
  const cj = await newQJob('Change draft');
  ok(!!cj?.id, '(setup) a job on a quote flow: ' + JSON.stringify(quoteFlow).slice(0, 200));
  let ci = await raise(cj.id, 'Needs a bigger panel');
  r = await change(cj.id, ci.id);
  let lines = await linesOf(cj.id);
  const ln = lines.rows.find((x) => x.desc === 'Extra work: Needs a bigger panel');
  ok(r.status === 200 && r.body.issue.stage === 'dispod' && !r.body.note && lines.rows.length === 2 && ln?.qty === 1 && ln.price === 0 && lines.rows[0].price === 10000 && r.body.issue.links?.quoteLineId === ln.id && !r.body.issue.links.quoteId, 'dispo: change order on a draft quote adds "Extra work: <text>", qty 1, price 0: ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 300));
  // (b) An accepted quote: a new quote is started, the answer goes to the timeline, the line goes on the new one.
  const sh = (await dana('POST', `/records/${cj.id}/share`, { hours: 0 })).body;
  const qurl = `${B}/q/${sh?.share?.token}`;
  await fetch(qurl + '/accept', { method: 'POST', body: new URLSearchParams({ name: 'Ann Olsen', v: await vOf(qurl) }), redirect: 'manual' });
  r = await dana('PATCH', `/records/${cj.id}`, { values: { [itF.id]: { rows: [] } } });
  ok(r.status === 400, '(setup) the accepted quote is locked: ' + r.status);
  ci = await raise(cj.id, 'Second breaker box');
  r = await change(cj.id, ci.id);
  lines = await linesOf(cj.id);
  const after = (await dana('GET', `/projects/${p.id}/records`)).body.find((x) => x.id === cj.id);
  const tl = JSON.stringify((await dana('GET', `/records/${cj.id}/log`)).body || '');
  ok(r.status === 200 && !r.body.note && lines.rows.some((x) => x.desc === 'Extra work: Second breaker box') && r.body.issue.links?.quoteLineId && r.body.issue.links.quoteId && !after.answer && /accepted by Ann Olsen/.test(tl) && (await fetch(qurl)).status === 404, 'dispo: change order on an accepted quote starts a new quote and adds the line there; the accepted answer goes to the timeline: ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 300));
  // (c) An invoice: the dispo still stands, no line, a note.
  const nowLines = lines.rows.length;
  r = await dana('POST', `/records/${cj.id}/invoices`, {});
  ok(r.status === 200 || r.status === 201, '(setup) an invoice on the job: ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 150));
  ci = await raise(cj.id, 'Third thing');
  r = await change(cj.id, ci.id);
  ok(r.status === 200 && r.body.issue.stage === 'dispod' && r.body.note === 'This job has an invoice, so add the extra work to the invoice.' && (await linesOf(cj.id)).rows.length === nowLines && !r.body.issue.links?.quoteLineId, 'dispo: change order with an invoice still closes, with a note: ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 300));
  // (d) Nothing the customer sees says "Issue #".
  ok(!/Issue\s*#/i.test(JSON.stringify(await linesOf(cj.id))) && !/Issue\s*#/i.test(JSON.stringify(await linesOf(job.id))), 'dispo: no "Issue #" text reaches the quote');
  // return_visit stays record-only.
  ci = await raise(cj.id, 'Come back Tuesday');
  const n1 = (await linesOf(cj.id)).rows.length;
  r = await dana('PATCH', `/records/${cj.id}/issues/${ci.id}`, { op: 'dispo', dispo: 'return_visit', note: 'Book it' });
  ok(r.status === 200 && (await linesOf(cj.id)).rows.length === n1 && !r.body.note, 'dispo: a return visit adds no line');
  // M3: only files are kept as issue photos.
  const nonFile = (await dana('GET', '/state')).body.items.find((it) => it.type !== 'file');
  const pj = (await dana('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { [tp.primary]: 'Photo job' } })).body;
  r = await dana('POST', `/records/${pj.id}/issues`, { kind: 'other', text: 'Photo filter', photos: [mine, nonFile?.id] });
  ok(!!nonFile && r.status === 200 && r.body.issue.photos.join() === mine, 'M3: a non-file item id is dropped from photos: ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 150) + ' ' + nonFile?.id);
} catch (e) {
  ok(false, 'threw: ' + (e.stack || e));
} finally {
  srv.kill();
  if (fails) console.log(srv.log.slice(-2000));
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
  process.exit(fails ? 1 : 0);
}
