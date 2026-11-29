// Jobs as a list (the owner, 2026-11-29: "more of a list … categories like phases and service type … like
// spreadsheet … each one can adjust the view or what's on top", quick links to the chat, the job's folder and the
// client): columns, sorting, choosing and ordering columns, grouping by phase, the quick links, and Tiles still there.
import * as FS from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/jobslistui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5522, APP = `http://127.0.0.1:${PORT}/`, CDP = 9971;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
try { (await import('node:child_process')).execSync(`pkill -f remote-debugging-port=${CDP}`); await sleep(400); } catch {}
FS.rmSync(`${S}/dk/chrome-jobslistui`, { recursive: true, force: true });
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${S}/dk/chrome-jobslistui`, '--no-first-run', '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, SKIP_SETUP: '1', PORT: String(PORT), DATA_DIR: DIR, MAIL_OUTBOX: '1', DATABASE_URL: '', CUSTMSG_TICK_MS: '300' }, stdio: ['ignore', 'pipe', 'pipe'] });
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
  const ev = async (expr) => { const r = await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.result?.exceptionDetails) throw new Error(expr.slice(0, 80) + ': ' + r.result.exceptionDetails.exception?.description); return r.result?.result?.value; };
  const until = async (expr, ms = 6000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(expr).catch(() => false)) return true; await sleep(100); } return false; };
  const tap = async (expr) => { const [x, y] = await ev(`(() => { const e = ${expr}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`); for (const ty of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cmd('Input.dispatchMouseEvent', { type: ty, x, y, button: 'left', buttons: ty === 'mousePressed' ? 1 : 0, clickCount: 1 }); await sleep(120); };
  const pick = (sel, value) => ev(`(() => { const s = ${sel}; s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value === ${JSON.stringify(value)}; })()`);
  const type = (sel, text) => ev(`(() => { const e = ${sel}; e.focus(); e.value = ${JSON.stringify(text)}; e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  return { ev, until, tap, cmd, pick, type, errors, close: () => ws.close() };
}
let A;
const mailsTo = (to) => { const o = DIR + '/outbox'; return FS.existsSync(o) ? FS.readdirSync(o).map((f) => JSON.parse(FS.readFileSync(o + '/' + f, 'utf8'))).filter((m) => m.to === to) : []; };
const until = async (f, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await sleep(150); } return false; };
const btnText = (scope, text) => `[...document.querySelectorAll(${JSON.stringify(scope + ' button')})].find((b) => b.textContent.trim() === ${JSON.stringify(text)})`;
// SHOTS=<folder>: screenshots at the main points, to look at.
const shot = async (name) => { if (!process.env.SHOTS) return; await sleep(500); const r = await A.cmd('Page.captureScreenshot', { format: 'png' }); FS.writeFileSync(`${process.env.SHOTS}/${name}.png`, Buffer.from(r.result.data, 'base64')); };
const TOOL = (sel) => `document.querySelector('#tool ${sel}')`;
// A Jobs sub-tab, clicked once it's there (the tool redraws as its lists arrive, so the click and the look are one step).
const jbTab = async (k) => { await A.until(`(() => { const e = document.querySelector('#tool [data-jb=${k}]'); if (!e) return false; e.click(); return true; })()`, 10000); await sleep(250); };
// Open a job from the Jobs list (Workspace → Jobs), as clicking its row does.
const openJobIn = async (id) => { await A.ev(`document.querySelector('#workTabs [data-tab=jobs]').click(); true`); await A.until(`!!document.querySelector('#tool [data-jb=jobs]')`); await jbTab('jobs'); await A.until(`!!document.querySelector('#tool .jb-row[data-job="${id}"]')`, 8000); await A.tap(TOOL(`.jb-row[data-job="${id}"] .jb-main`)); await A.until(`!!document.querySelector('#projects .jb-card')`, 8000); };
try {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(APP + 'api/health')).ok) break; } catch {} await sleep(150); }
  const t = Date.now();
  const auth = await (await fetch(APP + 'api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'create', workspace: 'JL ' + t, name: 'Rico Vega', email: `r${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' }) })).json();
  const api = async (m, p, body) => (await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth.token }, body: body ? JSON.stringify(body) : undefined })).json();
  const st = await api('GET', '/state');
  await api('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true, contacts: true, docs: true, folders: true } });
  const p = await api('POST', '/projects', { template: 'trades', trades: ['hvac'] });
  const tp = p.types[0];
  const F = (k) => tp.fields.find((f) => f.key === k);
  const stage = (l) => F('status').choices.find((c) => c.label === l).id;
  const c = await api('POST', '/contacts', { name: 'Bill Moss', phone: '702-555-0101', email: 'bill@t.test' });
  const cid = c.contact?.id || c.id;
  const mk = (name, st, extra = {}) => api('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { [tp.primary]: name, [F('status').id]: stage(st), ...extra } });
  const a = await mk('Alpha AC', 'Done', { [F('customer').id]: cid });
  const b = await mk('Bravo furnace', 'New');
  const cc = await mk('Charlie duct', 'Scheduled');

  A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(auth.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 15000);
  await A.ev(`document.querySelector('[data-tab=work]').click(); true`);
  await A.until(`!!document.querySelector('#workTabs [data-tab=jobs]')`);
  await A.ev(`document.querySelector('#workTabs [data-tab=jobs]').click(); true`);
  await jbTab('jobs');

  // ---- the list ----
  ok(await A.until(`!!${TOOL('.jb-table')}`, 10000), 'Jobs shows a list');
  const HEADS = `[...document.querySelectorAll('#tool .jb-table thead th[data-col]')].map((x) => x.dataset.col).join('|')`;
  ok(await A.ev(HEADS) === 'job|client|phase|service|flow|date|crew|value', `with its columns (${await A.ev(HEADS)})`);
  const ROWS = `[...document.querySelectorAll('#tool .jb-table tr.jb-tr')].map((r) => r.querySelector('.jb-main b').textContent).join('|')`;
  ok((await A.ev(ROWS)).split('|').length === 3, 'a row per job');
  ok(await A.ev(`[...document.querySelectorAll('#tool .jb-tr')].find((r) => r.textContent.includes('Alpha AC')).querySelector('[data-col=client]').textContent === 'Bill Moss'`), 'the client in its column');
  ok(await A.ev(`[...document.querySelectorAll('#tool .jb-tr')].find((r) => r.textContent.includes('Alpha AC')).querySelector('[data-col=service]').textContent.length > 0`), 'and its service (the kind of job or its list)');
  await shot('1-list');

  // ---- sorting ----
  await A.tap(TOOL('th[data-col=phase] .jb-th'));
  ok(await A.until(`${ROWS} === 'Bravo furnace|Charlie duct|Alpha AC'`), `clicking Phase sorts by the board’s phases (${await A.ev(ROWS)})`);
  await A.tap(TOOL('th[data-col=phase] .jb-th'));
  ok(await A.until(`${ROWS} === 'Alpha AC|Charlie duct|Bravo furnace'`), 'again, the other way');

  // ---- columns ----
  await A.tap(TOOL('[data-act=jb-cols]'));
  ok(await A.until(`!!document.querySelector('#sheet .jb-cols-list')`), 'Columns opens the column picker');
  await A.ev(`(() => { const b = document.querySelector('#sheet .jb-col-row[data-col=service] input'); b.checked = false; b.dispatchEvent(new Event('change')); return true; })()`);
  ok(await A.until(`!document.querySelector('#tool th[data-col=service]')`), 'unticking Service takes its column away');
  await A.tap(`document.querySelector('#sheet .jb-col-row[data-col=date] .icon-btn')`);
  await A.tap(`document.querySelector('#sheet .jb-col-row[data-col=date] .icon-btn')`);
  ok(await A.until(`${HEADS}.startsWith('job|client|date|phase')`), `↑ moves Date earlier (${await A.ev(HEADS)})`);
  await A.ev(`(() => { const b = document.querySelector('#sheet [data-act=jb-group]'); b.checked = true; b.dispatchEvent(new Event('change')); return true; })()`);
  ok(await A.until(`[...document.querySelectorAll('#tool .jb-grp')].map((x) => x.dataset.phase).join('|') === 'New|Scheduled|Done'`), 'Group by phase puts the jobs under their phases, in the board’s order');
  await shot('2-grouped');
  await A.ev(`document.querySelector('#sheet') && document.querySelector('#sheet').classList.add('hidden'); true`);
  await A.ev(`location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 15000);
  await A.ev(`document.querySelector('[data-tab=work]').click(); true`);
  await A.until(`!!document.querySelector('#workTabs [data-tab=jobs]')`);
  await A.ev(`document.querySelector('#workTabs [data-tab=jobs]').click(); true`);
  await jbTab('jobs');
  ok(await A.until(`${HEADS}.startsWith('job|client|date|phase') && !!document.querySelector('#tool .jb-grp')`, 8000), 'this device remembers the columns and the grouping');

  // ---- quick links ----
  const ROW = (n) => `[...document.querySelectorAll('#tool .jb-tr')].find((r) => r.textContent.includes(${JSON.stringify(n)}))`;
  ok(await A.ev(`!!${ROW('Alpha AC')}.querySelector('.jb-chat') && !!${ROW('Alpha AC')}.querySelector('.jb-folder') && !!${ROW('Alpha AC')}.querySelector('.jb-contact')`), 'each row has chat, folder and contact links');
  ok(await A.ev(`${ROW('Bravo furnace')}.querySelector('.jb-contact').disabled`), 'contact is greyed on a job with no client');
  await A.tap(`${ROW('Alpha AC')}.querySelector('.jb-contact')`);
  const MENU = `[...document.querySelectorAll('#menu:not(.hidden) button')].map((x) => x.textContent).join('|')`;
  ok(await A.until(`${MENU}.includes('Call 702-555-0101') && ${MENU}.includes('Email bill@t.test') && ${MENU}.includes('Text')`), `contact offers call, text and email (${await A.ev(MENU)})`);
  await A.ev(`document.querySelector('#menu').classList.add('hidden'); true`);
  await A.tap(`${ROW('Alpha AC')}.querySelector('.jb-folder')`);
  const crumbs = "document.querySelector('#tool').innerText.replace(/\\s+/g, ' ')";
  ok(await A.until(`${crumbs}.includes('Folders › Jobs › Alpha AC')`, 8000), `the folder link opens the job’s folder in Folders & Docs (${(await A.ev(crumbs)).slice(0, 80)})`);
  await shot('3-folder');
  const dirs = (await api('GET', '/state')).workspace.dirs;
  ok(dirs.some((d) => d.recordId === a.id) && dirs.some((d) => d.jobsRoot), 'the job has its folder under Jobs');

  // ---- tiles still there ----
  await A.ev(`document.querySelector('#workTabs [data-tab=jobs]').click(); true`);
  await jbTab('jobs');
  await A.until(`!!${TOOL('.jb-view [data-view=tiles]')}`, 8000);
  await A.tap(TOOL('.jb-view [data-view=tiles]'));
  ok(await A.until(`!!${TOOL('.jb-cards .kl-tile .jb-folder')} && !${TOOL('.jb-table')}`), 'Tiles shows the cards, with the quick links too');
  await shot('4-tiles');
  ok(!A.errors.length, 'no errors on the page: ' + A.errors.join(' | ').slice(0, 300));
} catch (e) { ok(false, 'threw: ' + e.stack); console.log(srv.log.slice(-1500)); }
try { A?.close(); } catch {}
chrome.kill(); srv.kill();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
