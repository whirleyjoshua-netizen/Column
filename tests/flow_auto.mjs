// Jobs are on their board's flow by themselves (the owner, 2026-11-29: "if the job card is on a board with a job flow it
// should automatically be a part of that job flow, it shouldn't have to JOIN … a blank board with no custom job flow
// doesn't have those features"). Every way a job is made on a flow board starts it on the board's flow: the app's
// records POST, /jobs (with no flow, or another flow asked), the public API, an import. A job made further along lands
// at its column's step with nothing earlier sent. A blank board's jobs have no run. Jobs from before a board had its
// flow get on it at their column, nothing sent for the past: when the flow is published, when the board is switched
// (a job on the old flow moves with it), and at start-up for boards from before flows were picked per board.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/flow_auto';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5544, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
let srv;
const start = async () => {
  srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1', NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
  for (let i = 0; i < 100; i++) { try { if ((await fetch(B + '/api/health')).ok) return true; } catch {} await sleep(150); }
  return false;
};
const stop = async () => { srv.kill(); await new Promise((r) => srv.once('exit', r)); };
if (!(await start())) { console.log('FAIL the server didn’t start\n' + srv.log.slice(-2000)); process.exit(1); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'FAU ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const tok = r.body.token;
  let rico = call(tok);
  const st = (await rico('GET', '/state')).body;
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const sam = call((await call()('POST', '/auth', { mode: 'join', workspace: 'FAU ' + t, code: st.workspace.inviteCode, name: 'Sam', email: `sam${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' })).body.token);

  // A board with jobs from before it had a flow, and a blank board.
  const jobs = (await rico('POST', '/projects', { template: 'board', name: 'Jobs', kind: 'job' })).body;
  const jt = jobs.types[0], js = jt.fields.find((f) => f.key === 'stage'), prim = jt.primary || jt.fields[0].id;
  const ch = (l) => js.choices.find((c) => c.label === l).id;
  const blank = (await rico('POST', '/projects', { template: 'board', name: 'Plain', kind: 'job' })).body;
  const bt = blank.types[0];
  const rec = async (p, ty, name, stage) => (await rico('POST', `/projects/${p.id}/records`, { typeId: ty.id, values: { [ty.primary || ty.fields[0].id]: name, ...(stage ? { [ty.fields.find((f) => f.key === 'stage').id]: ty.fields.find((f) => f.key === 'stage').choices.find((c) => c.label === stage).id } : {}) } })).body;
  const runOf = async (id) => (await rico('GET', `/jobs/${id}/run`)).body?.run || null;
  const old1 = await rec(jobs, jt, 'Old one', 'New'), old2 = await rec(jobs, jt, 'Old two', 'Scheduled');
  ok(!(await runOf(old1.id)) && !(await runOf(old2.id)), 'before the board has a flow, its jobs have no run');

  // ---- the flow is published: the board is on it, and its jobs get on it at their column ----
  const steps = [{ kind: 'client', name: 'Client' }, { kind: 'custom', name: 'Book it', stage: 'Scheduled' }, { kind: 'custom', name: 'Do it', stage: 'In progress' }, { kind: 'review', name: 'Review' }];
  const f = (await rico('POST', '/job-flows', { name: 'Install', list: { projectId: jobs.id, typeId: jt.id }, steps })).body;
  r = await rico('POST', `/job-flows/${f.id}/publish`);
  ok(r.status === 200, 'Install published');
  let run1 = await runOf(old1.id), run2 = await runOf(old2.id);
  ok(run1?.flowId === f.id && run2?.flowId === f.id, 'its jobs from before are on it now, nobody joined them');
  ok(run2.steps[1].state === 'current' && run2.steps[0].state !== 'current', `a job in Scheduled is at the step for Scheduled (${run2.steps.map((s) => s.state).join(',')})`);

  // ---- every way a job is made ----
  const n1 = await rec(jobs, jt, 'Ames home');
  let rn = await runOf(n1.id);
  ok(rn?.flowId === f.id && rn.steps[0].state === 'current' && rn.status === 'active', 'a job added on the board (records POST) starts on its flow, at the first step');
  const n2 = await rec(jobs, jt, 'Burns home', 'In progress');
  rn = await runOf(n2.id);
  ok(rn?.flowId === f.id && rn.steps[2].state === 'current' && rn.steps[0].state === 'skipped', `one made in In progress lands at its step, the steps before set aside (${rn?.steps.map((s) => s.state).join(',')})`);
  r = await sam('POST', `/projects/${jobs.id}/records`, { typeId: jt.id, values: { [prim]: 'Cole home' } });
  rn = await runOf(r.body.id);
  ok(rn?.flowId === f.id, 'a member’s job is on it too');
  r = await rico('POST', '/jobs', { list: { projectId: jobs.id, typeId: jt.id }, values: { [prim]: 'Dunn home' } });
  ok(r.status === 200 && r.body.run?.flowId === f.id, `/jobs with no flow asked starts on the board’s (${r.status} ${r.body?.run?.flowId === f.id})`);
  // another board's flow asked for a job on this board: the board's
  const gut = (await rico('POST', '/projects', { template: 'board', name: 'Gutters', kind: 'job' })).body;
  const g = (await rico('POST', '/job-flows', { name: 'Gutter', list: { projectId: gut.id, typeId: gut.types[0].id }, steps: [{ kind: 'client', name: 'Client' }] })).body;
  await rico('POST', `/job-flows/${g.id}/publish`);
  r = await rico('POST', '/jobs', { flowId: g.id, list: { projectId: jobs.id, typeId: jt.id }, values: { [prim]: 'Eads home' } });
  ok(r.status === 200 && r.body.job.projectId === jobs.id && r.body.run?.flowId === f.id, 'a job asked on another flow but made on this board runs this board’s');
  // the public API
  const key = (await rico('POST', '/integrations/keys', { name: 'flow auto' })).body;
  const v1 = await fetch(`${B}/api/v1/projects/${jobs.id}/${jt.key}/records`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key.token }, body: JSON.stringify({ fields: { [jt.fields.find((x) => x.id === prim).key]: 'Fox home' } }) });
  const vb = await v1.json().catch(() => null);
  ok(v1.status < 300 && (await runOf(vb.id))?.flowId === f.id, `a job made through the public API is on it (${v1.status})`);
  // an import
  r = await rico('POST', `/projects/${jobs.id}/import`, { typeId: jt.id, rows: [{ [prim]: 'Gray home' }] });
  const gray = (await rico('GET', `/projects/${jobs.id}/records`)).body.find((x) => x.values[prim] === 'Gray home');
  ok(gray && (await runOf(gray.id))?.flowId === f.id, `an imported job is on it (${r.status})`);

  // ---- a blank board: no flow, no run ----
  const p1 = await rec(blank, bt, 'Plain job');
  ok(!(await runOf(p1.id)), 'a job on a board with no flow has no run');
  ok((await rico('GET', '/state')).body.projects.find((p) => p.id === blank.id).flowId == null, 'and the board has none');

  // ---- switching the board: its jobs move to the new flow at their column ----
  const before = await runOf(n1.id);
  r = await rico('GET', `/job-flows/${g.id}/use?projectId=${jobs.id}&typeId=${jt.id}`);
  ok(r.status === 200 && r.body.join >= 8, `switching says how many jobs go on the new flow (${r.body?.join})`);
  r = await rico('POST', `/job-flows/${g.id}/use`, { projectId: jobs.id, typeId: jt.id });
  ok(r.status === 200 && r.body.onFlow >= 8, `switched: its jobs are on Gutter (${r.body?.onFlow})`);
  rn = await runOf(n1.id);
  ok(rn?.flowId === g.id && rn.id !== before.id, 'a job that was on Install runs Gutter now');
  ok((await rico('GET', '/state')).body.campaigns?.find?.((c) => c.id === before.id)?.status !== 'active', 'its Install run is over');
  // explicit No flow is kept
  r = await rico('PATCH', `/projects/${jobs.id}`, { flowId: null });
  ok(r.status === 200, 'No flow on the board');

  const nf = (await rico('POST', '/projects', { template: 'board', name: 'Kept plain', kind: 'job' })).body;
  await rico('PATCH', `/projects/${nf.id}`, { flowId: null });
  const nj = await rec(nf, nf.types[0], 'Plain on purpose');
  const nff = (await rico('POST', '/job-flows', { name: 'Not here', list: { projectId: nf.id, typeId: nf.types[0].id }, steps: [{ kind: 'client', name: 'Client' }] })).body;
  await rico('POST', `/job-flows/${nff.id}/publish`);
  ok((await rico('GET', '/state')).body.projects.find((p) => p.id === nf.id).flowId == null && !(await runOf(nj.id)), 'a board set to No flow stays so when a flow built on it is published');

  // ---- start-up: a board from before flows were picked per board ----
  const old = (await rico('POST', '/projects', { template: 'board', name: 'Legacy', kind: 'job' })).body;
  const lt = old.types[0];
  const lf = (await rico('POST', '/job-flows', { name: 'Legacy flow', list: { projectId: old.id, typeId: lt.id }, steps: [{ kind: 'client', name: 'Client' }, { kind: 'custom', name: 'Book', stage: 'Scheduled' }, { kind: 'custom', name: 'Finish', stage: 'Done' }] })).body;
  await rico('POST', `/job-flows/${lf.id}/publish`);
  const lj = await rec(old, lt, 'Legacy job', 'Scheduled');
  await stop();
  const dbf = DIR + '/db.json';
  const d = JSON.parse(fs.readFileSync(dbf, 'utf8'));
  delete d.projects[old.id].flowId; // as boards were before
  for (const [id, c] of Object.entries(d.campaigns)) if (c.recordId === lj.id) { delete d.campaigns[id]; for (const [gid, gg] of Object.entries(d.goals)) if (gg.campaignId === id) delete d.goals[gid]; }
  fs.writeFileSync(dbf, JSON.stringify(d));
  ok(await start(), 'restarted');
  rico = call(tok);
  const ps = (await rico('GET', '/state')).body.projects;
  ok(ps.find((p) => p.id === old.id)?.flowId === lf.id, 'at start-up a board from before takes the flow built on it');
  rn = await runOf(lj.id);
  ok(rn?.flowId === lf.id && rn.steps[1].state === 'current', 'and its job is on it, at its column');
  ok(ps.find((p) => p.id === jobs.id)?.flowId == null, 'a board set to No flow stays without one');
  r = await rico('GET', '/jobs');
  ok(r.status === 200, 'Jobs still lists');
} catch (e) { ok(false, 'threw: ' + e.stack); }
srv.kill();
if (fails) console.log(srv.log.slice(-2500));
console.log(fails ? `flow_auto: ${fails} failed` : 'flow_auto: all passed');
process.exit(fails ? 1 : 0);
