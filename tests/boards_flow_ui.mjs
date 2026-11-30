// A Job board's flow (the owner, 2026-11-29: "the job flow dictates whats on the boards tab … the columns literal titles
// need to be what was created in the job flow builder.. all this "flow a job belong to" OR borrow flow from another
// board" … is wrong a needs to go … when switching the job flow from the job flow icon on the boards page.. the current
// page should switch (The titles and flow of the columns) … if users want to use multiple job flows on different boards
// they can always open new tabs of boards"). One ⚡ ▾ on a Job board: every job flow of the team; picking one asks
// first (its columns, where jobs go) and switches the board's columns to the flow's; + New job starts on it; Edit it;
// + New job flow. Renaming a phase in the builder and publishing renames it on every board on the flow. Members see
// which flow it is, not the menu.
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
  const colsNow = `[...document.querySelectorAll('#projects .pj-col .pj-col-h b')].map((b) => b.textContent).join('|')`;
  await openBoard('Jobs');
  ok(await A.until(`/Flow: Install/.test(${flowBtn} || '')`, 8000), 'the board a flow was built on is on it: ' + await A.ev(flowBtn));
  ok(await A.ev(`(() => { const f = document.querySelector('#projects .pj-flow'), a = document.querySelector('#projects .bt-all'); return f.parentElement.classList.contains('bt-strip') && f.nextElementSibling === a && f.textContent.replace(/\\s+/g, '').endsWith('▾'); })()`), 'it’s the flow’s icon and ▾, left of All boards in the tab row');
  ok(await A.ev(`!document.querySelector('#projects .pj-top') && !document.querySelector('#projects .pj-types') && !!document.querySelector('#projects .pj-bar [aria-label="Project options"]') && !!document.querySelector('#projects .pj-bar .pj-close')`), 'no header row: a one-list board shows no list name, and ⋯ and ✕ are in the bar');
  // + New job starts on it.
  await A.ev(`[...document.querySelectorAll('#projects .pj-bar .primary-btn')].find((b) => /New job/.test(b.textContent)).click(); true`);
  ok(await A.until(`document.querySelector('#sheet h2')?.textContent === 'New job' && document.querySelector('#sheet select[aria-label=Flow]')?.value === ${JSON.stringify(install.id)}`, 8000), '+ New job starts on Install');
  await A.ev(`(() => { const i = document.querySelector('#sheet input[placeholder]'); i.value = 'FL-JOB Burns home'; i.dispatchEvent(new Event('input')); document.querySelector('#sheet .btns .primary-btn').click(); return true; })()`);
  let made = null; for (let i = 0; i < 40 && !made; i++) { made = ((await ada('GET', '/jobs')).jobs || []).find((j) => /FL-JOB/.test(j.name || '')); if (!made) await sleep(200); }
  ok(made?.run?.flowId === install.id && made.projectId === jobs.id, 'the job is on the board, running Install: ' + JSON.stringify(made && { flow: made.run?.flowId, p: made.projectId }));
  await A.ev(`document.querySelector('#sheet').classList.add('hidden'); true`);

  // The menu: every flow of the team, no borrowing.
  await openBoard('Jobs');
  await A.until(`!!document.querySelector('#projects .pj-flow')`, 8000);
  await A.ev(`document.querySelector('#projects .pj-flow').click(); true`);
  ok(await A.until(`(${menu}).some((x) => x.includes('Install')) && (${menu}).some((x) => x.includes('Gutter clean')) && (${menu}).some((x) => x.includes('New job flow'))`), 'its menu: every job flow (Install and Gutter clean, built on another board), + New job flow: ' + await A.ev(`(${menu}).join(' | ')`));
  ok(await A.ev(`!(${menu}).some((x) => /another board|belong/i.test(x))`), 'no “Use a flow from another board”');
  // Switch to Gutter clean: it asks first.
  await pickMenu('Gutter clean');
  ok(await A.until(`!document.querySelector('#sheet').classList.contains('hidden') && [...document.querySelectorAll('#sheet .pjs-col')].map((c) => c.querySelector('.pjs-name').textContent).join('|') === 'Booked|Cleaned|Paid'`, 8000), 'picking Gutter clean shows the columns the board will have');
  ok(await A.ev(`/1 job in New goes to Booked/.test(document.querySelector('#sheet .pjs-move')?.textContent || '')`), 'and where its job goes: ' + await A.ev(`document.querySelector('#sheet .pjs-move')?.textContent`));
  // The owner, 2026-11-29: "make the size of the popup fit the content … pop up right in the middle of the page".
  ok(await A.ev(`(() => { const r = document.querySelector('#sheet .sheet').getBoundingClientRect(); const cx = r.left + r.width / 2, cy = r.top + r.height / 2; return r.height < innerHeight * 0.7 && Math.abs(cx - innerWidth / 2) < 40 && Math.abs(cy - innerHeight / 2) < 60; })()`), 'it’s in the middle of the page, as tall as what’s in it');
  await sleep(500); await A.shot('switch-ask');
  await A.ev(`document.querySelector('#sheet .btns .primary-btn').click(); true`);
  ok(await A.until(`${colsNow} === 'Booked|Cleaned|Paid'`, 10000), 'Switch: the board’s columns are Gutter clean’s, the same page: ' + await A.ev(colsNow));
  ok(await A.until(`/Flow: Gutter clean$/.test(${flowBtn} || '')`), 'the button says Gutter clean: ' + await A.ev(flowBtn));
  ok(await A.until(`[...document.querySelectorAll('#projects .pj-col')][0]?.textContent.includes('FL-JOB Burns home')`, 8000), 'its job is in Booked');
  ok((await ada('GET', '/job-flows')).flows.length === 2, 'nothing copied');
  await sleep(400); await A.shot('switched');
  // + New job on it starts on Gutter clean, on this board.
  await A.ev(`[...document.querySelectorAll('#projects .pj-bar .primary-btn')].find((b) => /New job/.test(b.textContent)).click(); true`);
  ok(await A.until(`document.querySelector('#sheet h2')?.textContent === 'New job' && document.querySelector('#sheet select[aria-label=Flow]')?.value === ${JSON.stringify(gutter.id)}`, 8000), '+ New job now starts on Gutter clean');
  await A.ev(`(() => { const i = document.querySelector('#sheet input[placeholder]'); i.value = 'FL-GUT Dunn home'; i.dispatchEvent(new Event('input')); document.querySelector('#sheet .btns .primary-btn').click(); return true; })()`);
  let g2 = null; for (let i = 0; i < 40 && !g2; i++) { g2 = ((await ada('GET', '/jobs')).jobs || []).find((j) => /FL-GUT/.test(j.name || '')); if (!g2) await sleep(200); }
  ok(g2?.run?.flowId === gutter.id && g2.projectId === jobs.id, 'that job runs Gutter clean on Jobs: ' + JSON.stringify(g2 && { flow: g2.run?.flowId, p: g2.projectId }));
  await A.ev(`document.querySelector('#sheet').classList.add('hidden'); true`);

  // Edit it: rename a phase in the builder and publish: every board on it follows.
  await openBoard('Jobs');
  await A.until(`!!document.querySelector('#projects .pj-flow')`, 8000);
  await A.ev(`document.querySelector('#projects .pj-flow').click(); true`);
  await A.until(`(${menu}).some((x) => x.includes('Edit'))`);
  await pickMenu('Edit');
  ok(await A.until(`!!document.querySelector('#tool .fb-colname[data-phase-name="Cleaned"]')`, 8000), 'Edit opens Gutter clean in the flow builder, with its columns');
  await A.ev(`(() => { const i = document.querySelector('#tool .fb-colname[data-phase-name="Cleaned"]'); i.value = 'Washed'; i.dispatchEvent(new Event('change')); return true; })()`);
  await A.until(`!!document.querySelector('#tool .fb-col[data-phase="Washed"]')`, 5000);
  await A.ev(`document.querySelector('#tool [data-act=publish]').click(); true`);
  const stOf = async (id) => (await ada('GET', '/projects')).find((p) => p.id === id).types[0].fields.find((f) => f.key === 'stage').choices.map((c) => c.label).join('|');
  let both = false; for (let i = 0; i < 40 && !both; i++) { both = (await stOf(jobs.id)) === 'Booked|Washed|Paid' && (await stOf(gut.id)) === 'Booked|Washed|Paid'; if (!both) await sleep(200); }
  ok(both, 'published: Jobs and Gutters both say Washed: ' + await stOf(jobs.id) + ' / ' + await stOf(gut.id));
  await openBoard('Jobs');
  ok(await A.until(`${colsNow} === 'Booked|Washed|Paid'`, 8000), 'and the board shows it: ' + await A.ev(colsNow));

  // Back to Install: its own columns come back.
  await A.ev(`document.querySelector('#projects .pj-flow').click(); true`);
  await A.until(`(${menu}).some((x) => x.includes('Install'))`);
  await pickMenu('Install');
  await A.until(`!document.querySelector('#sheet').classList.contains('hidden') && !!document.querySelector('#sheet .pjs-col')`, 8000);
  ok(await A.ev(`/2 jobs .* go to New/.test(document.querySelector('#sheet .pjs-move')?.textContent || '')`), 'it says 2 jobs go to New: ' + await A.ev(`document.querySelector('#sheet .pjs-move')?.textContent`));
  await A.ev(`document.querySelector('#sheet .btns .primary-btn').click(); true`);
  ok(await A.until(`${colsNow} === 'New|Scheduled|In progress|Done'`, 10000), 'switched back to Install’s columns: ' + await A.ev(colsNow));
  // + New job flow: the template gallery.
  await A.ev(`document.querySelector('#projects .pj-flow').click(); true`);
  await A.until(`(${menu}).some((x) => x.includes('New job flow'))`);
  await pickMenu('New job flow');
  ok(await A.until(`!document.querySelector('#tool').classList.contains('hidden') && !!document.querySelector('#tool .tg-fams, #tool .tg-q')`, 8000), '+ New job flow opens the templates');
  ok(A.errors.length === 0, 'no errors: ' + A.errors.slice(0, 3).join(' | '));
  // A member: which flow it is, no menu.
  A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.clear(); localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(samA.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 15000);
  await openBoard('Jobs');
  ok(await A.until(`/Flow: Install/.test(${flowBtn} || '') && document.querySelector('#projects .pj-flow').tagName !== 'BUTTON'`, 8000), 'Sam (a member) sees the flow, with no menu: ' + await A.ev(flowBtn));
  ok(await A.until(`${colsNow} === 'New|Scheduled|In progress|Done'`, 8000), 'and its columns');
  ok(A.errors.length === 0, 'no errors: ' + A.errors.slice(0, 3).join(' | '));
} catch (e) { console.log('FAIL threw', e.stack || e); fails++; }
finally { srv.kill(); chrome.kill(); }
if (fails) console.log(srv.log.slice(-1500));
console.log(fails ? `boards_flow_ui: ${fails} failed` : 'boards_flow_ui: all passed');
process.exit(fails ? 1 : 0);
