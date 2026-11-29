// Quotes, Invoices and Budgets as their own Workspace tabs (the owner, 2026-11-29: "some workflow might only need
// invoice no quote, some might need budget only, so admin should be able to decide per role what financial tool it or a
// member sees"; and a new invoice or quote "straight from the page, not just through jobs"). Each is a switch a role
// gives (quotes, invoices, budgets; owners and admins have them all): with it, that person sees and works that page
// (and the prices it needs). An invoice can be made for a customer with no job: POST /invoices { contactId, title, lines }.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/finance_tabs';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5513, B = `http://127.0.0.1:${PORT}`;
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
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Fin ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = call(r.body.token);
  let st = (await dana('GET', '/state')).body;
  const join = async (name, n) => call((await call()('POST', '/auth', { mode: 'join', workspace: 'Fin ' + t, code: st.workspace.inviteCode, name, email: `${name.split(' ')[0].toLowerCase()}${t}@t.test`, password: 'longenough' + n, device: 'Mac', deviceId: 'd' + n })).body.token);
  const priya = await join('Priya Shah', 2), rosa = await join('Rosa Diaz', 3), luis = await join('Luis Ortega', 4);
  st = (await dana('GET', '/state')).body;
  const idOf = (n) => st.workspace.members.find((m) => m.name === n).id;
  await dana('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true, bills: true } });
  const billing = (await dana('POST', '/roles', { name: 'Billing', memberIds: [idOf('Priya Shah')] })).body.roles.find((x) => x.name === 'Billing');
  const est = (await dana('POST', '/roles', { name: 'Estimator', memberIds: [idOf('Rosa Diaz')] })).body.roles.find((x) => x.name === 'Estimator');
  ok((await dana('PATCH', '/roles/' + billing.id, { access: { invoices: true } })).status === 200, 'a role can give Invoices');
  await dana('PATCH', '/roles/' + est.id, { access: { quotes: true, budgets: true } });
  const acc = async (C) => (await C('GET', '/state')).body.workspace.myAccess;
  ok((await acc(priya)).invoices === true && (await acc(priya)).quotes === false, 'Priya (Billing) has Invoices, not Quotes');
  ok((await acc(rosa)).quotes === true && (await acc(rosa)).budgets === true && (await acc(rosa)).invoices === false, 'Rosa (Estimator) has Quotes and Budgets, not Invoices');
  ok((await acc(luis)).invoices === false && (await acc(luis)).quotes === false && (await acc(luis)).budgets === false, 'Luis, with no role, has none of them');
  ok((await acc(dana)).invoices && (await acc(dana)).quotes && (await acc(dana)).budgets, 'an owner has them all');

  // Invoices: a new one for a customer, with no job.
  const cust = (await dana('POST', '/contacts', { name: 'Ann Olsen', email: `ann${t}@t.test` })).body;
  const cid = cust.id ?? cust.contact?.id;
  ok((await luis('POST', '/invoices', { contactId: cid, title: 'Service call', lines: { rows: [{ desc: 'Service call', qty: 1, price: 95 }] } })).status === 403, 'Luis can’t make an invoice');
  r = await priya('POST', '/invoices', { contactId: cid, title: 'Service call', lines: { rows: [{ desc: 'Service call', qty: 1, price: 95 }] } });
  const inv = r.body;
  ok(r.status === 200 && inv.total === 9500 && !inv.recordId && inv.to?.name === 'Ann Olsen' && inv.status === 'draft', 'Priya makes a $95 invoice for Ann, with no job: ' + JSON.stringify(r.body).slice(0, 160));
  ok((await priya('POST', `/invoices/${inv.id}/send`, {})).body?.status === 'sent', 'and sends it');
  ok(((await priya('GET', '/invoices')).body || []).some((x) => x.id === inv.id), 'it’s in her Invoices');
  ok((await luis('GET', '/invoices')).status === 403 && (await rosa('GET', '/invoices')).status === 403, 'Luis and Rosa (no Invoices) can’t see the team’s invoices');
  ok((await priya('POST', '/invoices', { contactId: 'nope', title: 'x', lines: { rows: [{ desc: 'x', qty: 1, price: 1 }] } })).status === 404, 'an invoice is for one of the team’s contacts');

  // Quotes: Rosa sees the team's quotes and sends one; Priya doesn't see them.
  const p = (await dana('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  const tp = p.types.find((x) => x.key === 'trade_hvac');
  const job = (await rosa('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { job: 'Chen replacement', customer: cid, price: { rows: [{ desc: 'AC', qty: 1, price: 6500 }] } } })).body;
  r = await rosa('POST', `/records/${job.id}/share`, { hours: 0 });
  ok(r.status === 200 && !!r.body.share?.token, 'Rosa (Quotes) sends a quote');
  ok(((await rosa('GET', '/quotes')).body?.quotes || []).some((x) => x.recordId === job.id), 'and sees it in Quotes');
  ok((await priya('GET', '/quotes')).status === 403 && (await luis('GET', '/quotes')).status === 403, 'Priya and Luis (no Quotes) can’t see the team’s quotes');

  // Items (the business's price list, used on quotes and invoices) go with them: Rosa (Quotes) and Priya (Invoices) use
  // them, Luis doesn't.
  ok((await rosa('POST', '/job-items', { name: 'Capacitor 45/5', price: 85 })).status === 200, 'Rosa (Quotes) adds an item to Items');
  ok(((await priya('GET', '/job-items')).body?.items || []).some((x) => x.name === 'Capacitor 45/5'), 'Priya (Invoices) sees it');
  ok((await luis('GET', '/job-items')).status === 403, 'Luis can’t');
  // Budgets: the business's, for whoever the role gives them to.
  ok((await luis('PUT', '/budgets', { scope: 'business', category: 'Fuel', limit: 400 })).body?.scope !== 'business', 'Luis can’t set a business budget');
  r = await rosa('PUT', '/budgets', { scope: 'business', category: 'Materials', limit: 2000 });
  ok(r.status === 200 && r.body.scope === 'business', 'Rosa (Budgets) sets a business budget');
  ok(((await rosa('GET', '/state')).body.budgets || []).some((x) => x.category === 'Materials' && x.scope === 'business'), 'and sees it');
  ok(!((await luis('GET', '/state')).body.budgets || []).some((x) => x.scope === 'business'), 'Luis doesn’t see the business’s budgets');
} catch (e) {
  ok(false, 'threw: ' + e.stack);
} finally {
  srv.kill();
  if (fails) console.log(srv.log.slice(-1500));
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
}
