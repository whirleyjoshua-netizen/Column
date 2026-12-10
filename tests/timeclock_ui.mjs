// The time clock in the app (the team audit, 2026-11-28, step 7): Home has a Time clock card (Clock in / Clock out,
// what's on the clock and today's total); the Next job card and a job's Work tab start the clock on that job (or switch
// it there); Team → Timesheets shows the week by person and day, an owner fixes a punch and downloads the week.
import * as FS from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/timeclock_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5507, APP = `http://127.0.0.1:${PORT}/`, CDP = 9957;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
try { (await import('node:child_process')).execSync(`pkill -f remote-debugging-port=${CDP}`); await sleep(400); } catch {}
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${DIR}/chrome`, '--no-first-run', '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, SKIP_SETUP: '1', PORT: String(PORT), DATA_DIR: DIR + '/data', MAIL_OUTBOX: '1', DATABASE_URL: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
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
try {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(APP + 'api/health')).ok) break; } catch {} await sleep(150); }
  const t = Date.now();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const auth = await (await fetch(APP + 'api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'create', workspace: 'TC ' + t, name: 'Ada', email: `ada${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' }) })).json();
  const api = async (m, p, body) => (await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-time-zone': tz, authorization: 'Bearer ' + auth.token }, body: body ? JSON.stringify(body) : undefined })).json();
  let st = await api('GET', '/state');
  await api('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const p = await api('POST', '/projects', { template: 'trades', trades: ['hvac'] });
  const tp = p.types.find((x) => x.key === 'trade_hvac');
  const job = await api('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { job: 'Chen no-cool', address: '4210 W Sahara Ave, Las Vegas', price: { rows: [{ desc: 'Repair', qty: 1, price: 240 }] } } });
  const today = new Date().toLocaleDateString('en-CA');
  const later = Math.min(23 * 60, new Date().getHours() * 60 + new Date().getMinutes() + 30);
  await api('POST', `/records/${job.id}/visits`, { kind: 'Repair', date: today, start: later, end: Math.min(later + 60, 1439), memberIds: [auth.workspace.members[0].id] });
  A = await tab(APP);
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(auth.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('#home')`, 15000);

  ok(await A.until(`!!document.querySelector('#home .home-card.clock [data-act=clock-in]') && /Off the clock/.test(document.querySelector('#home .home-card.clock').textContent)`, 10000), 'Home has a Time clock card: off the clock, with Clock in');
  await A.ev(`document.querySelector('#home .home-card.clock [data-act=clock-in]').click(); true`);
  ok(await A.until(`/On the clock/.test(document.querySelector('#home .home-card.clock')?.textContent || '') && !!document.querySelector('#home .home-card.clock [data-act=clock-out]')`), 'Clock in: on the clock, with Clock out');
  ok(await A.until(`/4210%20W%20Sahara/.test(document.querySelector('#home .home-card.next [data-act=next-nav]')?.href || '')`), 'the Next job card has Navigate, to the job’s address');
  ok(await A.until(`!!document.querySelector('#home .home-card.next [data-act=clock-start]') && /Switch the clock/.test(document.querySelector('#home .home-card.next [data-act=clock-start]').textContent)`), 'the Next job card offers to switch the clock to the job');
  await A.ev(`document.querySelector('#home .home-card.next [data-act=clock-start]').click(); true`);
  ok(await A.until(`!!document.querySelector('#home .home-card.next [data-act=clock-stop]') && /on Chen no-cool/.test(document.querySelector('#home .home-card.clock').textContent)`), 'switched: the job’s card says Stop the clock, and the Time clock says it’s on Chen no-cool');
  let c = await api('GET', '/clock');
  ok(c.open?.recordId === job.id && c.today.length === 2, 'the server has it: on the job, after a moment of shop time');
  // The job's card: its Time work tile (the owner's job card, 2026-11-30) says Stop clock while it's running.
  await A.ev(`document.querySelector('#home .home-card.next [data-act=next-open]').click(); true`);
  await A.until(`!!document.querySelector('.pj-panel .pj-tab[data-tab=overview]')`, 10000);
  await A.ev(`document.querySelector('.pj-panel .pj-tab[data-tab=overview]').click(); true`);
  ok(await A.until(`/Stop clock/.test(document.querySelector('.pj-panel [data-act=jc-time]')?.textContent || '')`), 'the job’s card has Stop clock');
  await A.ev(`document.querySelector('.pj-panel [data-act=jc-time]').click(); true`);
  ok(await A.until(`/Time work/.test(document.querySelector('.pj-panel [data-act=jc-time]')?.textContent || '')`), 'stopping it there: Time work again');
  // Pay here is on Finance → Invoices, beside Invoice client.
  await A.ev(`document.querySelector('.pj-panel .pj-tab[data-tab=finance]').click(); true`);
  await A.until(`!!document.querySelector('.pj-panel .jcfin-b[data-fin=invoices]')`, 8000);
  await A.ev(`document.querySelector('.pj-panel .jcfin-b[data-fin=invoices]').click(); true`);
  await A.until(`!!document.querySelector('.pj-panel [data-act=payhere]')`, 8000);
  c = await api('GET', '/clock');
  ok(c.open === null && c.today.every((x) => x.out), 'off the clock on the server');
  // Paying on site (the team audit): the office sends the invoice; the job's Work tab shows its QR code.
  await A.ev(`document.querySelector('.pj-panel [data-act=payhere]').click(); true`);
  ok(await A.until(`[...document.querySelectorAll('#toasts .toast')].some((x) => /Nothing to pay yet/.test(x.textContent))`), 'with no invoice sent yet, it says so');
  const inv = await api('POST', `/records/${job.id}/invoices`, {});
  await api('POST', `/invoices/${inv.id ?? inv.invoice?.id}/send`, {});
  await A.ev(`document.querySelector('.pj-panel [data-act=payhere]').click(); true`);
  ok(await A.until(`(document.querySelector('#sheet .payhere-qr img')?.src || '').startsWith('data:image/svg') && [...document.querySelectorAll('#sheet a.btn')].some((a) => a.href.startsWith('sms:'))`), 'once it’s sent: a QR code to scan, and Text the link');
  await A.ev(`document.querySelector('#sheet [aria-label=Close], #sheet .sheet-x, #sheetBack')?.click(); true`);
  await A.cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  // Team → Timesheets.
  await A.ev(`(document.querySelector('.pj-panel [aria-label=Close]')?.click(), true)`);
  await A.ev(`openTeam ? 0 : 0`).catch(() => {});
  await A.ev(`document.querySelector('#home .home-card.clock .hc-h button, #home .home-card.clock button.linkish')?.click(); true`);
  if (!(await A.until(`!!document.querySelector('#sheet .tm-tab[data-tab=time]')`, 4000))) {
    await A.ev(`(document.querySelector('#tabs [data-tab=work]').click(), document.querySelector('#workTabs .ws-switch').click(), true)`);
    await A.until(`[...document.querySelectorAll('#menu button')].some((b) => b.textContent === '👥 Team')`);
    await A.ev(`([...document.querySelectorAll('#menu button')].find((b) => b.textContent === '👥 Team').click(), true)`);
  }
  ok(await A.until(`!!document.querySelector('#sheet .tm-tab[data-tab=time]')`, 8000), 'the Team page has Timesheets');
  await A.ev(`document.querySelector('#sheet .tm-tab[data-tab=time]').click(); true`);
  ok(await A.until(`!!document.querySelector('#sheet .tsh-row') && /Ada/.test(document.querySelector('#sheet .tsh-row').textContent)`, 8000), 'it lists Ada’s week');
  ok(await A.ev(`!!document.querySelector('#sheet .tsh-csv')`), 'with Download for payroll');
  await A.ev(`document.querySelector('#sheet .tsh-row').click(); true`);
  ok(await A.until(`document.querySelectorAll('#sheet .tsh-punch').length === 2 && [...document.querySelectorAll('#sheet .tsh-punch')].some((x) => /Chen no-cool/.test(x.textContent))`), 'her day: two times, one on Chen no-cool');
  await A.ev(`[...document.querySelectorAll('#sheet .tsh-punch')].find((x) => /Chen no-cool/.test(x.textContent)).querySelector('.tsh-fix').click(); true`);
  await A.until(`!!document.querySelector('#sheet input[aria-label=Out]')`);
  const outHm = await A.ev(`(() => { const d = new Date(Date.now() + 2 * 3600e3); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); })()`);
  await A.ev(`(() => { const o = document.querySelector('#sheet input[aria-label=Out]'); o.value = ${JSON.stringify(outHm)}; document.querySelector('#sheet input[aria-label=Note]').value = 'Forgot to stop it'; [...document.querySelectorAll('#sheet .btns button')].find((b) => b.textContent === 'Save').click(); return true; })()`);
  await sleep(1200);
  c = await api('GET', '/clock');
  const chen = c.today.find((x) => x.recordId === job.id);
  ok(chen && chen.editedBy === 'Ada' && chen.note === 'Forgot to stop it' && chen.minutes >= 100, 'Fix saves the new clock-out, with who fixed it and why: ' + JSON.stringify(chen).slice(0, 160));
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
