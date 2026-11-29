// Deposits on quotes (the owner, 2026-11-29: the deposit, and what happens on accepting, are the admins' to decide; the
// final invoice takes off what was paid). Settings → Quotes & invoices: a team deposit (a percent or an amount, or none)
// and after accepting either "pay" (the customer goes straight to paying it) or "invoice" (a deposit invoice is sent, to
// pay from its link). A quote can change it or turn it off (its price lines' deposit). Accepting makes the deposit
// invoice (sent, its own link, the job's stage untouched); the quote's page says the deposit and links to it. The job's
// next invoice has a line taking off what was paid on its deposits.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/quote_deposit';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5511, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1', NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
for (let i = 0; i < 200; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(150); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const vOf = async (u) => (await (await fetch(u)).text()).match(/name="v" value="([^"]+)"/)?.[1] || '';
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Dep ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = call(r.body.token);
  let st = (await dana('GET', '/state')).body;
  const ben = call((await call()('POST', '/auth', { mode: 'join', workspace: 'Dep ' + t, code: st.workspace.inviteCode, name: 'Ben Carter', email: `ben${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' })).body.token);
  await dana('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const cust = (await dana('POST', '/contacts', { name: 'Ann Olsen', email: `ann${t}@t.test` })).body;
  const p = (await dana('POST', '/projects', { template: 'trades', trades: ['concrete'] })).body;
  const tp = p.types.find((x) => x.key === 'trade_concrete');
  const priceF = tp.fields.find((f) => f.key === 'price');
  const invsOf = async (id) => { const y = (await dana('GET', `/records/${id}/invoices`)).body; return y?.invoices || y || []; };
  const job = async (name, deposit) => (await dana('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { job: name, customer: cust.id ?? cust.contact?.id, price: { rows: [{ desc: 'Driveway', qty: 1, price: 9000 }], ...(deposit !== undefined ? { deposit } : {}) } } })).body;
  const sendAccept = async (rec) => {
    const s = (await dana('POST', `/records/${rec.id}/share`, { hours: 0 })).body;
    const url = `${B}/q/${s.share.token}`;
    const page = await (await fetch(url)).text();
    const res = await fetch(url + '/accept', { method: 'POST', body: new URLSearchParams({ name: 'Ann Olsen', v: await vOf(url) }), redirect: 'manual' });
    return { url, page, res, after: await (await fetch(url)).text() };
  };

  // The admins decide.
  ok((await ben('PATCH', '/docs-settings', { deposit: { type: 'percent', value: 30 } })).status === 403, 'a member can’t set the deposit');
  ok((await dana('PATCH', '/docs-settings', { deposit: { type: 'percent', value: 130 } })).status === 400, 'a percent is up to 100');
  ok((await dana('PATCH', '/docs-settings', { depositAfter: 'later' })).status === 400, 'after accepting is pay or invoice');
  r = await dana('PATCH', '/docs-settings', { deposit: { type: 'percent', value: 30 }, depositAfter: 'invoice' });
  ok(r.status === 200 && r.body.deposit?.value === 30 && r.body.depositAfter === 'invoice', 'an owner sets a 30% deposit, sent as an invoice');

  // 30% of $9,000, as an invoice.
  const j1 = await job('Olsen driveway');
  let x = await sendAccept(j1);
  ok(/deposit of \$2,700/i.test(x.page), 'the quote says the deposit: $2,700');
  ok(x.res.status === 303 && new URL(x.res.headers.get('location'), B).pathname.startsWith('/q/'), 'accepting goes back to the quote (invoice mode)');
  let invs = await invsOf(j1.id);
  const dep = invs.find((y) => y.deposit);
  ok(dep && dep.total === 270000 && ['sent', 'viewed'].includes(dep.status) && !!dep.url, 'a $2,700 deposit invoice is made and sent: ' + JSON.stringify(dep || invs).slice(0, 200));
  ok(new RegExp(dep.url.split('/i/')[1]).test(x.after) && /Pay the \$2,700(\.00)? deposit/i.test(x.after), 'the accepted quote links to it');
  const stage = (rec) => { const f = tp.fields.find((y) => y.key === 'status'); return f.choices.find((c) => c.id === rec.values[f.id])?.label; };
  const recNow = async (id) => { const y = (await dana('GET', `/projects/${p.id}/records`)).body; return (y.records || y).find((z) => z.id === id); };
  ok(stage(await recNow(j1.id)) === 'Approved', 'the job is Approved, not Invoiced');
  // It's paid, then the final invoice takes it off.
  r = await dana('POST', `/invoices/${dep.id}/payments`, { amount: 2700, method: 'check' });
  ok(r.status === 200, '(setup) the deposit is paid by check');
  const fin = (await dana('POST', `/records/${j1.id}/invoices`, {})).body;
  const fl = (fin.lines || fin.invoice?.lines)?.rows || [];
  ok(fl.some((y) => /Deposit paid/.test(y.desc) && y.price === -270000) && (fin.total ?? fin.invoice?.total) === 630000, 'the final invoice takes off the $2,700 paid: $6,300 left: ' + JSON.stringify(fl).slice(0, 200));

  // A quote can change it: a $500 deposit; and pay mode sends them straight to pay it.
  await dana('PATCH', '/docs-settings', { depositAfter: 'pay' });
  const j2 = await job('Lot 12 slab', { type: 'amount', value: 500 });
  x = await sendAccept(j2);
  const loc = x.res.headers.get('location') || '';
  invs = await invsOf(j2.id);
  const dep2 = invs.find((y) => y.deposit);
  ok(dep2?.total === 50000 && loc.includes('/i/') && dep2.url.endsWith(loc.split('/i/')[1]), 'a quote’s own $500 deposit; in pay mode accepting goes straight to paying it');
  // Or turn it off.
  const j3 = await job('Patio', { none: true });
  x = await sendAccept(j3);
  ok(!(await invsOf(j3.id)).some((y) => y.deposit) && !/deposit of/i.test(x.page), 'a quote with its deposit off: no deposit');
} catch (e) {
  ok(false, 'threw: ' + e.stack);
} finally {
  srv.kill();
  if (fails) console.log(srv.log.slice(-1500));
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
}
