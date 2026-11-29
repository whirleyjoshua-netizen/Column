// Board templates in the flow editor (the flow editor rework, step 4; docs/jobflows/FLOW-TEMPLATES.md): Job Flows →
// From a board template shows the template's board with a start's steps before anything is made; making it makes the
// board and the flow and opens the builder on it; a flow copies onto another board.
import * as FS from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/flowtplui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5519, APP = `http://127.0.0.1:${PORT}/`, CDP = 9970;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
try { (await import('node:child_process')).execSync(`pkill -f remote-debugging-port=${CDP}`); await sleep(400); } catch {}
FS.rmSync(`${S}/dk/chrome-flowtplui`, { recursive: true, force: true });
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${S}/dk/chrome-flowtplui`, '--no-first-run', '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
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
  const auth = await (await fetch(APP + 'api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'create', workspace: 'FT ' + t, name: 'Rico Vega', email: `r${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' }) })).json();
  const api = async (m, p, body) => (await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth.token }, body: body ? JSON.stringify(body) : undefined })).json();
  const st = await api('GET', '/state');
  await api('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });

  A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(auth.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 15000);
  await A.ev(`document.querySelector('[data-tab=work]').click(); true`);
  await A.until(`!!document.querySelector('#workTabs [data-tab=jobs]')`);
  await A.ev(`document.querySelector('#workTabs [data-tab=jobs]').click(); true`);
  await jbTab('flows');

  // ---- the template gallery (+ New flow) ----
  ok(await A.until(`!!${TOOL('[data-act=new-flow]')}`, 8000), 'Job Flows has + New flow');
  await A.tap(TOOL('[data-act=new-flow]'));
  ok(await A.until(`!!${TOOL('.tg-card[data-tpl=hvac]')} && !!${TOOL('.tg-card[data-tpl="creative.projects"]')} && !!${TOOL('.tg-card[data-tpl="board.jobs"]')}`, 8000), 'it opens the gallery: the trades, creative, operations, software and blank');
  ok(await A.ev(`${TOOL('.tg-card[data-tpl="creative.projects"] .tg-phases')}.textContent.includes('Brief')`), 'each card shows its phases');
  await A.type(TOOL('[data-field=tpl-q]'), 'agency');
  ok(await A.until(`!${TOOL('.tg-card[data-tpl=hvac]')} && !!${TOOL('.tg-card[data-tpl="creative.projects"]')}`), 'the search narrows it');
  await A.type(TOOL('[data-field=tpl-q]'), '');
  await shot('0-gallery');
  await A.tap(TOOL('.tg-card[data-tpl=hvac]'));
  const COLS = `[...document.querySelectorAll('#tool .fb-board.is-tpl .fb-col')].map((c) => c.dataset.phase).join('|')`;
  ok(await A.until(`${COLS}.startsWith('New|Scheduled')`, 8000), `HVAC opens in the builder’s look, its board before anything is made (${await A.ev(COLS)})`);
  ok((await api('GET', '/state')).projects.filter((p) => p.template !== 'profile').length === 0, 'and nothing is made yet');
  await A.pick(TOOL('[data-field=tpl-start]'), 'install');
  const STEPS = (l) => `[...(document.querySelector('#tool .fb-col[data-phase="${l}"]')?.querySelectorAll('.fb-step .fb-sname') || [])].map((x) => x.textContent.trim().replace(/^\\S+\\s/, '')).join('|')`;
  ok(await A.until(`${STEPS('New')}.includes('Book the measure')`, 8000), `the install start’s steps sit in their phases (New: ${await A.ev(STEPS('New'))})`);
  ok(await A.ev(`!!document.querySelector('#tool .fb-col[data-phase="New"] .fb-card .fb-next')`), 'each phase has the worker’s card');
  // The icon: a library to pick from.
  await A.tap(TOOL('[data-act=pick-icon]'));
  ok(await A.until(`document.querySelectorAll('#sheet .icon-tile').length > 60`), 'the icon opens a library of icons');
  await A.type(`document.querySelector('#sheet [data-field=icon-q]')`, 'pool');
  ok(await A.until(`[...document.querySelectorAll('#sheet .icon-tile')].some((b) => b.dataset.icon === '🏊') && document.querySelectorAll('#sheet .icon-tile').length < 5`), 'searching it finds the pool');
  await A.tap(`[...document.querySelectorAll('#sheet .icon-tile')].find((b) => b.dataset.icon === '🏊')`);
  ok(await A.until(`${TOOL('[data-act=pick-icon]')}?.textContent === '🏊'`), 'picking one sets the flow’s icon');
  await shot('1-template');
  await A.type(TOOL('[data-field=tpl-name]'), 'Install');
  await A.tap(TOOL('[data-act=use-template]'));
  ok(await A.until(`!!${TOOL('.fb-board:not(.is-tpl)')}`, 10000), 'Use this template opens the builder on the new board');
  let flows = (await api('GET', '/job-flows')).flows || await api('GET', '/job-flows');
  flows = Array.isArray(flows) ? flows : flows.flows || [];
  const made = flows.find((f) => f.name === 'Install');
  const projects = (await api('GET', '/state')).projects.filter((p) => p.template !== 'profile');
  const hvac = projects.find((p) => p.id === made?.draft?.list?.projectId);
  ok(!!hvac && made.draft.steps.some((s) => s.name === 'Book the measure') && !made.activeVersionId && made.icon === '🏊', `the board and the flow are made, the flow a draft with its icon (${hvac?.name} ${made?.icon})`);

  // ---- the builder: the title row, then Phases & steps ----
  ok(await A.ev(`!!${TOOL('.jb-titlebar .jb-board-chip')} && ${TOOL('.jb-titlebar .jb-board-chip')}.textContent.includes(${JSON.stringify(hvac?.name || '')}) && !${TOOL('select[data-field=billing]')} && !${TOOL('input[data-field=stack]')}`), 'the builder’s top is one small row: icon, name, its board; no billing or files stack');
  ok(await A.ev(`[...document.querySelectorAll('#tool .fb-col')].map((c) => c.dataset.phase).join('|')`).then((x) => x.startsWith('New|Scheduled')), 'then the board’s phases');
  await shot('2-builder');
  // A phase renamed on its column: the board shows it, and the steps that moved jobs there follow.
  await A.ev(`(() => { const i = document.querySelector('#tool .fb-colname[data-phase-name="Scheduled"]'); i.value = 'Booked'; i.dispatchEvent(new Event('change')); return true; })()`);
  ok(await A.until(`[...document.querySelectorAll('#tool .fb-col')].map((c) => c.dataset.phase).join('|').startsWith('New|Booked')`, 8000), 'renaming Scheduled to Booked on its column renames the phase');
  const tNow = (await api('GET', '/state')).projects.find((p) => p.id === hvac.id).types[0];
  ok(tNow.fields.find((f) => f.key === 'status').choices.some((c) => c.label === 'Booked'), 'the board has Booked now');
  ok(await A.ev(`[...document.querySelectorAll('#tool .fb-step .fb-to')].some((x) => x.textContent.includes('Booked'))`), 'and the step that moved jobs to Scheduled moves them to Booked');
  await A.tap(TOOL('[data-act=save]'));
  await A.until(`!${TOOL('.jb-titlebar')}`, 8000);

  // ---- billing: one setting, in Money → Brand & look ----
  await A.ev(`document.querySelector('#workTabs [data-tab=money]')?.click(); true`);
  await A.until(`!!document.querySelector('#tool [data-fin=look]')`, 8000);
  await A.ev(`document.querySelector('#tool [data-fin=look]').click(); true`);
  ok(await A.until(`!!document.querySelector('#tool .jbb-sec')`, 8000), 'Money → Brand & look has How jobs are billed');
  await A.tap(`document.querySelector('#tool .jbb-mode [data-auto=true]')`);
  await A.type(`document.querySelector('#tool [data-field=jbb-due]')`, '7');
  await A.tap(`document.querySelector('#tool [data-act=jbb-save]')`);
  ok(await until(async () => { const w = (await api('GET', '/state')).workspace.jobBilling; return w?.auto === true && w.dueDays === 7; }), 'It sends itself, due in 7 days: saved for the team');
  await shot('3-billing');
  await A.ev(`document.querySelector('#workTabs [data-tab=jobs]').click(); true`);
  await jbTab('flows');

  // ---- copy onto another board ----
  const roof = await api('POST', '/projects', { template: 'trades', trades: ['roofing'], name: 'Roofing jobs' });
  await A.ev(`location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 15000);
  await A.ev(`document.querySelector('[data-tab=work]').click(); true`);
  await A.until(`!!document.querySelector('#workTabs [data-tab=jobs]')`);
  await A.ev(`document.querySelector('#workTabs [data-tab=jobs]').click(); true`);
  await jbTab('flows');
  await A.until(`!!${TOOL(`.jb-row[data-flow="${made.id}"]`)}`, 8000);
  await A.tap(TOOL(`.jb-row[data-flow="${made.id}"] [aria-label="Flow options"]`));
  await A.tap(`[...document.querySelectorAll('#menu button')].find((b) => b.textContent.includes('Copy onto another board'))`);
  ok(await A.until(`!!document.querySelector('#sheet [data-field=copy-to]')`), 'Copy onto another board asks which');
  ok(await A.ev(`[...document.querySelectorAll('#sheet [data-field=copy-to] option')].map((o) => o.textContent).join('|')`).then((x) => x.includes('Roofing') && !x.includes(hvac.name + ' · ')), 'it offers Roofing, not the flow’s own board');
  await A.tap(btnText('#sheet', 'Copy it'));
  ok(await A.until(`[...document.querySelectorAll('#tool .fb-col')].map((c) => c.dataset.phase).join('|').startsWith('Lead|')`, 10000), 'the copy opens on Roofing’s board');
  let f2 = await api('GET', '/job-flows'); f2 = Array.isArray(f2) ? f2 : f2.flows || [];
  const cp = f2.find((f) => f.draft?.list?.projectId === roof.id);
  ok(!!cp && cp.draft.steps.every((s) => !s.stage || ['Lead', 'Measure booked', 'Measured', 'Quoted', 'Approved', 'Ordered', 'Scheduled', 'Installed', 'Invoiced', 'Paid'].includes(s.stage)), `the copy is on Roofing, with its phases (${cp?.draft?.steps.map((s) => s.stage || '').join('|')})`);
  ok(!A.errors.length, 'no errors on the page: ' + A.errors.join(' | ').slice(0, 300));
} catch (e) { ok(false, 'threw: ' + e.stack); console.log(srv.log.slice(-1500)); }
try { A?.close(); } catch {}
chrome.kill(); srv.kill();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
