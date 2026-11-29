// Deleted jobs go to a 30-day trash, with undo (the team audit, 2026-11-28: "Jamie permanently deleted a $7,400 job …
// There's no trash and no undo"). DELETE /records/:id moves the record aside with what goes with it (its visits, draft
// invoices, Checklist, flow runs), so it's gone from every list and calendar; GET /record-trash lists the team's
// (owners and admins); POST /record-trash/:id/restore puts it all back as it was; DELETE /record-trash/:id deletes it
// for good, as deleting did before (and so does the sweep, 30 days after).
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/job_trash';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5508, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
let srv;
const start = async () => {
  srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1', NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
  for (let i = 0; i < 100; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(150); }
};
const stop = () => new Promise((r) => { if (!srv || srv.exitCode !== null) return r(); srv.once('exit', r); srv.kill(); });
await start();
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-time-zone': 'America/Los_Angeles', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Trash ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = call(r.body.token);
  let st = (await dana('GET', '/state')).body;
  const ben = call((await call()('POST', '/auth', { mode: 'join', workspace: 'Trash ' + t, code: st.workspace.inviteCode, name: 'Ben Carter', email: `ben${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' })).body.token);
  st = (await dana('GET', '/state')).body;
  const benId = st.workspace.members.find((m) => m.name === 'Ben Carter').id;
  await dana('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const p = (await dana('POST', '/projects', { template: 'trades', trades: ['concrete'] })).body;
  const tp = p.types.find((x) => x.key === 'trade_concrete');
  const valF = tp.fields.find((f) => f.key === 'value');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
  const later = new Date(Date.now() + 3 * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
  const job = (await dana('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { job: 'Backyard pavers', [valF.id]: 7400, crew: benId, price: { rows: [{ desc: 'Pavers', qty: 1, price: 7400 }] } } })).body;
  await dana('POST', `/records/${job.id}/visits`, { kind: 'Pour', date: later, start: 420, end: 720, memberIds: [benId] });
  await dana('POST', `/records/${job.id}/invoices`, {});
  const recs = async (C = dana) => { const y = await C('GET', `/projects/${p.id}/records`); return y.body?.records || y.body || []; };
  const visitsOn = async () => ((await dana('GET', '/schedule?date=' + later)).body.visits || []).filter((v) => v.recordId === job.id);
  const steps = async () => ((await dana('GET', `/records/${job.id}/steps`)).body?.tasks || []);
  const invs = async () => ((await dana('GET', `/records/${job.id}/invoices`)).body?.invoices || (await dana('GET', `/records/${job.id}/invoices`)).body || []);
  ok((await visitsOn()).length === 1 && (await steps()).length > 0 && (await invs()).length === 1, '(setup) the job has a visit, its Checklist and a draft invoice');
  const nSteps = (await steps()).length;
  const value0 = (await recs()).find((x) => x.id === job.id).values[valF.id];
  const camp = (await dana('POST', '/campaigns', { name: 'Pavers push', recordId: job.id })).body;
  const campJob = async () => (await dana('GET', '/state')).body.campaigns.find((c) => c.id === camp.id)?.recordId ?? null;

  // Delete: to the trash.
  r = await dana('DELETE', '/records/' + job.id);
  ok(r.status === 200 && r.body.trashed === true, 'deleting the job puts it in the trash');
  ok(!(await recs()).some((x) => x.id === job.id), 'it’s gone from the board');
  ok((await visitsOn()).length === 0, 'and its visit from the schedule');
  ok(await campJob() === null, 'a campaign run for it keeps going, with no job (as deleting always did)');
  const tr = (await dana('GET', '/record-trash')).body;
  const item = tr.find?.((x) => x.id === job.id);
  ok(item && item.name === 'Backyard pavers' && item.by === 'Dana Brooks' && item.until > Date.now() + 29 * 864e5, 'the trash lists it, who deleted it, and until when (30 days): ' + JSON.stringify(item || tr).slice(0, 200));
  ok((await ben('GET', '/record-trash')).status === 403, 'a member can’t open the trash');
  ok((await ben('POST', `/record-trash/${job.id}/restore`)).status === 403, 'or restore');

  // Restore: everything back.
  r = await dana('POST', `/record-trash/${job.id}/restore`);
  ok(r.status === 200, 'an owner restores it');
  const back = (await recs()).find((x) => x.id === job.id);
  ok(!!back && back.values[valF.id] === value0, 'it’s on the board again, with its Value');
  ok((await visitsOn()).length === 1, 'its visit is back on the schedule');
  ok((await steps()).length === nSteps, 'its Checklist is back, step for step');
  ok((await invs()).length === 1, 'and its draft invoice');
  ok(await campJob() === job.id, 'and the campaign is the job’s again');
  ok(!(await dana('GET', '/record-trash')).body.some((x) => x.id === job.id), 'and it’s out of the trash');

  // Delete for good.
  await dana('DELETE', '/records/' + job.id);
  ok((await ben('DELETE', `/record-trash/${job.id}`)).status === 403, 'a member can’t delete it for good');
  r = await dana('DELETE', `/record-trash/${job.id}`);
  ok(r.status === 200 && !(await dana('GET', '/record-trash')).body.some((x) => x.id === job.id), 'deleting it for good takes it out of the trash');
  ok((await dana('POST', `/record-trash/${job.id}/restore`)).status === 404, 'and it can’t come back');
  ok((await dana('GET', `/records/${job.id}/steps`)).status === 404, 'its Checklist went with it');

  // The sweep: 30 days after, it's deleted for good.
  const job2 = (await dana('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { job: 'Old driveway' } })).body;
  await dana('POST', `/records/${job2.id}/visits`, { kind: 'Pour', date: today, start: 420, end: 720, memberIds: [benId] });
  await dana('DELETE', '/records/' + job2.id);
  await stop();
  const db = JSON.parse(fs.readFileSync(DIR + '/db.json', 'utf8'));
  ok(!!db.recordTrash?.[job2.id], '(setup) it’s kept in the trash on disk');
  db.recordTrash[job2.id].until = Date.now() - 1000;
  fs.writeFileSync(DIR + '/db.json', JSON.stringify(db));
  await start();
  await sleep(1500);
  ok(!(await dana('GET', '/record-trash')).body.some((x) => x.id === job2.id), 'after 30 days it’s deleted for good');
  ok(!((await dana('GET', '/schedule?date=' + today)).body.visits || []).some((v) => v.recordId === job2.id), 'with its visits');
} catch (e) {
  ok(false, 'threw: ' + e.stack);
} finally {
  await stop();
  if (fails) console.log(srv.log.slice(-1500));
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
}
