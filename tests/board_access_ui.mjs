// Board access in the app (the flow editor rework, step 3; docs/jobflows/BOARD-ACCESS.md): an owner picks, in
// Settings → Team, the boards in a member's workspace and the one their Boards opens on; the member's Boards then
// opens on it and lists only those, and a new job goes only on those.
import * as FS from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/boardaccessui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5517, APP = `http://127.0.0.1:${PORT}/`, CDP = 9969;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
try { (await import('node:child_process')).execSync(`pkill -f remote-debugging-port=${CDP}`); await sleep(400); } catch {}
FS.rmSync(`${S}/dk/chrome-boardaccessui`, { recursive: true, force: true });
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${S}/dk/chrome-boardaccessui`, '--no-first-run', '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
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
  const post = async (body) => (await fetch(APP + 'api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  const auth = await post({ mode: 'create', workspace: 'BA ' + t, name: 'Rico Vega', email: `r${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const api = async (m, p, body) => (await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth.token }, body: body ? JSON.stringify(body) : undefined })).json();
  const st = await api('GET', '/state');
  await api('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const sam = await post({ mode: 'join', workspace: 'BA ' + t, code: st.workspace.inviteCode, name: 'Sam Lee', email: `s${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  const hvac = await api('POST', '/projects', { template: 'trades', trades: ['hvac'], name: 'HVAC jobs' });
  const roof = await api('POST', '/projects', { template: 'trades', trades: ['roofing'], name: 'Roofing jobs' });
  const ops = await api('POST', '/projects', { template: 'team', name: 'Office' });

  A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  const signIn = async (tok) => { await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(tok)})); location.reload(); true`).catch(() => {}); await A.until(`!document.querySelector('#app')?.classList.contains('hidden') && !!document.querySelector('#settingsBtn')`, 20000); };

  // ---- Rico, in Settings → Team ----
  await signIn(auth.token);
  await A.tap(`document.querySelector('#settingsBtn')`);
  await A.tap(`document.querySelector('#settings .setx-item[data-page=access]')`);
  ok(await A.until(`!!document.querySelector('#settings .ba-sec [data-ba="person:${sam.memberId || ''}"]') || !!document.querySelector('#settings .ba-sec .ba-row')`), 'Settings → Team has Boards in each person’s workspace');
  const ROW = `[...document.querySelectorAll('#settings .ba-row')].find((r) => r.textContent.includes('Sam Lee'))`;
  ok(await A.ev(`${ROW}.textContent.includes('Every board')`), 'Sam has every board at first');
  await shot('1-settings');
  await A.tap(`${ROW}.querySelector('[data-act=ba-edit]')`);
  ok(await A.until(`!!document.querySelector('#sheet .ba-mode')`), 'Change opens Boards for Sam Lee');
  await A.tap(`document.querySelector('#sheet .ba-mode [data-mode=only]')`);
  ok(await A.until(`!document.querySelector('#sheet .ba-picks').classList.contains('hidden')`), 'Only these shows the boards to tick');
  await A.ev(`(() => { for (const l of document.querySelectorAll('#sheet .ba-pick')) { const i = l.querySelector('input'); if (/HVAC jobs|Office/.test(l.textContent)) { i.checked = true; i.dispatchEvent(new Event('change')); } } return true; })()`);
  ok(await A.ev(`[...document.querySelectorAll('#sheet [data-field=ba-start] option')].map((o) => o.textContent).join('|').replace(/\S+ /g, (w) => w)`).then((x) => /HVAC jobs/.test(x) && /Office/.test(x) && !/Roofing/.test(x)), 'Opens on offers just the boards ticked');
  await A.pick(`document.querySelector('#sheet [data-field=ba-start]')`, hvac.id);
  await shot('2-sheet');
  await A.tap(btnText('#sheet', 'Save'));
  ok(await A.until(`${ROW}?.textContent.includes('Only HVAC jobs, Office') && ${ROW}?.textContent.includes('opens on HVAC jobs')`), 'Sam’s row says only HVAC jobs and Office, opening on HVAC jobs');
  const ba = (await api('GET', '/state')).workspace.boardAccess.people;
  ok(Object.values(ba).some((r) => r.mode === 'only' && r.boards.length === 2 && r.start === hvac.id), 'and it’s saved for Sam');

  // ---- Sam ----
  await signIn(sam.token);
  await A.ev(`document.querySelector('#tabs [data-tab=projects], #workTabs [data-tab=projects]')?.click() || (document.querySelector('[data-tab=work]').click(), true); true`);
  await A.until(`!!document.querySelector('#workTabs [data-tab=projects]') || !document.querySelector('#projects').classList.contains('hidden')`, 8000);
  await A.ev(`document.querySelector('#workTabs [data-tab=projects]')?.click(); true`);
  ok(await A.until(`!document.querySelector('#projects').classList.contains('hidden') && document.querySelector('#projects')?.textContent.includes('HVAC jobs') && !document.querySelector('#projects .pj-grid')`, 8000), 'Sam’s Boards opens on HVAC jobs');
  await shot('3-sam-start');
  // Back to the list of boards: only his.
  const tabs = await A.ev(`[...document.querySelectorAll('#projects .bt-tab .bt-name')].map((b) => b.textContent).join('|')`);
  ok(tabs.includes('HVAC jobs') && !tabs.includes('Roofing'), `his board tabs have HVAC jobs, not Roofing (${tabs})`);
  await A.tap(`document.querySelector('#projects .bt-all')`);
  await A.until(`!!document.querySelector('#projects .pj-card')`, 6000);
  const names = await A.ev(`[...document.querySelectorAll('#projects .pj-card b')].map((b) => b.textContent).join('|')`);
  await shot('4-sam-boards');
  const listed = await A.ev(`fetch('/api/state', { headers: { authorization: 'Bearer ' + JSON.parse(localStorage.getItem('column.token')) } }).then((r) => r.json()).then((s) => JSON.stringify(s.workspace.myBoards))`);
  ok(/"mode":"only"/.test(listed) && listed.includes(hvac.id) && listed.includes(ops.id) && !listed.includes(roof.id), `Sam’s workspace is HVAC jobs and Office (${listed})`);
  ok(names.includes('HVAC jobs') && names.includes('Office') && !names.includes('Roofing'), `his Boards list is HVAC jobs and Office, not Roofing (${names})`);
  ok(!A.errors.length, 'no errors on the page: ' + A.errors.join(' | '));
} catch (e) {
  console.log('FAIL ' + (e.stack || e));
  fails++;
} finally {
  A?.close(); chrome.kill(); srv.kill();
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
