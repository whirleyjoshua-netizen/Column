// Options on a quote (the team audit, 2026-11-28: "No good/better/best options"): a price line can be optional (an
// add-on the customer can take). The quote's total is what isn't optional; the customer's page lists the add-ons with a
// box each (and what each adds), accepting with the ones ticked takes them (the total and the lines say so, and they're
// kept), and an invoice from the job has the lines taken, not the add-ons left out. The team can't tick for them.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/quote_options';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5510, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1', NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
for (let i = 0; i < 200; i++) { try { if ((await fetch(B + "/api/health")).ok) break; } catch {} await sleep(150); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Opt ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = call(r.body.token);
  const st = (await dana('GET', '/state')).body;
  await dana('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const p = (await dana('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  const tp = p.types.find((x) => x.key === 'trade_hvac');
  const priceF = tp.fields.find((f) => f.key === 'price');
  const job = (await dana('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { job: 'Chen replacement', price: { rows: [
    { id: 'base', desc: '3-ton AC, installed', qty: 1, price: 6500 },
    { id: 'uv', desc: 'UV light', qty: 1, price: 450, optional: true },
    { id: 'plan', desc: 'Comfort plan, a year', qty: 1, price: 189, optional: true, on: true },
  ] } } })).body;
  const rows = job.values[priceF.id].rows;
  ok(rows.find((x) => x.id === 'uv')?.optional === true && !rows.some((x) => x.on), 'lines can be optional, and the team can’t tick one for the customer');
  const recs = async () => { const y = await dana('GET', `/projects/${p.id}/records`); return y.body?.records || y.body || []; };
  const sent = (await dana('POST', `/records/${job.id}/share`, { hours: 0 })).body;
  const url = `${B}/q/${sent.share.token}`;
  const page = await (await fetch(url)).text();
  ok(/6,500/.test(page) && /UV light/.test(page) && /name="opt_uv"/.test(page) && /name="opt_plan"/.test(page) && /Accept quote · \$6,500/.test(page), 'the customer’s page: $6,500, and the two add-ons with a box each');
  ok(/\+\s?\$450/.test(page) && /\+\s?\$189/.test(page), 'with what each adds');
  const v = page.match(/name="v" value="([^"]+)"/)?.[1];
  r = await fetch(url + '/accept', { method: 'POST', body: new URLSearchParams({ name: 'Mei Chen', v, opt_uv: '1' }), redirect: 'manual' });
  ok(r.status === 303, '(setup) Mei accepts, with the UV light');
  const after = (await recs()).find((x) => x.id === job.id).values[priceF.id].rows;
  ok(after.find((x) => x.id === 'uv')?.on === true && !after.find((x) => x.id === 'plan')?.on, 'the UV light is taken, the plan isn’t');
  const q = ((await dana('GET', '/quotes')).body.quotes || []).find((x) => x.recordId === job.id);
  ok(q?.status === 'accepted' && q.total === 695000, 'accepted at $6,950 (the base and the UV light): ' + q?.total);
  const page2 = await (await fetch(url)).text();
  ok(/Accepted/.test(page2) && /UV light/.test(page2) && !/name="opt_/.test(page2), 'the page says accepted, with what was taken, and no boxes');
  const inv = (await dana('POST', `/records/${job.id}/invoices`, {})).body;
  const lines = (inv.lines || inv.invoice?.lines)?.rows || [];
  ok(lines.length === 2 && lines.some((x) => x.desc === 'UV light') && !lines.some((x) => x.desc.startsWith('Comfort plan')), 'the invoice has the base and the UV light, not the plan: ' + lines.map((x) => x.desc).join(', '));
  ok(((inv.total ?? inv.invoice?.total) === 695000), 'for $6,950');
} catch (e) {
  ok(false, 'threw: ' + e.stack);
} finally {
  srv.kill();
  if (fails) console.log(srv.log.slice(-1500));
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
}
