// Fields per phase in the app (docs/jobflows/PHASE-FIELDS.md): the flow builder's Fields per phase (a board field
// saved at once, a new field for this flow only, Required, published), and the job card leading with what its
// phase asks for, flagging what's still needed, with the rest under More details.
import * as FS from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/phasefieldsui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5510, APP = `http://127.0.0.1:${PORT}/`, CDP = 9965;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
try { (await import('node:child_process')).execSync(`pkill -f remote-debugging-port=${CDP}`); await sleep(400); } catch {}
FS.rmSync(`${S}/dk/chrome-phasefieldsui`, { recursive: true, force: true });
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${S}/dk/chrome-phasefieldsui`, '--no-first-run', '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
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
  const auth = await (await fetch(APP + 'api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'create', workspace: 'PF ' + t, name: 'Rico Vega', email: `r${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' }) })).json();
  const api = async (m, p, body) => (await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth.token }, body: body ? JSON.stringify(body) : undefined })).json();
  const st = await api('GET', '/state');
  await api('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true, contacts: true } });
  const p = await api('POST', '/projects', { template: 'trades', trades: ['hvac'] });
  const tp = p.types[0];
  const statusF = tp.fields.find((f) => f.key === 'status');
  const choice = (l) => statusF.choices.find((c) => c.label === l).id;
  const year = (await api('POST', `/projects/${p.id}/schema`, { op: 'addField', typeId: tp.id, name: 'Year built', type: 'number' })).made;
  const flow = await api('POST', '/job-flows', { name: 'Install', list: { projectId: p.id, typeId: tp.id }, steps: [
    { kind: 'custom', name: 'Measure', stage: 'Scheduled', settings: { text: 'Go measure.' } },
    { kind: 'custom', name: 'Quote it', stage: 'In progress', settings: { text: 'Price it.' } }] });
  const typeNow = async () => (await api('POST', `/projects/${p.id}/schema`, { op: 'updateType', typeId: tp.id })).project.types.find((x) => x.id === tp.id);

  A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(auth.token)})); localStorage.setItem('column.jbView', '"list"'); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 15000);
  await A.ev(`document.querySelector('[data-tab=work]').click(); true`);
  await A.until(`!!document.querySelector('#workTabs [data-tab=jobs]')`);
  await A.ev(`document.querySelector('#workTabs [data-tab=jobs]').click(); true`);
  await jbTab('flows');
  await A.until(`!!${TOOL(`.jb-row[data-flow="${flow.id}"]`)}`, 8000);
  await A.tap(TOOL(`.jb-row[data-flow="${flow.id}"] .jb-main`));

  // ---- the builder: Fields per phase ----
  const PH = (l) => TOOL(`.pf-phase[data-phase="${l}"]`);
  ok(await A.until(`!!${TOOL('.pf-sec')} && document.querySelectorAll('#tool .pf-phase').length === ${statusF.choices.length}`), 'the builder has Fields per phase, one box per stage');
  await A.pick(`${PH('New')}.querySelector('[data-act=pf-add]')`, 'board:' + year.id);
  ok(await A.until(`!!${PH('New')}.querySelector('.pf-row[data-pf="${year.key}"][data-scope=board]')`), 'Year built added to New for every flow');
  ok(await until(async () => (await typeNow()).phaseFields?.[choice('New')]?.[0]?.id === year.id), 'and saved on the board at once');
  await A.tap(`${PH('New')}.querySelector('.pf-row[data-pf="${year.key}"] [data-act=pf-req]')`);
  ok(await until(async () => (await typeNow()).phaseFields?.[choice('New')]?.[0]?.req === true), 'ticked Required, the board keeps it required');
  await shot('1-builder');

  // A new field for this flow only, in Scheduled.
  await A.pick(`${PH('Scheduled')}.querySelector('[data-act=pf-add]')`, 'new');
  await A.until(`!document.querySelector('#sheet').classList.contains('hidden')`);
  await A.type(`document.querySelector('#sheet [data-field=pf-name]')`, 'Units');
  await A.pick(`document.querySelector('#sheet [data-field=pf-type]')`, 'number');
  ok(await A.ev(`document.querySelector('#sheet [data-field=pf-scope]').value === 'flow'`), 'a new field is for this flow unless you say every flow');
  await A.tap(btnText('#sheet', 'Add it'));
  ok(await A.until(`!!${PH('Scheduled')}?.querySelector('.pf-row[data-pf=units][data-scope=flow]')`, 8000), 'Units shows in Scheduled, tagged This flow');
  ok(await until(async () => (await typeNow()).fields.find((f) => f.key === 'units')?.flows?.includes(flow.id)), 'the field is made for this flow');
  await A.tap(`${PH('Scheduled')}.querySelector('.pf-row[data-pf=units] [data-act=pf-req]')`);
  await A.tap(TOOL('[data-act=publish]'));
  let pub;
  ok(await until(async () => { pub = (await api('GET', `/job-flows/${flow.id}`)); return pub.version?.body?.phases?.Scheduled?.[0]?.key === 'units' && pub.version.body.phases.Scheduled[0].req === true; }), 'published, the flow asks for Units (required) in Scheduled');
  const sid = (n) => pub.version.body.steps.find((s) => s.name === n).id;

  // ---- the card ----
  const job = (await api('POST', '/jobs', { flowId: flow.id, values: { job: 'Ann · install', [statusF.id]: choice('New') } })).job;
  await api('PATCH', `/projects/${p.id}`, { flowId: null }); // a job on no flow: the board set to No flow first (flow_auto covers a board's own flow)
  const loose = await api('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { job: 'By hand', [statusF.id]: choice('Scheduled') } });
  await openJobIn(job.id);
  // The owner's job card (2026-11-30): Job details lists the job's answers, what this phase asks for marked This stage, or
  // Needed now when it's required and empty, with how many are needed.
  const detRow = (id) => `document.querySelector('#projects .jcd-row[data-field="${id}"]')`;
  ok(await A.until(`!!${detRow(year.id)}?.classList.contains('need') && /Needed now/.test(${detRow(year.id)}.textContent)`, 8000), 'the job’s card: Job details flags Year built (New asks for it) as Needed now');
  ok(await A.ev(`(document.querySelector('#projects .jcd-needs')?.textContent || '').includes('1 needed')`), 'it says how many are needed');
  await shot('2-card-new');
  await api('POST', `/jobs/${job.id}/steps/${sid('Measure')}/done`);
  await api('PATCH', '/records/' + job.id, { values: { [year.id]: 1999 } });
  const unitsId = (await typeNow()).fields.find((f) => f.key === 'units').id;
  ok(await A.until(`!!${detRow(unitsId)}?.classList.contains('need')`, 8000), 'in Scheduled, the card asks for the flow’s Units');
  ok(await A.until(`(document.querySelector('#projects .jb-missing')?.textContent || '').includes('Units')`, 6000), 'and the flow says Quote it waits for Units: ' + await A.ev(`document.querySelector('#projects .jb-card')?.textContent.slice(0, 300)`));
  await shot('3-card-scheduled');
  await openJobIn(loose.id).catch(() => {});
  await A.ev(`(() => { const b = [...document.querySelectorAll('#projects .pj-open')].find((x) => x.textContent.trim() === 'By hand'); b?.click(); return true; })()`);
  await sleep(800);
  ok(await A.ev(`!document.querySelector('#projects [data-pf=units]') && ![...document.querySelectorAll('#projects .pj-flabel')].some((x) => x.textContent.includes('Units'))`), 'a job on no flow doesn’t show the flow’s own field');
  ok(!A.errors.length, 'no errors on the page: ' + A.errors.join(' | ').slice(0, 300));
} catch (e) { ok(false, 'threw: ' + e.stack); console.log(srv.log.slice(-1500)); }
try { A?.close(); } catch {}
chrome.kill(); srv.kill();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
