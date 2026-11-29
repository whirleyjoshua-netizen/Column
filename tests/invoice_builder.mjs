// The invoice builder's server side (the owner, 2026-11-29: "the build out full of the quotes and invoices like
// servicetitan"). An invoice can have a payment schedule (installments, a fixed amount or a percent each, with due
// days): the customer's page lists it, and what the Pay button takes is what's due now. Reminders the team turns on
// (days after it's due) go out once each while it's owed. The invoice, or a reminder, is emailed from the builder only
// on an OK (shown first). The builder's preview is the invoice in its template.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/invoice_builder';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5574, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const env = { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1', NODE_ENV: 'test', INVOICE_CHECK_MS: '400' };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env, stdio: ['ignore', 'pipe', 'pipe'] });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
let up = false;
for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(B + '/api/health')).ok; } catch {} if (!up) await sleep(150); }
if (!up) { console.log('FAIL the server didn’t start\n' + srv.log.slice(-2000)); process.exit(1); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const mailsTo = (to) => { const o = DIR + '/outbox'; return fs.existsSync(o) ? fs.readdirSync(o).map((f) => JSON.parse(fs.readFileSync(o + '/' + f, 'utf8'))).filter((m) => m.to === to) : []; };
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'IB ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = call(r.body.token);
  const st = (await rico('GET', '/state')).body;
  const sam = call((await call()('POST', '/auth', { mode: 'join', workspace: 'IB ' + t, code: st.workspace.inviteCode, name: 'Sam Reed', email: `sam${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' })).body.token);
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true, bills: true }, tz: 'UTC' });
  const annEmail = `ann${t}@t.test`;
  const c = (await rico('POST', '/contacts', { name: 'Ann Olsen', email: annEmail })).body;
  const inv = (await rico('POST', '/invoices', { contactId: c.id ?? c.contact?.id, title: 'Remodel', lines: { rows: [{ desc: 'Kitchen', qty: 1, price: 1000 }] } })).body;

  // 1. A payment schedule.
  for (const [schedule, why] of [
    [[{ label: 'All', amount: 1000 }], 'one payment isn’t a schedule'],
    [[{ amount: 0 }, { amount: 10 }], 'an amount of $0'],
    [[{ pct: 150 }, { pct: 10 }], 'a percent over 100'],
    [[{ amount: 900 }, { amount: 200 }, { amount: 50 }], 'payments that come to more than the total'],
    [[{ amount: 100, due: 'soon' }, { amount: 900 }], 'a due day that isn’t a date'],
  ]) ok((await rico('PATCH', `/invoices/${inv.id}`, { schedule })).status === 400, 'refused: ' + why);
  r = await rico('PATCH', `/invoices/${inv.id}`, { schedule: [{ label: 'Deposit', pct: 30, due: day(-1) }, { label: 'Midway', amount: 300, due: day(10) }, { label: 'Final', pct: 40, due: day(30) }] });
  const sch = r.body?.scheduleNow;
  ok(r.status === 200 && sch?.length === 3 && sch.map((x) => x.amount).join() === '30000,30000,40000' && sch[0].label === 'Deposit', 'a schedule: 30% ($300), $300, and the rest ($400): ' + JSON.stringify(sch?.map((x) => x.amount)));
  ok(r.body.payNow === 30000, 'what’s due now is the deposit, due yesterday: ' + r.body.payNow);
  r = await rico('POST', `/invoices/${inv.id}/payments`, { amount: '300', method: 'check' });
  ok(r.body?.scheduleNow?.[0]?.done && !r.body.scheduleNow[1].done && r.body.payNow === 30000, 'the deposit paid: due now is the next payment ($300, ahead of its day)');
  r = await rico('POST', `/invoices/${inv.id}/payments`, { amount: '100', method: 'cash' });
  ok(r.body?.scheduleNow?.[1]?.paid === 10000 && r.body.payNow === 20000, '$100 of the midway paid: $200 of it is due now');

  // 2. The customer's page lists it.
  r = await rico('POST', `/invoices/${inv.id}/send`);
  const tok = r.body?.url?.split('/i/')[1];
  const page = await (await fetch(`${B}/i/${tok}`)).text();
  ok(page.includes('Payment schedule') && page.includes('Deposit') && page.includes('✓ Paid') && page.includes('$100.00 paid') && page.includes('Final'), 'the customer’s page shows the schedule, with what’s paid of each');

  // 3. Emailing it from the builder: shown first, sent on the OK.
  r = await rico('POST', `/invoices/${inv.id}/email`, { kind: 'invoice' });
  ok(r.status === 428 && !!r.body?.confirm && !mailsTo(annEmail).length, 'Email it: first it says what would go, and nothing goes');
  r = await rico('POST', `/invoices/${inv.id}/email`, { kind: 'invoice', confirm: r.body.confirm });
  ok(r.status === 200 && r.body.emailed === true, 'on the OK it’s emailed: ' + JSON.stringify(r.body));
  ok(await (async () => { for (let i = 0; i < 20; i++) { if (mailsTo(annEmail).some((m) => m.tag === 'invoice')) return true; await sleep(100); } return false; })(), 'Ann gets the invoice email');
  const after = (await rico('GET', `/invoices/${inv.id}`)).body;
  ok(after.emails?.length === 1 && after.emails[0].kind === 'invoice' && after.emails[0].to === annEmail && after.emails[0].by === 'Rico Vega', 'the invoice keeps that it was emailed, to whom and by whom');
  r = await rico('POST', `/invoices/${inv.id}/email`, { kind: 'reminder' });
  r = await rico('POST', `/invoices/${inv.id}/email`, { kind: 'reminder', confirm: r.body?.confirm });
  ok(r.status === 200 && mailsTo(annEmail).some((m) => m.tag === 'payment-reminder'), 'a reminder can be emailed the same way');
  ok((await sam('POST', `/invoices/${inv.id}/email`, { kind: 'invoice' })).status === 403, 'a member without Invoices can’t');

  // 4. Reminders the team turned on.
  for (const [remind, why] of [[[100], 'a day over 90'], [[1, 2, 3, 4, 5], 'more than four'], ['x', 'not a list']]) ok((await rico('PATCH', `/invoices/${inv.id}`, { remind })).status === 400, 'refused: ' + why);
  const before = mailsTo(annEmail).filter((m) => m.tag === 'payment-reminder').length;
  r = await rico('PATCH', `/invoices/${inv.id}`, { remind: [7, 1], due: day(-2) });
  ok(r.status === 200 && r.body.remind.join() === '1,7', 'reminders 1 and 7 days after it’s due (it was due two days ago)');
  let n = 0;
  for (let i = 0; i < 30; i++) { n = mailsTo(annEmail).filter((m) => m.tag === 'payment-reminder').length; if (n > before) break; await sleep(200); }
  ok(n === before + 1, 'the 1-day reminder goes by itself, once: ' + (n - before));
  await sleep(1200);
  ok(mailsTo(annEmail).filter((m) => m.tag === 'payment-reminder').length === before + 1, 'and not again');
  const rem = (await rico('GET', `/invoices/${inv.id}`)).body;
  ok(rem.reminded?.['1']?.state === 'sent' && !rem.reminded['7'] && rem.emails.some((e) => e.kind === 'reminder' && e.auto), 'the invoice keeps it: the 1-day one sent, the 7-day one to come');
  const mail = mailsTo(annEmail).filter((m) => m.tag === 'payment-reminder').at(-1);
  ok(/was due/.test(JSON.stringify(mail)), 'an overdue reminder says it was due');
  // Paid in full: no more.
  await rico('POST', `/invoices/${inv.id}/payments`, { amount: '600', method: 'check' });
  await rico('PATCH', `/invoices/${inv.id}`, { due: day(-8) });
  await sleep(1200);
  ok(mailsTo(annEmail).filter((m) => m.tag === 'payment-reminder').length === before + 1, 'once it’s paid, the 7-day reminder doesn’t go');

  // 5. The builder's preview.
  r = await rico('GET', `/money-templates/invoice-sheet/${inv.id}`);
  ok(r.status === 200 && r.body.html.includes('Kitchen') && r.body.html.includes('INVOICE') && r.body.html.includes('dl-page'), 'the builder’s preview is the invoice drawn in its template');
  ok((await sam('GET', `/money-templates/invoice-sheet/${inv.id}`)).status === 403, 'not for a member without Invoices');
} catch (e) {
  ok(false, 'threw: ' + (e.stack || e));
} finally {
  srv.kill();
}
if (fails) console.log(srv.log.slice(-1500));
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
