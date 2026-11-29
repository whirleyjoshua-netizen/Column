// The owner's Home has the business's numbers (the team audit, 2026-11-28, step 6: "Today: nothing on your schedule"
// while three crews were out; nothing about $815 owed or $17,600 in quotes waiting). GET /home/business, for owners and
// admins: today's crew visits across the team (how many, and the next few: when, the job, who), what's owed on sent
// invoices (and how much is overdue), and quotes waiting for the customer (how many, their total). Members get 403.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/home_business';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5505, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1', NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
for (let i = 0; i < 100; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(150); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-time-zone': 'America/Los_Angeles', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Biz ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = call(r.body.token);
  let st = (await dana('GET', '/state')).body;
  const luis = call((await call()('POST', '/auth', { mode: 'join', workspace: 'Biz ' + t, code: st.workspace.inviteCode, name: 'Luis Ortega', email: `luis${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' })).body.token);
  st = (await dana('GET', '/state')).body;
  const luisId = st.workspace.members.find((m) => m.name === 'Luis Ortega').id;
  await dana('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
  const cust = (await dana('POST', '/contacts', { name: 'Ann Olsen', email: `ann${t}@t.test` })).body;
  const cid = cust.id ?? cust.contact?.id;
  const p = (await dana('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  const tp = p.types.find((x) => x.key === 'trade_hvac');
  const job = async (name, price) => (await dana('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { job: name, customer: cid, ...(price ? { price: { rows: [{ desc: 'Work', qty: 1, price }] } } : {}) } })).body;
  const j1 = await job('Chen no-cool'), j2 = await job('Whitfield tune-up'), j3 = await job('Olsen repair', 815);
  await dana('POST', `/records/${j1.id}/visits`, { kind: 'Repair', date: today, start: 840, end: 960, memberIds: [luisId] });
  await dana('POST', `/records/${j2.id}/visits`, { kind: 'Tune-up', date: today, start: 600, end: 690, memberIds: [luisId] });
  // An invoice sent and not paid: $815 owed.
  const inv = (await dana('POST', `/records/${j3.id}/invoices`, {})).body;
  r = await dana('POST', `/invoices/${inv.id ?? inv.invoice?.id}/send`, {});
  // A quote waiting: $9,000.
  const q = await job('Park reroof', 9000);
  await dana('POST', `/records/${q.id}/share`, { hours: 0 });

  r = await dana('GET', '/home/business');
  const b = r.body || {};
  ok(r.status === 200 && b.visits?.count === 2, 'the owner sees today’s crew visits across the team: ' + JSON.stringify(b.visits));
  ok(b.visits?.next?.[0]?.start === 600 && /Whitfield/.test(b.visits.next[0].job) && b.visits.next[0].who.includes('Luis Ortega'), 'the next ones first, with the job and who');
  ok(b.owed?.total === 81500 && b.owed.count === 1, 'what’s owed on sent invoices: $815: ' + JSON.stringify(b.owed));
  ok(b.quotes?.count === 1 && b.quotes.total === 900000, 'quotes waiting for the customer: 1, $9,000: ' + JSON.stringify(b.quotes));
  ok((await luis('GET', '/home/business')).status === 403, 'a member can’t see it');
} catch (e) {
  ok(false, 'threw: ' + e.stack);
} finally {
  srv.kill();
  if (fails) console.log(srv.log.slice(-1500));
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
}
