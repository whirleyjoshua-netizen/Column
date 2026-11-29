// The invoice builder (the owner, 2026-11-29: "the build out full of the quotes and invoices like servicetitan"). Money
// → Invoices → + New invoice picks the customer and opens its draft as a page of its own: title, lines, due day, a
// payment schedule, a payment recorded, emailed (shown first), reminders by themselves; the invoice as the customer sees
// it beside, redrawn as it changes; back to the list, and a row opens it again; tapping Money goes back to its page.
import * as FS from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/invoice_builder_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5575, APP = `http://127.0.0.1:${PORT}/`, CDP = 9975;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
try { (await import('node:child_process')).execSync(`pkill -f remote-debugging-port=${CDP}`); await sleep(400); } catch {}
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${DIR}/chrome`, '--no-first-run', '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, SKIP_SETUP: '1', PORT: String(PORT), DATA_DIR: DIR + '/data', MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
async function tab(url) {
  let t;
  for (let i = 0; i < 50 && !t; i++) { await sleep(200); try { t = await (await fetch(`http://127.0.0.1:${CDP}/json/new?` + url, { method: 'PUT' })).json(); } catch {} }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  let n = 0; const wait = new Map(); const errors = [];
  ws.on('message', (d) => { const m = JSON.parse(d); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
  const cmd = (method, params = {}) => new Promise((r) => { const id = ++n; wait.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  await cmd('Runtime.enable');
  const ev = async (expr) => { const r = await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.result?.exceptionDetails) throw new Error(expr.slice(0, 60) + ': ' + r.result.exceptionDetails.exception?.description); return r.result?.result?.value; };
  const until = async (expr, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(expr).catch(() => false)) return true; await sleep(100); } return false; };
  const mouse = async (type, x, y) => cmd('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' || type === 'mouseMoved' ? 1 : 0, clickCount: 1 });
  const pick = (sel, value) => ev(`(() => { const s = ${sel}; s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value === ${JSON.stringify(value)}; })()`);
  const tap = async (expr) => { const [x, y] = await ev(`(() => { const e = ${expr}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`); for (const ty of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cmd('Input.dispatchMouseEvent', { type: ty, x, y, button: 'left', buttons: ty === 'mousePressed' ? 1 : 0, clickCount: 1 }); await sleep(80); };
  return { ev, until, tap, mouse, cmd, pick, errors, close: () => ws.close() };
}



let A;
const SHOT = process.env.SHOT_DIR;
const shot = async (n) => { if (!SHOT) return; const r = await A.cmd('Page.captureScreenshot', { format: 'png' }); FS.writeFileSync(`${SHOT}/${n}.png`, Buffer.from(r.result.data, 'base64')); };
const mailsTo = (to) => { const o = DIR + '/data/outbox'; return FS.existsSync(o) ? FS.readdirSync(o).map((f) => JSON.parse(FS.readFileSync(o + '/' + f, 'utf8'))).filter((m) => m.to === to) : []; };
try {
  for (let i = 0; i < 200; i++) { try { if ((await fetch(APP + 'api/health')).ok) break; } catch {} await sleep(150); }
  const t = Date.now();
  const post = async (b) => (await fetch(APP + 'api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json();
  const auth = await post({ mode: 'create', workspace: 'IBU ' + t, name: 'Ada', email: `ada${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const api = async (m, p, body) => (await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth.token }, body: body ? JSON.stringify(body) : undefined })).json();
  const st = await api('GET', '/state');
  await api('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true, bills: true } });
  const annEmail = `ann${t}@t.test`;
  await api('POST', '/contacts', { name: 'Ann Olsen', email: annEmail, address: '9 Elm St' });
  A = await tab(APP);
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(auth.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('#tabs [data-tab=work]')`, 15000);
  await A.ev(`document.querySelector('#tabs [data-tab=work]').click(); true`);
  await A.until(`!!document.querySelector('#workTabs [data-tab=money]')`, 8000);
  await A.ev(`document.querySelector('#workTabs [data-tab=money]').click(); true`);
  await A.until(`!!document.querySelector('#tool [data-fin=invoices]')`, 8000);
  await A.ev(`document.querySelector('#tool [data-fin=invoices]').click(); true`);
  await A.until(`!!document.querySelector('#tool [data-act=new-invoice]')`, 8000);
  await A.ev(`document.querySelector('#tool [data-act=new-invoice]').click(); true`);
  await A.until(`[...document.querySelectorAll('#sheet .pj-pick-row')].some((b) => /Ann Olsen/.test(b.textContent))`, 8000);
  await A.ev(`[...document.querySelectorAll('#sheet .pj-pick-row')].find((b) => /Ann Olsen/.test(b.textContent)).click(); true`);
  ok(await A.until(`!!document.querySelector('#tool .ib') && document.querySelector('#tool [data-ib=to-name]')?.value === 'Ann Olsen' && document.querySelector('#tool [data-ib=to-email]')?.value === ${JSON.stringify(annEmail)}`, 10000), '+ New invoice opens Ann’s draft in the invoice builder, made out to her');
  const inv0 = (await api('GET', '/invoices'))[0];
  // Title and a line; the preview follows.
  await A.ev(`(() => { const i = document.querySelector('#tool [data-ib=title]'); i.value = 'Water heater'; i.dispatchEvent(new Event('change')); return true; })()`);
  await sleep(300);
  await A.ev(`document.querySelector('#tool [data-act=ib-add-line]').click(); true`);
  await A.until(`!!document.querySelector('#tool .ib tbody tr:last-child .desc')`);
  await A.ev(`(() => { const tr = document.querySelector('#tool .ib tbody tr:last-child'); const d = tr.querySelector('.desc'); d.value = '50-gal water heater, installed'; d.dispatchEvent(new Event('input')); const p = tr.querySelector('.price'); p.value = '1200'; p.dispatchEvent(new Event('input')); return true; })()`);
  ok(await A.until(`document.querySelector('#tool .ib .ib-tot').textContent === '$1,200.00'`), 'the total adds up as you type');
  ok(await A.until(`document.querySelector('#tool .qb-sheet').textContent.includes('50-gal water heater, installed') && document.querySelector('#tool .qb-sheet').textContent.includes('Water heater')`, 10000), 'and the invoice beside it shows the line and title');
  let inv = null;
  for (let i = 0; i < 20; i++) { inv = await api('GET', `/invoices/${inv0.id}`); if (inv.total === 120000) break; await sleep(200); }
  ok(inv.total === 120000 && inv.title === 'Water heater', 'saved: Water heater, $1,200');
  // A payment schedule: 50/50.
  await A.ev(`document.querySelector('#tool [data-act=ib-sch-add]').click(); true`);
  await A.until(`document.querySelectorAll('#tool .ib-sch-row').length === 2`);
  await A.ev(`(() => { const rows = document.querySelectorAll('#tool .ib-sch-row'); const l = rows[0].querySelector('input'); l.value = 'Deposit'; l.dispatchEvent(new Event('change')); document.querySelector('#tool [data-act=ib-sch-save]').click(); return true; })()`);
  for (let i = 0; i < 20; i++) { inv = await api('GET', `/invoices/${inv0.id}`); if (inv.schedule?.length === 2) break; await sleep(200); }
  ok(inv.scheduleNow?.map((x) => x.amount).join() === '60000,60000' && inv.scheduleNow[0].label === 'Deposit', 'Split into payments: two halves, the first called Deposit');
  ok(await A.until(`document.querySelector('#tool .ib-sched').textContent.includes('Their Pay button takes $600.00 now')`), 'and it says what their Pay button takes now');
  // A payment by hand.
  await A.ev(`(() => { const i = document.querySelector('#tool [data-ib=pay-amount]'); i.value = '600'; document.querySelector('#tool [data-act=ib-pay]').click(); return true; })()`);
  ok(await A.until(`document.querySelector('#tool [data-ib=status]')?.textContent === 'Part paid' && document.querySelector('#tool .ib-sched').textContent.includes('✓ paid')`, 8000), 'Record a payment: part paid, the deposit ticked off');
  // Email it: shown first, then sent.
  await A.ev(`document.querySelector('#tool [data-act=ib-email]').click(); true`);
  ok(await A.until(`!!document.querySelector('#sheet .send-ok') && document.querySelector('#sheet .send-ok').textContent.includes(${JSON.stringify(annEmail)})`, 8000), 'Email it shows what goes, to whom, before it goes');
  ok(!mailsTo(annEmail).length, '(nothing sent yet)');
  await A.ev(`[...document.querySelectorAll('#sheet .send-ok button')].find((b) => b.textContent === 'Send').click(); true`);
  let mails = [];
  for (let i = 0; i < 30 && !mails.length; i++) { await sleep(200); mails = mailsTo(annEmail).filter((m) => m.tag === 'invoice'); }
  ok(mails.length === 1, 'Send emails Ann the invoice');
  ok(await A.until(`(document.querySelector('#tool .ib-log')?.textContent || '').includes('Invoice sent to ' + ${JSON.stringify(annEmail)})`, 8000), 'and the builder lists it');
  // Reminders by themselves.
  await A.ev(`document.querySelector('#tool [data-remind="7"]').click(); true`);
  for (let i = 0; i < 20; i++) { inv = await api('GET', `/invoices/${inv0.id}`); if (inv.remind?.length) break; await sleep(200); }
  ok(inv.remind?.join() === '7', 'ticking “7 days late” turns that reminder on');
  await shot('invoice_builder');
  // Back to the list, and the row opens it again.
  await A.ev(`document.querySelector('#tool [data-act=ib-back]').click(); true`);
  await A.until(`!!document.querySelector('#tool .fin-inv-f')`, 8000);
  await A.ev(`[...document.querySelectorAll('#tool .fin-inv-f button')].find((b) => b.textContent === 'All').click(); true`);
  ok(await A.until(`!!document.querySelector('#tool .fin-inv[data-inv="${inv0.id}"]')`, 8000), '‹ Invoices goes back to the list, with it');
  await A.ev(`document.querySelector('#tool .fin-inv[data-inv="${inv0.id}"]').click(); true`);
  ok(await A.until(`document.querySelector('#tool [data-ib=title]')?.value === 'Water heater'`, 8000), 'tapping it opens it in the builder again');
  // Tapping Money goes back to its page.
  await A.ev(`document.querySelector('#workTabs [data-tab=money]').click(); true`);
  ok(await A.until(`!document.querySelector('#tool .ib') && !!document.querySelector('#tool .fin-tabs')`, 8000), 'tapping Money goes back to Money’s page');
  ok(A.errors.length === 0, 'no script errors' + (A.errors.length ? ': ' + A.errors.join(' | ').slice(0, 300) : ''));
} catch (e) {
  ok(false, 'threw: ' + e.stack);
} finally {
  A?.close();
  try { chrome.kill('SIGKILL'); } catch {}
  srv.kill();
  if (fails) console.log(srv.log.slice(-1200));
  console.log(fails ? `${fails} failed` : 'all passed');
  process.exit(fails ? 1 : 0);
}
