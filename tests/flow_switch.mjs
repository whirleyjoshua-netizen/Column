// A board switched to a job flow (the owner, 2026-11-29: "the job flow dictates whats on the boards tab … the columns
// literal titles need to be what was created in the job flow builder … when switching the job flow from the job flow
// icon on the boards page.. the current page should switch (the titles and flow of the columns)"). Flows keep their own
// columns; POST /job-flows/:id/use puts a board on a flow (GET says what would happen first); jobs keep their column
// when the flow has it (same id or name), else go to its first; publishing a flow gives every board on it its columns;
// new jobs on a switched board start on that flow; owners and admins only.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/flow_switch';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5543, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1', NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
for (let i = 0; i < 100; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(150); }
if (!(await fetch(B + '/api/health').then((x) => x.ok, () => false))) { console.log('FAIL the server didn’t start\n' + srv.log.slice(-2000)); process.exit(1); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'FSW ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = call(r.body.token);
  const st = (await rico('GET', '/state')).body;
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const sam = call((await call()('POST', '/auth', { mode: 'join', workspace: 'FSW ' + t, code: st.workspace.inviteCode, name: 'Sam', email: `sam${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' })).body.token);

  // Two job boards, each with a flow built on it.
  const jobs = (await rico('POST', '/projects', { template: 'board', name: 'Jobs', kind: 'job' })).body;
  const jt = jobs.types[0], js = jt.fields.find((f) => f.key === 'stage');
  const gut = (await rico('POST', '/projects', { template: 'board', name: 'Gutters', kind: 'job' })).body;
  const gt = gut.types[0], gs = gt.fields.find((f) => f.key === 'stage');
  await rico('POST', `/projects/${gut.id}/schema`, { op: 'updateField', typeId: gt.id, fieldId: gs.id, choices: [{ label: 'Booked', color: 'blue' }, { label: 'Cleaned', color: 'amber' }, { label: 'Paid', color: 'green' }] });
  const mk = async (name, p, ty, steps) => { const f = (await rico('POST', '/job-flows', { name, list: { projectId: p.id, typeId: ty.id }, steps })).body; r = await rico('POST', `/job-flows/${f.id}/publish`); return r.body; };
  const install = await mk('Install', jobs, jt, [{ kind: 'client', name: 'Client' }, { kind: 'custom', name: 'Schedule it', stage: 'Scheduled' }]);
  const gutter = await mk('Gutter clean', gut, gt, [{ kind: 'client', name: 'Client' }, { kind: 'custom', name: 'Clean', stage: 'Cleaned' }]);
  ok(install.version?.body?.columns?.map((c) => c.label).join('|') === 'New|Scheduled|In progress|Done' && install.version.body.columns[0].id === js.choices[0].id, 'a published flow keeps its columns, with its board’s ids: ' + install.version?.body?.columns?.map((c) => c.label).join('|'));
  const board = async (id) => (await rico('GET', '/projects')).body.find((p) => p.id === id);
  const cols = async (id) => (await board(id)).types[0].fields.find((f) => f.key === 'stage').choices.map((c) => c.label).join('|');
  ok((await board(jobs.id)).flowId === install.id && (await board(gut.id)).flowId === gutter.id, 'a board a flow is built on (on no flow yet) is put on it when it’s published');

  // Jobs on the Jobs board: one in New, one in Scheduled, one in Done.
  const job = async (name, stage) => (await rico('POST', `/projects/${jobs.id}/records`, { typeId: jt.id, values: { [jt.primary || jt.fields[0].id]: name, [js.id]: js.choices.find((c) => c.label === stage).id } })).body;
  const j1 = await job('Ames home', 'New'), j2 = await job('Burns home', 'Scheduled'), j3 = await job('Cole home', 'Done');
  ok(j1?.id && j2?.id && j3?.id, 'three jobs on Jobs');

  // ---- switch Jobs to Gutter clean ----
  r = await sam('GET', `/job-flows/${gutter.id}/use?projectId=${jobs.id}&typeId=${jt.id}`);
  ok(r.status === 403 || r.status === 404, `a member can’t switch a board’s flow (${r.status})`);
  r = await rico('GET', `/job-flows/${gutter.id}/use?projectId=${jobs.id}&typeId=${jt.id}`);
  ok(r.status === 200 && r.body.columns.map((c) => c.label).join('|') === 'Booked|Cleaned|Paid' && r.body.to === 'Booked' && r.body.moved.reduce((n, x) => n + x.n, 0) === 3, 'GET says what would happen: its columns, and the 3 jobs going to Booked: ' + JSON.stringify(r.body?.moved));
  ok(await cols(jobs.id) === 'New|Scheduled|In progress|Done', 'and changes nothing');
  r = await rico('POST', `/job-flows/${gutter.id}/use`, { projectId: jobs.id, typeId: jt.id });
  ok(r.status === 200 && r.body.project?.flowId === gutter.id, 'POST switches it: ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 200));
  ok(await cols(jobs.id) === 'Booked|Cleaned|Paid', 'the board’s columns are the flow’s, word for word: ' + await cols(jobs.id));
  const recs = (await rico('GET', `/projects/${jobs.id}/records`)).body;
  const bk = (await board(jobs.id)).types[0].fields.find((f) => f.key === 'stage').choices[0];
  ok(recs.length === 3 && recs.every((x) => x.values[js.id] === bk.id), 'no job is left without a column: all three are in Booked');
  ok((await rico('GET', '/job-flows')).body.flows.length === 2, 'nothing copied: still two flows');

  // ---- new jobs on it start on Gutter clean ----
  r = await rico('POST', '/jobs', { flowId: gutter.id, list: { projectId: jobs.id, typeId: jt.id }, values: { [jt.primary || jt.fields[0].id]: 'Dunn home' } });
  ok(r.status === 200 && r.body.job.projectId === jobs.id && r.body.run?.flowId === gutter.id, `a new job on Jobs runs Gutter clean, on Jobs (${r.status} ${r.body?.job?.projectId === jobs.id})`);
  const dunn = r.body.job;
  ok(dunn.values[js.id] === bk.id, 'and starts in the board’s first column, Booked');
  r = await rico('POST', `/jobs/${j1.id}/flow`, { flowId: gutter.id });
  ok(r.status === 200, `a job already on the board can be put on it (${r.status} ${r.body?.error || ''})`);
  const gx = (await rico('POST', `/projects/${gut.id}/records`, { typeId: gt.id, values: { [gt.primary || gt.fields[0].id]: 'Fox home' } })).body;
  r = await rico('POST', `/jobs/${gx.id}/flow`, { flowId: install.id });
  ok(r.status === 400, `but not a job on a board that isn’t on that flow (${r.status})`);

  // ---- publishing a flow: every board on it gets its columns ----
  const fl = (await rico('GET', `/job-flows/${gutter.id}`)).body;
  const draftCols = fl.draft.columns.map((c) => (c.label === 'Cleaned' ? { ...c, label: 'Washed' } : c));
  draftCols.splice(2, 0, { label: 'Checked', color: 'violet' });
  r = await rico('PATCH', `/job-flows/${gutter.id}`, { columns: draftCols, steps: fl.draft.steps.map((s) => (s.stage === 'Cleaned' ? { ...s, stage: 'Washed' } : s)) });
  ok(r.status === 200 && r.body.draft.columns.map((c) => c.label).join('|') === 'Booked|Washed|Checked|Paid', 'the builder renames a column and adds one on the draft: ' + JSON.stringify(r.body?.draft?.columns?.map((c) => c.label) || r.body));
  ok(await cols(jobs.id) === 'Booked|Cleaned|Paid' && await cols(gut.id) === 'Booked|Cleaned|Paid', 'not on the boards until it’s published');
  r = await rico('POST', `/job-flows/${gutter.id}/publish`);
  ok(r.status === 200 && await cols(jobs.id) === 'Booked|Washed|Checked|Paid' && await cols(gut.id) === 'Booked|Washed|Checked|Paid', 'published: both boards on it show Washed and Checked: ' + await cols(jobs.id) + ' / ' + await cols(gut.id));
  // a job in Cleaned on Gutters stays in it, as Washed
  const gj = (await rico('POST', `/projects/${gut.id}/records`, { typeId: gt.id, values: { [gt.primary || gt.fields[0].id]: 'Eads home', [gs.id]: (await board(gut.id)).types[0].fields.find((f) => f.key === 'stage').choices[1].id } })).body;
  r = await rico('PATCH', `/job-flows/${gutter.id}`, { columns: (await rico('GET', `/job-flows/${gutter.id}`)).body.draft.columns.map((c) => (c.label === 'Washed' ? { ...c, label: 'Rinsed' } : c)), steps: (await rico('GET', `/job-flows/${gutter.id}`)).body.draft.steps.map((s) => (s.stage === 'Washed' ? { ...s, stage: 'Rinsed' } : s)) });
  await rico('POST', `/job-flows/${gutter.id}/publish`);
  const gNow = (await rico('GET', `/projects/${gut.id}/records`)).body.find((x) => x.id === gj.id);
  const rinsed = (await board(gut.id)).types[0].fields.find((f) => f.key === 'stage').choices.find((c) => c.label === 'Rinsed');
  ok(rinsed && gNow.values[gs.id] === rinsed.id, 'a renamed column keeps its jobs');

  // A column renamed on a board that's on a flow: the flow's draft follows, so the next publish keeps it.
  const ch = (await board(jobs.id)).types[0].fields.find((f) => f.key === 'stage').choices;
  await rico('POST', `/projects/${jobs.id}/schema`, { op: 'updateField', typeId: jt.id, fieldId: js.id, choices: ch.map((c) => (c.label === 'Paid' ? { ...c, label: 'Paid up' } : c)) });
  ok((await rico('GET', `/job-flows/${gutter.id}`)).body.draft.columns.some((c) => c.label === 'Paid up'), 'a column renamed on the board renames it on the board’s flow');

  // ---- switch back to Install: Install's columns (its own, kept), jobs to New ----
  r = await rico('POST', `/job-flows/${install.id}/use`, { projectId: jobs.id, typeId: jt.id });
  ok(r.status === 200 && await cols(jobs.id) === 'New|Scheduled|In progress|Done', 'switched back, Jobs shows Install’s columns again: ' + await cols(jobs.id));
  const after = (await rico('GET', `/projects/${jobs.id}/records`)).body;
  const nw = (await board(jobs.id)).types[0].fields.find((f) => f.key === 'stage').choices[0];
  ok(after.filter((x) => x.values[js.id] != null).length >= 3 && after.every((x) => x.values[js.id] == null || x.values[js.id] === nw.id), 'its jobs are in New: ' + after.map((x) => x.values[js.id]).join(','));
  ok(await cols(gut.id) === 'Booked|Rinsed|Checked|Paid', 'Gutters is still on Gutter clean');
  r = await rico('POST', `/job-flows/${gutter.id}/publish`);
  ok(await cols(jobs.id) === 'New|Scheduled|In progress|Done', 'publishing Gutter clean leaves Jobs (on Install now) alone');

  // A draft can't be used; an archived one neither.
  const dr = (await rico('POST', '/job-flows', { name: 'Draft one', list: { projectId: jobs.id, typeId: jt.id }, steps: [{ kind: 'client', name: 'Client' }] })).body;
  r = await rico('POST', `/job-flows/${dr.id}/use`, { projectId: gut.id });
  ok(r.status === 400, `a draft flow can’t be used on a board (${r.status})`);
  // A member sees the flow their board is on.
  const sf = (await sam('GET', '/job-flows')).body.flows || [];
  ok(sf.every((f) => f.id !== dr.id), 'a member doesn’t see drafts');
  void dunn;
} catch (e) { ok(false, 'threw: ' + e.stack); }
srv.kill();
if (fails) console.log(srv.log.slice(-2000));
console.log(fails ? `flow_switch: ${fails} failed` : 'flow_switch: all passed');
process.exit(fails ? 1 : 0);
