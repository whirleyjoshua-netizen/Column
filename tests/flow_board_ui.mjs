// The flow as its board (the flow editor rework, step 2): the Job Flow builder opens on the board, a column per
// stage, each step where its work is done, the worker's card at the bottom of each; a step opened under the board;
// + Step in a column; Preview as worker; + Phase; List still there.
import * as FS from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/flowboardui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5515, APP = `http://127.0.0.1:${PORT}/`, CDP = 9968;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
try { (await import('node:child_process')).execSync(`pkill -f remote-debugging-port=${CDP}`); await sleep(400); } catch {}
FS.rmSync(`${S}/dk/chrome-flowboardui`, { recursive: true, force: true });
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${S}/dk/chrome-flowboardui`, '--no-first-run', '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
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
  const auth = await (await fetch(APP + 'api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'create', workspace: 'FB ' + t, name: 'Rico Vega', email: `r${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' }) })).json();
  const api = async (m, p, body) => (await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth.token }, body: body ? JSON.stringify(body) : undefined })).json();
  const st = await api('GET', '/state');
  await api('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true, contacts: true } });
  const p = await api('POST', '/projects', { template: 'trades', trades: ['hvac'] });
  const tp = p.types[0];
  const statusF = tp.fields.find((f) => f.key === 'status');
  const choice = (l) => statusF.choices.find((c) => c.label === l).id;
  const year = (await api('POST', `/projects/${p.id}/schema`, { op: 'addField', typeId: tp.id, name: 'Year built', type: 'number' })).made;
  await api('POST', `/projects/${p.id}/schema`, { op: 'setPhaseFields', typeId: tp.id, stage: choice('New'), fields: [{ id: year.id, req: true }] });
  const flow = await api('POST', '/job-flows', { name: 'Install', list: { projectId: p.id, typeId: tp.id }, steps: [
    { kind: 'custom', name: 'Measure', stage: 'Scheduled', settings: { text: 'Go measure.' } },
    { kind: 'custom', name: 'Quote it', stage: 'In progress', settings: { text: 'Price it.' } },
    { kind: 'custom', name: 'Call back', settings: { text: 'Ring them.' } }] });
  const typeNow = async () => (await api('POST', `/projects/${p.id}/schema`, { op: 'updateType', typeId: tp.id })).project.types.find((x) => x.id === tp.id);

  A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(auth.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 15000);
  await A.ev(`document.querySelector('[data-tab=work]').click(); true`);
  await A.until(`!!document.querySelector('#workTabs [data-tab=jobs]')`);
  await A.ev(`document.querySelector('#workTabs [data-tab=jobs]').click(); true`);
  await jbTab('flows');
  await A.until(`!!${TOOL(`.jb-row[data-flow="${flow.id}"]`)}`, 8000);
  await A.tap(TOOL(`.jb-row[data-flow="${flow.id}"] .jb-main`));

  // ---- the flow on its board ----
  const COL = (l) => `document.querySelector('#tool .fb-col[data-phase="${l}"]')`;
  const chipsIn = (l) => `[...(${COL(l)}?.querySelectorAll('.fb-step .fb-sname') || [])].map((x) => x.textContent.trim().replace(/^\\S+\\s/, '')).join('|')`;
  ok(await A.until(`!!${TOOL('.fb-board')} && document.querySelectorAll('#tool .fb-board > .fb-col[data-phase]').length === ${statusF.choices.length}`), 'the builder opens on the board, a column per stage');
  ok(await A.ev(`${chipsIn('New')} === 'Measure' && ${chipsIn('Scheduled')} === 'Quote it' && ${chipsIn('In progress')} === 'Call back'`), `each step sits where its work is done: ${await A.ev(`[${chipsIn('New')}, ${chipsIn('Scheduled')}, ${chipsIn('In progress')}].join(' / ')`)}`);
  ok(await A.ev(`${COL('New')}.querySelector('.fb-step .fb-to')?.textContent.includes('Scheduled')`), 'and says where it moves the job');
  ok(await A.ev(`!!${COL('New')}.querySelector('.fb-card .pf-row[data-pf="${year.key}"]') && ${COL('New')}.querySelector('.fb-card .fb-next').textContent.includes('Measure')`), 'New’s card has Year built to fill in, and Measure as next');
  await shot('1-board');

  // A step opened, its stage changed.
  await A.tap(`${COL('In progress')}.querySelector('.fb-step')`);
  ok(await A.until(`${TOOL('.fb-edit .jb-scard input[data-field=name]')}?.value === 'Call back'`), 'clicking a step opens its settings under the board');
  await A.pick(TOOL('.fb-edit select[data-field=stage]'), 'Done');
  ok(await A.until(`${COL('In progress')}.querySelector('.fb-step .fb-to')?.textContent.includes('Done')`), 'giving it a stage shows at once');

  // + Step in a column.
  await A.tap(`${COL('Done')}.querySelector('[data-act=col-add-step]')`);
  await A.tap(`[...document.querySelectorAll('#menu button')].find((b) => b.textContent.includes('Your own step'))`);
  ok(await A.until(`${chipsIn('Done')} === 'Your own step'`), `+ Step in Done adds one there: ${await A.ev(chipsIn('Done'))}`);
  await A.type(TOOL('.fb-edit input[data-field=name]'), 'Tidy up');
  await A.tap(`${COL('Invoiced')}.querySelector('[data-act=col-add-step]')`);
  await A.tap(`[...document.querySelectorAll('#menu button')].find((b) => b.textContent.includes('Your own step'))`);
  ok(await A.until(`${chipsIn('Invoiced')} === 'Your own step' && ${COL('Done')}.querySelector('.fb-step .fb-to')?.textContent.includes('Invoiced')`), 'in an empty column, the step before is made to bring the job there');

  // Preview as worker.
  await A.tap(TOOL('[data-act=preview]'));
  ok(await A.until(`!!${TOOL('.fb-board.is-preview')} && !document.querySelector('#tool .fb-step') && !!${COL('New')}.querySelector('.fb-frow.req[data-pf="${year.key}"] .fb-empty')`), 'Preview as worker: just the cards, Year built required and empty');
  await shot('2-preview');
  await A.tap(TOOL('[data-act=preview]'));
  ok(await A.until(`!${TOOL('.fb-board.is-preview')} && !!${TOOL('[data-act=add-phase]')}`), 'unticked, the steps are back: ' + await A.ev(`String(${TOOL('[data-act=preview]')}?.checked)`));

  // + Phase.
  await A.tap(TOOL('[data-act=add-phase]'));
  await A.until(`!document.querySelector('#sheet').classList.contains('hidden')`);
  await A.type(`document.querySelector('#sheet [data-field=phase-name]')`, 'Measured');
  await A.pick(`document.querySelector('#sheet [data-field=phase-after]')`, choice('Scheduled'));
  await A.tap(btnText('#sheet', 'Add it'));
  ok(await A.until(`!!${COL('Measured')}`, 8000), '+ Phase adds a column');
  const colsB = `[...document.querySelectorAll('#tool .fb-col[data-phase]')].map((c) => c.dataset.phase).join('|')`;
  ok(await A.until(`${colsB} === 'New|Scheduled|Measured|In progress|Waiting on parts|Done|Invoiced|Paid'`), 'after Scheduled: ' + await A.ev(colsB));

  // Saved.
  await A.tap(TOOL('[data-act=save]'));
  let d;
  ok(await until(async () => { d = (await api('GET', `/job-flows/${flow.id}`)).draft; return d?.steps?.length === 5; }), 'Save draft keeps the steps');
  ok(d.steps.map((s) => `${s.name}>${s.stage || ''}`).join('|') === 'Measure>Scheduled|Quote it>In progress|Call back>Done|Tidy up>Invoiced|Your own step>', `in order, with their stages (${d.steps.map((s) => `${s.name}>${s.stage || ''}`).join('|')})`);
  ok(d.columns.map((c) => c.label).join('|') === 'New|Scheduled|Measured|In progress|Waiting on parts|Done|Invoiced|Paid' && d.columns[0].id === statusF.choices[0].id, `the flow keeps its columns, Measured after Scheduled, the others with the board's ids (${d.columns.map((c) => c.label).join('|')})`);
  ok(!(await typeNow()).fields.find((f) => f.id === statusF.id).choices.some((c) => c.label === 'Measured'), 'the board gets Measured when the flow is published, not before');

  // List still there.
  await A.tap(TOOL(`.jb-row[data-flow="${flow.id}"] .jb-main`)).catch(() => {});
  await A.until(`!!${TOOL('.fb-views')}`, 8000);
  await A.tap(TOOL('.fb-views [data-view=list]'));
  ok(await A.until(`document.querySelectorAll('#tool .jb-scard').length === 5 && !${TOOL('.fb-board')}`), 'List shows every step’s settings, as before');
  ok(!A.errors.length, 'no errors on the page: ' + A.errors.join(' | ').slice(0, 300));
} catch (e) { ok(false, 'threw: ' + e.stack); console.log(srv.log.slice(-1500)); }
try { A?.close(); } catch {}
chrome.kill(); srv.kill();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
