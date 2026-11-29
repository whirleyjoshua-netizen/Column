// Getting paid on site (the team audit, 2026-11-28: "techs can't … collect payment on site"). The crew doesn't see
// prices, so they don't make invoices; the office sends one, and on the job the crew can let the customer pay it there:
// GET /records/:id/payhere gives whoever can see the job its unpaid sent invoices as a link and a QR code to scan, with
// no amounts (the customer's page shows those). Paid or void invoices and drafts aren't offered.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/pay_onsite';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5509, B = `http://127.0.0.1:${PORT}`;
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
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Pay ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = call(r.body.token);
  let st = (await dana('GET', '/state')).body;
  const join = async (name, n) => call((await call()('POST', '/auth', { mode: 'join', workspace: 'Pay ' + t, code: st.workspace.inviteCode, name, email: `${name.split(' ')[0].toLowerCase()}${t}@t.test`, password: 'longenough' + n, device: 'Mac', deviceId: 'd' + n })).body.token);
  const luis = await join('Luis Ortega', 2), jamie = await join('Jamie Park', 3);
  st = (await dana('GET', '/state')).body;
  const luisId = st.workspace.members.find((m) => m.name === 'Luis Ortega').id;
  await dana('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true }, visibility: 'own' });
  const cust = (await dana('POST', '/contacts', { name: 'Ann Olsen', email: `ann${t}@t.test` })).body;
  const p = (await dana('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  const tp = p.types.find((x) => x.key === 'trade_hvac');
  const job = (await dana('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { job: 'Olsen repair', customer: cust.id ?? cust.contact?.id, crew: luisId, price: { rows: [{ desc: 'Repair', qty: 1, price: 815 }] } } })).body;
  ok(((await luis('GET', `/records/${job.id}/payhere`)).body?.invoices || []).length === 0, 'with no invoice sent, there’s nothing to pay yet');
  const inv = (await dana('POST', `/records/${job.id}/invoices`, {})).body;
  const invId = inv.id ?? inv.invoice?.id;
  ok(((await luis('GET', `/records/${job.id}/payhere`)).body?.invoices || []).length === 0, 'a draft isn’t offered');
  await dana('POST', `/invoices/${invId}/send`, {});
  r = await luis('GET', `/records/${job.id}/payhere`);
  const x = r.body?.invoices?.[0];
  ok(r.status === 200 && x && /\/i\//.test(x.url) && /^data:image\/svg\+xml;base64,/.test(x.qr) && !!x.number, 'Luis, on the job, gets the sent invoice’s pay link and a QR code: ' + JSON.stringify(x || r.body).slice(0, 120));
  ok(!/815|81500|total|balance|amount/i.test(JSON.stringify(r.body)), 'with no amount in it');
  ok((await jamie('GET', `/records/${job.id}/payhere`)).status === 404, 'someone who can’t see the job gets nothing');
  ok((await fetch(x.url)).status === 200, 'the link opens the customer’s invoice page');
} catch (e) {
  ok(false, 'threw: ' + e.stack);
} finally {
  srv.kill();
  if (fails) console.log(srv.log.slice(-1500));
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
}
