// One job system, quotes (the team audit, 2026-11-28, step 3): a trade job with price lines is its own quote. Sending
// it and the customer's answer are kept on the job (its link and answer), not as new stages on the trade's board (it
// used to add "Sent", "Viewed" and "Accepted" to the Status choices). Sending moves the job to Quoted if its list has
// it; accepting moves it to Approved (installers have it after Quoted now); neither moves a job backwards. The job
// shows in Jobs → Quotes with its customer.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/job_quote';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5501, B = `http://127.0.0.1:${PORT}`;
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
const vOf = async (u) => (await (await fetch(u)).text()).match(/name="v" value="([^"]+)"/)?.[1] || '';
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'JQ ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = call(r.body.token);
  const st = (await dana('GET', '/state')).body;
  await dana('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const cust = (await dana('POST', '/contacts', { name: 'Ann Olsen', email: `ann${t}@t.test`, phone: '555-0102' })).body;
  const custId = cust.id ?? cust.contact?.id;
  const p = (await dana('POST', '/projects', { template: 'trades', trades: ['concrete', 'roofing'] })).body;
  const T = (k) => p.types.find((x) => x.key === 'trade_' + k);
  const F = (tp, k) => tp.fields.find((f) => f.key === k);
  const stage = async (tp, id) => { const rec = (await dana('GET', `/projects/${p.id}/records`)).body; const list = rec.records || rec; const x = list.find((y) => y.id === id); const f = F(tp, 'status'); return f.choices.find((c) => c.id === x.values[f.id])?.label; };
  const proj = async () => { const y = (await dana('GET', '/projects')).body; return (y.projects || y).find((x) => x.id === p.id); };
  const labels = async (tp) => (await proj()).types.find((x) => x.id === tp.id).fields.find((f) => f.key === 'status').choices.map((c) => c.label);

  // Concrete (builders): Estimate → Approved.
  const con = T('concrete');
  const before = await labels(con);
  const job = (await dana('POST', `/projects/${p.id}/records`, { typeId: con.id, values: { job: 'Olsen driveway', customer: custId, price: { rows: [{ desc: 'Driveway, 600 sq ft', qty: 600, unit: 'sq ft', price: 15 }] } } })).body;
  ok(await stage(con, job.id) === 'Estimate', '(setup) a concrete job starts at Estimate');
  r = await dana('POST', `/records/${job.id}/share`, { hours: 0 });
  ok(r.status === 200 && !!r.body.share?.token, 'the job is sent as its own quote');
  const url = `${B}/q/${r.body.share.token}`;
  ok(JSON.stringify(await labels(con)) === JSON.stringify(before), 'sending adds no “Sent” stage to the board: ' + (await labels(con)).join(','));
  ok(await stage(con, job.id) === 'Estimate', 'and leaves it at Estimate (no Quoted stage on this list)');
  const page = await (await fetch(url)).text();
  ok(/Olsen driveway/.test(page) && /9,000/.test(page), 'the customer opens it: the job and its $9,000');
  ok(JSON.stringify(await labels(con)) === JSON.stringify(before), 'opening it adds no “Viewed” stage');
  const qs = (await dana('GET', '/quotes')).body?.quotes || [];
  const mine = qs.find((x) => x.id === job.id || x.recordId === job.id);
  ok(mine && /Ann Olsen/.test(JSON.stringify(mine)) && mine.status === 'pending', 'Jobs → Quotes lists it, waiting, with its customer: ' + JSON.stringify(mine || qs[0] || null).slice(0, 200));
  r = await fetch(url + '/accept', { method: 'POST', body: new URLSearchParams({ name: 'Ann Olsen', v: await vOf(url) }), redirect: 'manual' });
  ok(r.status === 303, '(setup) Ann accepts');
  ok(await stage(con, job.id) === 'Approved', 'accepting moves the job to Approved');
  ok(JSON.stringify(await labels(con)) === JSON.stringify(before), 'and adds no “Accepted” stage');
  const acc = ((await dana('GET', '/quotes')).body?.quotes || []).find((x) => x.id === job.id || x.recordId === job.id);
  ok(acc?.status === 'accepted', 'Jobs → Quotes shows it accepted');
  ok((await (await fetch(url)).text()).includes('Accepted'), 'the customer’s page says it’s accepted');

  // Roofing (installers): Lead → Quoted when sent → Approved when accepted.
  const roof = T('roofing');
  ok((await labels(roof)).join() === 'Lead,Measure booked,Measured,Quoted,Approved,Ordered,Scheduled,Installed,Invoiced,Paid', 'installers’ lists have Approved after Quoted: ' + (await labels(roof)).join());
  const rj = (await dana('POST', `/projects/${p.id}/records`, { typeId: roof.id, values: { job: 'Olsen reroof', customer: custId, price: { rows: [{ desc: 'Reroof', qty: 24, unit: 'sq', price: 450 }] } } })).body;
  const rr = (await dana('POST', `/records/${rj.id}/share`, { hours: 0 })).body;
  ok(await stage(roof, rj.id) === 'Quoted', 'sending a roofing job’s quote moves it from Lead to Quoted');
  const rurl = `${B}/q/${rr.share.token}`;
  await fetch(rurl + '/accept', { method: 'POST', body: new URLSearchParams({ name: 'Ann Olsen', v: await vOf(rurl) }), redirect: 'manual' });
  ok(await stage(roof, rj.id) === 'Approved', 'accepting moves it to Approved');

  // Never backwards: a job already Scheduled that's sent a revised quote stays Scheduled when it's accepted.
  const sf = F(roof, 'status');
  const late = (await dana('POST', `/projects/${p.id}/records`, { typeId: roof.id, values: { job: 'Olsen gutters', customer: custId, status: sf.choices.find((c) => c.label === 'Scheduled').id, price: { rows: [{ desc: 'Gutters', qty: 1, price: 1200 }] } } })).body;
  const lr = (await dana('POST', `/records/${late.id}/share`, { hours: 0 })).body;
  ok(await stage(roof, late.id) === 'Scheduled', 'a Scheduled job sent a quote stays Scheduled');
  const lurl = `${B}/q/${lr.share.token}`;
  await fetch(lurl + '/accept', { method: 'POST', body: new URLSearchParams({ name: 'Ann Olsen', v: await vOf(lurl) }), redirect: 'manual' });
  ok(await stage(roof, late.id) === 'Scheduled', 'and when accepted');

  // Declined: the job's stage doesn't change, and no Declined stage.
  const dj = (await dana('POST', `/projects/${p.id}/records`, { typeId: con.id, values: { job: 'Olsen patio', customer: custId, price: { rows: [{ desc: 'Patio', qty: 1, price: 3000 }] } } })).body;
  const dr = (await dana('POST', `/records/${dj.id}/share`, { hours: 0 })).body;
  const durl = `${B}/q/${dr.share.token}`;
  await fetch(durl + '/decline', { method: 'POST', body: new URLSearchParams({ reason: 'Too much' }), redirect: 'manual' });
  ok(await stage(con, dj.id) === 'Estimate' && !(await labels(con)).includes('Declined'), 'a declined quote leaves the job at Estimate, with no Declined stage');
  ok(((await dana('GET', '/quotes')).body?.quotes || []).find((x) => x.id === dj.id || x.recordId === dj.id)?.status === 'declined', 'and Jobs → Quotes shows it declined');
} catch (e) {
  ok(false, 'threw: ' + e.stack);
} finally {
  srv.kill();
  if (fails) console.log(srv.log.slice(-1500));
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
}
