// One job system, the pipeline (the team audit, 2026-11-28, step 3): Jobs → Overview counted only jobs on a Job Flow,
// so a team with ten jobs on its boards saw "0 to quote, 0 to book, 0 to invoice". Jobs not on a flow now count by
// their board stage: to quote (Lead, Estimate, Measured… with no quote out), to book (New, Approved, Ordered… with no
// visit coming), to invoice (Done, Complete, Installed… with no invoice), waiting for payment (Invoiced, or an
// invoice not paid). Jobs on a flow still count by their step. Members count only the jobs they see.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/job_pipeline';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5502, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1', NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
for (let i = 0; i < 100; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(150); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'JP ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = call(r.body.token);
  let st = (await dana('GET', '/state')).body;
  const luis = call((await call()('POST', '/auth', { mode: 'join', workspace: 'JP ' + t, code: st.workspace.inviteCode, name: 'Luis Ortega', email: `luis${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' })).body.token);
  st = (await dana('GET', '/state')).body;
  const luisId = st.workspace.members.find((m) => m.name === 'Luis Ortega').id;
  await dana('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true }, visibility: 'own' });
  const p = (await dana('POST', '/projects', { template: 'trades', trades: ['concrete', 'roofing', 'hvac'] })).body;
  const T = (k) => p.types.find((x) => x.key === 'trade_' + k);
  const F = (tp, k) => tp.fields.find((f) => f.key === k);
  const at = (tp, label) => F(tp, 'status').choices.find((c) => c.label === label).id;
  const make = async (k, name, label, extra = {}) => (await dana('POST', `/projects/${p.id}/records`, { typeId: T(k).id, values: { job: name, [F(T(k), 'status').id]: at(T(k), label), ...extra } })).body;
  const today = (await dana('GET', '/state')).body.today || new Date().toLocaleDateString('en-CA');
  const later = new Date(Date.now() + 4 * 864e5).toISOString().slice(0, 10);

  const lead = await make('roofing', 'Kim reroof', 'Lead');
  const quoted = await make('roofing', 'Park reroof', 'Lead', { price: { rows: [{ desc: 'Reroof', qty: 1, price: 9000 }] } });
  await dana('POST', `/records/${quoted.id}/share`, { hours: 0 }); // a quote out: waiting on the customer, not "to quote"
  const est = await make('concrete', 'Olsen driveway', 'Estimate');
  const appr = await make('concrete', 'Lot 12 slab', 'Approved');
  const apprBooked = await make('concrete', 'Lot 14 slab', 'Approved');
  await dana('POST', `/records/${apprBooked.id}/visits`, { kind: 'Pour', date: later, start: 420, end: 720, memberIds: [luisId] });
  const fresh = await make('hvac', 'Chen no-cool', 'New', { crew: luisId });
  const done = await make('hvac', 'Whitfield tune-up', 'Done', { crew: luisId });
  const inv = await make('hvac', 'Diaz repair', 'Invoiced');
  await make('hvac', 'Reyes repair', 'Paid');
  const todayJob = await make('hvac', 'Today job', 'Scheduled', { crew: luisId });
  await dana('POST', `/records/${todayJob.id}/visits`, { kind: 'Repair', date: today, start: 600, end: 660, memberIds: [luisId] });

  const ov = (await dana('GET', '/jobs/overview')).body;
  const has = (k, j) => (ov.lists?.[k] || []).includes(j.id);
  ok(has('quote', lead) && has('quote', est) && !has('quote', quoted), 'to quote: the Lead and the Estimate, not the one with a quote out: ' + JSON.stringify(ov.counts));
  ok(has('book', appr) && has('book', fresh) && !has('book', apprBooked), 'to book: Approved and New with no visit coming, not the one with a pour booked');
  ok(has('invoice', done), 'to invoice: the job that’s Done');
  ok(has('payment', inv), 'waiting for payment: the Invoiced job');
  ok(has('today', todayJob), 'booked today: the job with a visit today');
  ok(ov.counts.quote === 2 && ov.counts.book === 2 && ov.counts.invoice === 1 && ov.counts.payment === 1 && ov.counts.today === 1, 'the counts add up, and Paid is in none: ' + JSON.stringify(ov.counts));

  // Jobs to schedule (the dispatch board): jobs only, not a service plan or a customer's equipment (they have a
  // customer too; the team audit, step 6).
  const cust = (await dana('POST', '/contacts', { name: 'Mei Chen', phone: '555-0101' })).body;
  const cid = cust.id ?? cust.contact?.id;
  const plans = p.types.find((x) => x.key === 'plans'), equip = p.types.find((x) => x.key === 'equipment');
  ok(!!plans && !!equip, '(setup) the Jobs project has Service plans and Customer equipment');
  const plan = (await dana('POST', `/projects/${p.id}/records`, { typeId: plans.id, values: { plan: 'Chen comfort club', customer: cid } })).body;
  const unit = (await dana('POST', `/projects/${p.id}/records`, { typeId: equip.id, values: { name: 'Upstairs AC', customer: cid } })).body;
  const waiting = ((await dana('GET', '/schedule?date=' + today)).body.waiting || []).map((w) => w.recordId);
  ok(waiting.includes(appr.id) && !waiting.includes(plan.id) && !waiting.includes(unit.id), 'Jobs to schedule has the job to book, not the service plan or the customer’s AC');

  // A member counts only their jobs.
  const lv = (await luis('GET', '/jobs/overview')).body;
  ok(lv.counts.book === 1 && lv.counts.invoice === 1 && lv.counts.quote === 0 && lv.counts.payment === 0, 'Luis (members see only theirs) counts only his: ' + JSON.stringify(lv.counts));
} catch (e) {
  ok(false, 'threw: ' + e.stack);
} finally {
  srv.kill();
  if (fails) console.log(srv.log.slice(-1500));
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
}
