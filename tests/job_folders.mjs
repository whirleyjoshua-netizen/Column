// Each job's folder (the owner, 2026-11-29: "each job should default get a folder"), and what the Jobs list shows
// per job (its kind, client's phone and email, who's on it, its folder). A job's folder sits under Jobs in Folders &
// Docs and is for whoever sees the job.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/job_folders';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5521, B = `http://127.0.0.1:${PORT}`;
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
const doc = (title) => ({ type: 'text', doc: { title, blocks: [] } });
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'JF ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = call(r.body.token);
  const st = (await rico('GET', '/state')).body;
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true, contacts: true, docs: true, folders: true } });
  const join = async (name, n) => call((await call()('POST', '/auth', { mode: 'join', workspace: 'JF ' + t, code: st.workspace.inviteCode, name, email: `${name.toLowerCase()}${t}@t.test`, password: 'longenough' + n, device: 'Mac', deviceId: 'd' + n })).body.token);
  const sam = await join('Sam', 2), ana = await join('Ana', 3);
  const idOf = async (who) => (await who('GET', '/state')).body.me.memberId;
  const samId = await idOf(sam);
  const p = (await rico('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  const tp = p.types[0];
  const F = (k) => tp.fields.find((f) => f.key === k);
  const client = (await rico('POST', '/contacts', { name: 'Bill Moss', phone: '702-555-0101', email: 'bill@t.test' })).body;
  const cid = client.contact?.id || client.id;
  const kindF = tp.fields.find((f) => f.key === 'kind' && f.type === 'select');
  const mk = async (name, values = {}) => (await rico('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { [tp.primary]: name, ...values } })).body;
  const j1 = await mk('Bill · AC', { [F('customer').id]: cid, [F('crew').id]: F('crew').many ? [samId] : samId, ...(kindF ? { [kindF.id]: kindF.choices[0].id } : {}) });
  const j2 = await mk('Ann · Furnace');

  // ---- every job gets its folder ----
  const dirs = async (who) => (await who('GET', '/state')).body.workspace.dirs || [];
  let ds = await dirs(rico);
  const root = ds.find((d) => d.jobsRoot);
  const d1 = ds.find((d) => d.recordId === j1.id), d2 = ds.find((d) => d.recordId === j2.id);
  ok(!!root && root.name === 'Jobs' && !root.parentId, 'Folders & Docs has Jobs at the top');
  ok(d1?.parentId === root?.id && d1.name === 'Bill · AC' && d2?.parentId === root?.id, 'each new job has its folder inside, named for it');
  ok(ds.filter((d) => d.jobsRoot).length === 1, 'and Jobs is made once');
  r = await rico('POST', `/jobs/${j1.id}/folder`);
  ok(r.status === 200 && r.body.dirId === d1.id, `opening it gives the same folder (${r.status})`);

  // ---- the list's columns ----
  const jobs = (await rico('GET', '/jobs')).body;
  const row = (jobs.jobs || jobs).find((x) => x.id === j1.id);
  ok(row?.client?.id === cid && row.client.phone === '702-555-0101' && row.client.email === 'bill@t.test', `a job’s row has its client’s phone and email (${JSON.stringify(row?.client)})`);
  ok(row?.dirId === d1.id && row.crew?.includes('Sam') && Array.isArray(row.services), 'its folder, who’s on it, and its services');
  ok(!kindF || row.kind === kindF.choices[0].label, `and its kind of job (${row?.kind})`);

  // ---- a job's services (column-fe's) in its row ----
  const svc = (await rico('POST', '/services', { name: 'AC tune-up', checklist: ['Check refrigerant'], minutes: 60 })).body?.service;
  r = await rico('POST', '/jobs', { list: { projectId: p.id, typeId: tp.id }, serviceIds: [svc?.id], values: { job: 'Tune-up job' } });
  const j3 = r.body?.job;
  const rows3 = (await rico('GET', '/jobs')).body;
  const row3 = (rows3.jobs || rows3).find((x) => x.id === j3?.id);
  ok(row3?.services?.[0]?.name === 'AC tune-up', `a job made with a service shows it (${r.status} ${JSON.stringify(row3?.services)})`);
  ok((await dirs(rico)).some((d) => d.recordId === j3?.id), 'and it got its folder too');

  // ---- the client's phone and email: members get them one job at a time ----
  const sjobs = (await sam('GET', '/jobs')).body;
  const srow = (sjobs.jobs || sjobs).find((x) => x.id === j1.id);
  ok(srow?.client?.name === 'Bill Moss' && !JSON.stringify(sjobs).includes('702-555-0101') && !JSON.stringify(sjobs).includes('bill@t.test'), 'a member’s list has the client’s name, not their phone or email');
  r = await sam('GET', `/jobs/${j1.id}/client`);
  ok(r.status === 200 && r.body.client?.phone === '702-555-0101' && r.body.client.email === 'bill@t.test', `contacting the client of a job they see gives them (${r.status})`);
  r = await sam('GET', `/jobs/${j2.id}/client`);
  ok(r.status === 200 && r.body.client === null, 'a job with no client gives none');

  // ---- only for whoever sees the job ----
  await rico('PATCH', '/workspace', { visibility: 'own' });
  ds = await dirs(sam);
  ok(ds.some((d) => d.id === d1.id) && !ds.some((d) => d.id === d2.id) && ds.some((d) => d.jobsRoot), 'in a team set to only theirs, Sam sees his job’s folder, not the other');
  const inD2 = (await rico('POST', '/items', { ...doc('Ann’s measurements'), dirId: d2.id })).body;
  const inD1 = (await rico('POST', '/items', { ...doc('Bill’s photos'), dirId: d1.id })).body;
  const items = async (who) => (await who('GET', '/state')).body.items || [];
  const samItems = await items(sam);
  ok(samItems.some((x) => x.id === inD1.id) && !samItems.some((x) => x.id === inD2.id), 'what’s in a job’s folder goes only to those who see the job');
  ok((await ana('POST', `/jobs/${j1.id}/folder`)).status === 404, 'someone not on the job doesn’t get its folder');
  ok((await ana('GET', `/jobs/${j1.id}/client`)).status === 404, 'or its client’s phone and email');
  await rico('PATCH', '/workspace', { memberAccess: { docs: false } });
  ok((await sam('POST', `/jobs/${j1.id}/folder`)).status === 403, 'with Folders & Docs off for members, a member doesn’t either');
  await rico('PATCH', '/workspace', { memberAccess: { docs: true }, visibility: 'all' });
  ok((await dirs(ana)).some((d) => d.id === d2.id), 'in a team where everyone sees everything, everyone sees the jobs’ folders');
} catch (e) {
  console.log('FAIL ' + (e.stack || e));
  fails++;
} finally {
  srv.kill();
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
