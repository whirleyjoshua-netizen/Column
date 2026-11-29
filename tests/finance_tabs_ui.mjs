// Money in the app (the owner, 2026-11-29): one Workspace tab, Money, whose sub-tabs are the money pages this person is
// allowed (Finance's own, Quotes, Invoices, Budgets, Items, Reports): someone allowed only Invoices sees Money with just
// that. Quotes, Invoices and Items are out of Jobs' sub-tabs; + New invoice makes one for a customer with no job,
// + New quote makes the job and opens it on its Quote tab.
import * as FS from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/finance_tabs_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5514, APP = `http://127.0.0.1:${PORT}/`, CDP = 9958;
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
const finTabs = () => A.ev(`[...document.querySelectorAll('#tool .fin-tabs [data-fin]')].map((b) => b.dataset.fin).join(',')`);
const toMoney = async (k) => { await A.ev(`document.querySelector('#workTabs [data-tab=money]').click(); true`); await A.until(`!!document.querySelector('#tool .fin-tabs [data-fin=${k}]')`, 8000); await A.ev(`document.querySelector('#tool .fin-tabs [data-fin=${k}]').click(); true`); await sleep(300); };
const tabsShown = () => A.ev(`[...document.querySelectorAll('#workTabs [data-tab]')].filter((b) => !b.hidden && b.offsetParent).map((b) => b.dataset.tab).join(',')`);
try {
  for (let i = 0; i < 200; i++) { try { if ((await fetch(APP + 'api/health')).ok) break; } catch {} await sleep(150); }
  const t = Date.now();
  const post = async (b) => (await fetch(APP + 'api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json();
  const auth = await post({ mode: 'create', workspace: 'FT ' + t, name: 'Ada', email: `ada${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const api = async (m, p, body, tok = auth.token) => (await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: body ? JSON.stringify(body) : undefined })).json();
  let st = await api('GET', '/state');
  await api('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true, bills: true } });
  const priya = await post({ mode: 'join', workspace: 'FT ' + t, code: st.workspace.inviteCode, name: 'Priya', email: `priya${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  st = await api('GET', '/state');
  const pid = st.workspace.members.find((m) => m.name === 'Priya').id;
  const role = (await api('POST', '/roles', { name: 'Billing', memberIds: [pid] })).roles.find((x) => x.name === 'Billing');
  await api('PATCH', '/roles/' + role.id, { access: { invoices: true } });
  await api('POST', '/contacts', { name: 'Ann Olsen', email: `ann${t}@t.test` });
  await api('POST', '/projects', { template: 'trades', trades: ['hvac'] });
  A = await tab(APP);
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(auth.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('#tabs [data-tab=work]')`, 15000);
  await A.ev(`document.querySelector('#tabs [data-tab=work]').click(); true`);
  await A.until(`!!document.querySelector('#workTabs [data-tab=money]')`, 8000);
  let shown = await tabsShown();
  ok(shown.split(',').includes('money') && !['quotes', 'invoices', 'budgets'].some((k) => shown.split(',').includes(k)), 'an owner’s Workspace has one Money tab: ' + shown);
  await A.ev(`document.querySelector('#workTabs [data-tab=money]').click(); true`);
  await A.until(`!!document.querySelector('#tool .fin-tabs')`, 8000);
  ok(await finTabs() === 'overview,quotes,invoices,budgets,flow,bills,items,look', 'with every money page under it: ' + await finTabs());
  // Full size, Money has a sidebar (the owner, 2026-11-29): Overview, Quotes and Invoices first, then Tools: Budgets,
  // Profit & Loss (was In & out), Bills, Items, and Brand & look. Reports is in Overview.
  ok(await A.ev(`!!document.querySelector('#tool nav.mn-side') && !document.querySelector('#tool .seg.fin-tabs')`), 'at full size Money’s pages are a sidebar, not tabs along the top');
  ok(await A.ev(`[...document.querySelectorAll('#tool .mn-side .mn-main [data-fin]')].map((b) => b.dataset.fin).join()`) === 'overview,quotes,invoices', 'Overview, Quotes and Invoices are its main items');
  ok(await A.ev(`document.querySelector('#tool .mn-side .mn-tools .mn-h')?.textContent === 'Tools' && [...document.querySelectorAll('#tool .mn-side .mn-tools [data-fin]')].map((b) => b.dataset.fin).join() === 'budgets,flow,bills,items,look'`), 'and Budgets, Profit & Loss, Bills, Items and Brand & look are under Tools');
  ok(await A.ev(`document.querySelector('#tool [data-fin=flow] span:last-child').textContent === 'Profit & Loss'`), 'In & out is called Profit & Loss');
  await A.ev(`document.querySelector('#tool [data-fin=overview]').click(); true`);
  ok(await A.until(`!!document.querySelector('#tool .fin-period')`, 8000), 'Overview has the reports (profit for a period) in it');
  await A.ev(`document.querySelector('#tool [data-fin=look]').click(); true`);
  ok(await A.until(`!!document.querySelector('#tool [data-doc=depositType]') && !!document.querySelector('#tool [data-doc=business-name]') && !!document.querySelector('#tool .mn-logo-up') && !!document.querySelector('#tool .brand-colors')`, 8000), 'Brand & look has the logo, colours, business details and deposit');
  await A.ev(`(() => { document.querySelector('#tool [data-doc=footer]').value = 'Licensed and insured.'; [...document.querySelectorAll('#tool .docs-sec .btns button')].find((b) => b.textContent === 'Save').click(); return true; })()`);
  let ds = null;
  for (let i = 0; i < 30 && ds?.footer !== 'Licensed and insured.'; i++) { await sleep(200); ds = await api('GET', '/docs-settings'); }
  ok(ds?.footer === 'Licensed and insured.', 'and saves them');
  // Jobs no longer has them as sub-tabs.
  await A.ev(`document.querySelector('#workTabs [data-tab=jobs]').click(); true`);
  await A.until(`!!document.querySelector('#tool .jb-tabs')`, 8000);
  ok(await A.ev(`![...document.querySelectorAll('#tool .jb-tabs [data-jb]')].some((b) => ['quotes', 'invoices', 'items'].includes(b.dataset.jb))`), 'Jobs has no Quotes, Invoices or Items sub-tab: ' + await A.ev(`[...document.querySelectorAll('#tool .jb-tabs [data-jb]')].map((b) => b.dataset.jb).join(',')`));
  // + New invoice.
  await toMoney('invoices');
  ok(await A.until(`!!document.querySelector('#tool [data-act=new-invoice]')`, 8000), 'Money → Invoices has + New invoice');
  await A.ev(`document.querySelector('#tool [data-act=new-invoice]').click(); true`);
  await A.until(`[...document.querySelectorAll('#sheet .pj-pick-row')].some((b) => /Ann Olsen/.test(b.textContent))`, 8000);
  await A.ev(`[...document.querySelectorAll('#sheet .pj-pick-row')].find((b) => /Ann Olsen/.test(b.textContent)).click(); true`);
  // It opens in the invoice builder: a title and a line typed in.
  ok(await A.until(`!!document.querySelector('#tool .ib [data-ib=title]')`, 8000), 'the new invoice opens in the invoice builder');
  await A.ev(`(() => { const i = document.querySelector('#tool .ib [data-ib=title]'); i.value = 'Service call'; i.dispatchEvent(new Event('change')); return true; })()`);
  await sleep(400);
  await A.ev(`document.querySelector('#tool [data-act=ib-add-line]').click(); true`);
  await A.until(`!!document.querySelector('#tool .ib tbody tr:last-child .desc')`);
  await A.ev(`(() => { const tr = document.querySelector('#tool .ib tbody tr:last-child'); const d = tr.querySelector('.desc'); d.value = 'Service call'; d.dispatchEvent(new Event('input')); const p = tr.querySelector('.price'); p.value = '95'; p.dispatchEvent(new Event('input')); return true; })()`);
  let invs = [];
  for (let i = 0; i < 30 && !invs.some((x) => x.title === 'Service call' && x.total === 9500); i++) { await sleep(200); invs = await api('GET', '/invoices'); }
  const inv = invs.find((x) => x.title === 'Service call');
  ok(inv && inv.total === 9500 && !inv.recordId && inv.to?.name === 'Ann Olsen', 'it makes a $95 draft for Ann, with no job');
  // + New quote.
  await toMoney('quotes');
  ok(await A.until(`!!document.querySelector('#tool [data-act=new-quote]')`, 8000), 'Money → Quotes has + New quote');
  await A.ev(`document.querySelector('#tool [data-act=new-quote]').click(); true`);
  await A.until(`[...document.querySelectorAll('#sheet .pj-pick-row')].some((b) => /Ann Olsen/.test(b.textContent))`, 8000);
  await A.ev(`[...document.querySelectorAll('#sheet .pj-pick-row')].find((b) => /Ann Olsen/.test(b.textContent)).click(); true`);
  ok(await A.until(`!!document.querySelector('#tool .qb .pj-items') && document.querySelector('#tool .qb-who b')?.textContent === 'Ann Olsen'`, 10000), 'it makes a job for Ann and opens it in the quote builder');
  // A member with only Invoices sees only that one.
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(priya.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('#tabs [data-tab=work]')`, 15000);
  await A.ev(`document.querySelector('#tabs [data-tab=work]').click(); true`);
  await A.until(`!!document.querySelector('#workTabs [data-tab]')`, 8000);
  await sleep(500);
  shown = await tabsShown();
  ok(shown.split(',').includes('money'), 'Priya’s Workspace still has Money: ' + shown);
  await A.ev(`document.querySelector('#workTabs [data-tab=money]').click(); true`);
  await A.until(`!!document.querySelector('#tool .fin-tabs')`, 8000);
  ok(await finTabs() === 'overview,invoices,budgets,flow,bills,items', 'Priya (Billing: Invoices) gets her own money, Invoices and Items, not Quotes or Brand & look: ' + await finTabs());
  // With Finance off for members, only what her role gives: Invoices and Items.
  await api('PATCH', '/workspace', { memberAccess: { bills: false } });
  await A.ev(`location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('#tabs [data-tab=work]')`, 15000);
  await A.ev(`document.querySelector('#tabs [data-tab=work]').click(); true`);
  await A.until(`!!document.querySelector('#workTabs [data-tab=money]')`, 8000);
  await A.ev(`document.querySelector('#workTabs [data-tab=money]').click(); true`);
  await A.until(`!!document.querySelector('#tool .fin-tabs')`, 8000);
  ok(await finTabs() === 'invoices,items' && await A.until(`!!document.querySelector('#tool [data-act=new-invoice]')`), 'Finance off for members: her Money has just Invoices and Items, on Invoices: ' + await finTabs());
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
