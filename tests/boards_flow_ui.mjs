// A Job board's flow (Boards step 2, the owner 2026-11-29: "for the job board it should be a little menu that allows to
// connect to job flow … from the job flows we create in the job flows tab … this transforms the current board/phase
// settings to whatever the job flow request"; "SUPER SIMPLE"). One "⚡ Flow ▾" menu on a Job board: the flows on its
// job list (pick one: + New job starts on it), Edit it, + Build a flow for this board (the flow builder on this list),
// Use a flow from another board (copied onto this list; an empty board takes that flow's columns first). Members see
// which flow it is, not the menu. Agreed with column-50 (the flow builder): a board's columns ARE its flows' phases.
import * as FS from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/boardflow';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5536, APP = `http://127.0.0.1:${PORT}/`, CDP = 9806;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
try { (await import('node:child_process')).execSync(`pkill -f remote-debugging-port=${CDP}`); await sleep(400); } catch {}
FS.rmSync(`${S}/dk/chrome-boardflow`, { recursive: true, force: true });
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${S}/dk/chrome-boardflow`, '--no-first-run', '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, SKIP_SETUP: '1', PORT: String(PORT), PUBLIC_URL: APP.slice(0, -1), DATA_DIR: DIR, MAIL_OUTBOX: '1', DATABASE_URL: '', RESEND_API_KEY: '', STRIPE_SECRET_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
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
  const until = async (expr, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(expr).catch(() => false)) return true; await sleep(100); } return false; };
  const shot = async (name) => { if (!process.env.SHOTS) return; const r = await cmd('Page.captureScreenshot', { format: 'png' }); FS.writeFileSync(`${process.env.SHOTS}/${name}.png`, Buffer.from(r.result.data, 'base64')); };
  return { ev, until, cmd, errors, shot };
}
const api = (tok) => async (m, p, body) => { const r = await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); return r.json().catch(() => null); };
const vis = (sel) => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; })()`;
const rect = (sel) => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height, b: r.bottom, r: r.right }; })()`;
const bar = `[...document.querySelectorAll('#appDock > button')].map((b) => b.dataset.go)`;
const tapGo = (A, g, where = '#appDock') => A.ev(`document.querySelector('${where} [data-go="${g}"]').click(); true`);
const signIn = async (A, tok, mode) => {
  if (mode === 'phone') { await A.cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await A.cmd('Emulation.setTouchEmulationEnabled', { enabled: true }); }
  else await A.cmd('Emulation.setDeviceMetricsOverride', { width: 420, height: 900, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(tok)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && document.querySelectorAll('#appDock > button').length > 0`, 15000);
};
try {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(APP + 'api/health')).ok) break; } catch {} await sleep(150); }
  const t = Date.now();
  const a = await api()('POST', '/auth', { mode: 'create', workspace: 'Flowline ' + t, name: 'Ada Owner', email: `ada${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const ada = api(a.token);
  let st = await ada('GET', '/state');
  await ada('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const samA = await api()('POST', '/auth', { mode: 'join', workspace: st.workspace.name, code: st.workspace.inviteCode, name: 'Sam Field', email: `sam${t}@t.test`, password: 'longenough2', device: 'iPhone', deviceId: 'd2' });
  const jobs = (await ada('POST', '/projects/defaults', {})).projects.find((p) => p.kind === 'job');
  const jt = jobs.types[0];
  const mkFlow = async (name, p, ty) => { const f = await ada('POST', '/job-flows', { name, list: { projectId: p.id, typeId: ty.id }, steps: [{ kind: 'client', name: 'Client' }, { kind: 'details', name: 'Details' }] }); await ada('POST', `/job-flows/${f.id}/publish`); return f; };
  const install = await mkFlow('Install', jobs, jobs.types[0]);
  const gut = await ada('POST', '/projects', { template: 'board', name: 'Gutters', kind: 'job' });
  const gt = gut.types[0], gs = gt.fields.find((f) => f.key === 'stage');
  await ada('POST', `/projects/${gut.id}/schema`, { op: 'updateField', typeId: gt.id, fieldId: gs.id, choices: [{ label: 'Booked', color: 'blue' }, { label: 'Cleaned', color: 'amber' }, { label: 'Paid', color: 'green' }] });
  const gutter = await mkFlow('Gutter clean', gut, gt);

  let A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(a.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 15000);
  const openBoard = async (name) => {
    await A.ev(`(document.querySelector('#side [data-tab=work]') || document.querySelector('[data-tab=work]')).click(); true`);
    await A.until(`!!document.querySelector('#workTabs [data-tab=projects]')`);
    await A.ev(`document.querySelector('#workTabs [data-tab=projects]').click(); true`);
    await A.until(`!!document.querySelector('#projects .bt-all')`, 10000);
    await A.ev(`document.querySelector('#projects .bt-all').click(); true`);
    const card = `[...document.querySelectorAll('#projects .pj-grid .pj-card')].find((c) => c.querySelector('b')?.firstChild?.textContent.trim() === ${JSON.stringify(name)})`;
    await A.until(`!!${card}`, 8000);
    await A.ev(`${card}.click(); true`);
    await A.until(`!!document.querySelector('#projects .pj-board')`, 8000);
  };
  // The ⚡ ▾ button says which flow in its label (the owner, 2026-11-29: just the icon, left of All boards).
  const flowBtn = `document.querySelector('#projects .pj-flow')?.getAttribute('aria-label')`;
  const menu = `[...document.querySelectorAll('#menu button')].map((b) => b.textContent.trim())`;
  const pickMenu = (txt) => A.ev(`[...document.querySelectorAll('#menu button')].find((b) => b.textContent.includes(${JSON.stringify(txt)})).click(); true`);
  await openBoard('Jobs');
  ok(await A.until(`/Flow: None/.test(${flowBtn} || '')`, 8000), 'a Job board has one Flow button: ' + await A.ev(flowBtn));
  ok(await A.ev(`(() => { const f = document.querySelector('#projects .pj-flow'), a = document.querySelector('#projects .bt-all'); return f.parentElement.classList.contains('bt-strip') && f.nextElementSibling === a && f.textContent.replace(/\\s+/g, '') === '⚡▾'; })()`), 'it’s just ⚡ ▾, left of All boards in the tab row');
  ok(await A.ev(`!document.querySelector('#projects .pj-top') && !document.querySelector('#projects .pj-types') && !!document.querySelector('#projects .pj-bar [aria-label="Project options"]') && !!document.querySelector('#projects .pj-bar .pj-close')`), 'no header row: a one-list board shows no list name, and ⋯ and ✕ are in the bar');
  await A.ev(`document.querySelector('#projects .pj-flow').click(); true`);
  ok(await A.until(`(${menu}).some((x) => x.includes('Install')) && !(${menu}).some((x) => x.includes('Gutter clean')) && (${menu}).some((x) => x.includes('Build a flow for this board')) && (${menu}).some((x) => x.includes('Use a flow from another board'))`), 'its menu: the flows on this board (only), + Build a flow for this board, Use a flow from another board: ' + await A.ev(`(${menu}).join(' | ')`));
  await pickMenu('Install');
  ok(await A.until(`/Flow: .*Install/.test(${flowBtn} || '')`), 'picking Install: the button says so');
  ok((await ada('GET', '/projects')).find((p) => p.id === jobs.id)?.flowId === install.id, 'and the board keeps it');
  // + New job starts on it.
  await A.ev(`[...document.querySelectorAll('#projects .pj-bar .primary-btn')].find((b) => /New job/.test(b.textContent)).click(); true`);
  ok(await A.until(`document.querySelector('#sheet h2')?.textContent === 'New job' && document.querySelector('#sheet select[aria-label=Flow]')?.value === ${JSON.stringify(install.id)}`, 8000), '+ New job starts on Install');
  await A.ev(`(() => { const i = document.querySelector('#sheet input[placeholder]'); i.value = 'FL-JOB Burns home'; i.dispatchEvent(new Event('input')); document.querySelector('#sheet .btns .primary-btn').click(); return true; })()`);
  let made = null; for (let i = 0; i < 40 && !made; i++) { made = ((await ada('GET', '/jobs')).jobs || []).find((j) => /FL-JOB/.test(j.name || '')); if (!made) await sleep(200); }
  ok(made?.run?.flowId === install.id && made.projectId === jobs.id, 'the job is on the board, running Install: ' + JSON.stringify(made && { flow: made.run?.flowId, p: made.projectId }));
  // Use a flow from another board, on a board with jobs: the columns stay.
  await openBoard('Jobs');
  await A.ev(`document.querySelector('#projects .pj-flow').click(); true`);
  await A.until(`(${menu}).some((x) => x.includes('Use a flow from another board'))`);
  await pickMenu('Use a flow from another board');
  ok(await A.until(`[...document.querySelectorAll('#sheet [data-flow]')].map((b) => b.textContent).join('|').includes('Gutter clean')`), 'a short list of the other boards’ flows');
  await A.ev(`document.querySelector('#sheet [data-flow="${gutter.id}"]').click(); true`);
  ok(await A.until(`/Flow: .*Gutter clean/.test(${flowBtn} || '')`, 10000), 'picking one copies it onto this board and starts new jobs on it: ' + await A.ev(flowBtn));
  ok(await A.ev(`[...document.querySelectorAll('#projects .pj-col .pj-col-h b')].map((b) => b.textContent).join('|')`) === 'New|Scheduled|In progress|Done', 'a board with jobs keeps its columns');
  const flows = (await ada('GET', '/job-flows')).flows;
  const nowFlow = (await ada('GET', '/projects')).find((p) => p.id === jobs.id).flowId;
  const copy = flows.find((f) => f.id === nowFlow);
  ok(copy && copy.id !== gutter.id && copy.version && copy.version.body.list.projectId === jobs.id, 'a published copy on this board’s list (the other board keeps its own)');
  // An empty board takes the flow's columns.
  await ada('POST', '/projects', { template: 'board', name: 'FL Empty', kind: 'job' });
  await openBoard('FL Empty');
  await A.ev(`document.querySelector('#projects .pj-flow').click(); true`);
  await A.until(`(${menu}).some((x) => x.includes('Use a flow from another board'))`);
  await pickMenu('Use a flow from another board');
  await A.until(`!!document.querySelector('#sheet [data-flow="${gutter.id}"]')`);
  await A.ev(`document.querySelector('#sheet [data-flow="${gutter.id}"]').click(); true`);
  ok(await A.until(`[...document.querySelectorAll('#projects .pj-col .pj-col-h b')].map((b) => b.textContent).join('|') === 'Booked|Cleaned|Paid'`, 10000), 'an empty board takes that flow’s columns: ' + await A.ev(`[...document.querySelectorAll('#projects .pj-col .pj-col-h b')].map((b) => b.textContent).join('|')`));
  ok(await A.until(`/Flow: Gutter clean$/.test(${flowBtn} || '') && !/copy/.test(${flowBtn})`), 'and runs it, under the same name (no “copy”): ' + await A.ev(flowBtn));
  await A.shot('board-flow');
  // + Build a flow for this board: the builder, on this board's list.
  await A.ev(`document.querySelector('#projects .pj-flow').click(); true`);
  await A.until(`(${menu}).some((x) => x.includes('Build a flow for this board'))`);
  await pickMenu('Build a flow for this board');
  ok(await A.until(`!!document.querySelector('#sheet select[aria-label="Job list"]') && /FL Empty/.test(document.querySelector('#sheet select[aria-label="Job list"]').selectedOptions[0]?.textContent || '')`, 8000), '+ Build a flow starts a new flow on this board');
  await A.ev(`document.querySelector('#sheet .sheet-close, #sheet [aria-label=Close]')?.click(); document.querySelector('#sheet').classList.add('hidden'); true`);
  // Edit it: the flow builder.
  await openBoard('Jobs');
  await A.ev(`document.querySelector('#projects .pj-flow').click(); true`);
  await A.until(`(${menu}).some((x) => x.includes('Edit'))`);
  await pickMenu('Edit');
  ok(await A.until(`!document.querySelector('#tool').classList.contains('hidden') && !!document.querySelector('#tool .fb-board, #tool .jb-builder, #tool [data-jb=flows].on')`, 8000), 'Edit opens it in the flow builder');
  ok(A.errors.length === 0, 'no errors: ' + A.errors.slice(0, 3).join(' | '));
  // A member: which flow it is, no menu.
  A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.clear(); localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(samA.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 15000);
  await openBoard('Jobs');
  ok(await A.until(`/Flow: .*Gutter clean/.test(${flowBtn} || '') && document.querySelector('#projects .pj-flow').tagName !== 'BUTTON'`, 8000), 'Sam (a member) sees the flow, with no menu: ' + await A.ev(flowBtn));
  ok(A.errors.length === 0, 'no errors: ' + A.errors.slice(0, 3).join(' | '));
} catch (e) { console.log('FAIL threw', e.stack || e); fails++; }
finally { srv.kill(); chrome.kill(); }
if (fails) console.log(srv.log.slice(-1500));
console.log(fails ? `boards_flow_ui: ${fails} failed` : 'boards_flow_ui: all passed');
process.exit(fails ? 1 : 0);
