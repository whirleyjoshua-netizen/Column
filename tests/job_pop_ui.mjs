// A job card pops up where it's tapped (the owner, 2026-11-29: "from the crew page in the calendar tab when clicking on a
// job it routes me to the board … i would like the job card to pop up where ever its clicked … if working in the crew
// tab on calendar the job card should simply pop up there"). Rico, at full size on Calendar → Crew → Day, taps Sam's
// Burns Home tile: the job's card pops up over the calendar, which stays behind it; Boards isn't lit and no board tab
// is added. ✕ closes it and he's still on Crew. Escape and a tap on the dimmed page close it too. Boards itself still
// opens a job in the board's own panel, not a pop-up.
import * as FS from 'node:fs';
import WebSocket from '../server/node_modules/ws/index.js';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/job_pop_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5541, CDP = 9811, APP = `http://127.0.0.1:${PORT}/`;
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: APP.slice(0, -1), DATA_DIR: DIR + '/data', MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1', MAPBOX_TOKEN: '' }, stdio: 'ignore' });
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${DIR}/chrome`, '--no-first-run', '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
async function tab(url) {
  let t;
  for (let i = 0; i < 80 && !t; i++) { await sleep(200); try { t = await (await fetch(`http://127.0.0.1:${CDP}/json/new?` + url, { method: 'PUT' })).json(); } catch {} }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  let n = 0; const wait = new Map();
  const errors = [];
  ws.on('message', (d) => { const m = JSON.parse(d); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); });
  const cmd = (method, params = {}) => new Promise((r) => { const id = ++n; wait.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  await cmd('Runtime.enable');
  const ev = async (expr) => { const r = await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'eval failed'); return r.result?.result?.value; };
  const until = async (expr, ms = 10000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(expr).catch(() => false)) return true; await sleep(120); } return false; };
  const tap = async (expr) => {
    await until(`!!(${expr})`, 8000);
    const [x, y] = await ev(`(() => { const e = ${expr}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cmd('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
    await sleep(150);
  };
  const pick = (sel, value) => ev(`(() => { const s = ${sel}; s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value === ${JSON.stringify(value)}; })()`);
  return { ev, until, tap, pick, cmd, errors };
}
try {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(APP + 'api/health')).ok) break; } catch {} await sleep(150); }
  const t = Date.now();
  const post = async (p, b) => (await fetch(APP + 'api' + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json();
  const a = await post('/auth', { mode: 'create', workspace: 'Pop ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = async (m, p, b) => { const r = await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + a.token }, body: b ? JSON.stringify(b) : undefined }); return r.json().catch(() => null); };
  let st = await rico('GET', '/state');
  await post('/auth', { mode: 'join', workspace: 'Pop ' + t, code: st.workspace.inviteCode, name: 'Sam Reed', email: `sam${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  st = await rico('GET', '/state');
  const samId = st.workspace.members.find((x) => x.name === 'Sam Reed').id;
  const d0 = new Date(); const today = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, '0')}-${String(d0.getDate()).padStart(2, '0')}`;
  const p = await rico('POST', '/projects', { template: 'trades', trades: ['cleaning'] });
  const tp = p.types[0];
  const j1 = await rico('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { job: 'Burns Home', address: '120 Main St' } });
  await rico('POST', `/records/${j1.id}/visits`, { kind: 'Cleaning', date: today, start: 540, end: 600, memberIds: [samId] });

  const A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.href.startsWith(${JSON.stringify(APP)}) && document.readyState === 'complete'`, 15000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(a.token)})); localStorage.setItem('column.dayView', JSON.stringify('crew')); localStorage.setItem('column.jbSched', JSON.stringify('day')); localStorage.removeItem('column.crewMap'); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 20000); await sleep(600);
  const openCrew = async () => {
    await A.ev(`(document.querySelector('#side [data-tab=work]') || document.querySelector('[data-tab=work]')).click(); true`);
    await A.until(`!!document.querySelector('#day .day-modes [data-view=crew]')`);
    await A.ev(`document.querySelector('#day .day-modes [data-view=crew]').click(); true`);
    await A.ev(`document.querySelector('#day .crew-seg [data-sched=day]')?.click(); true`);
    return A.until(`!!document.querySelector('#day .cb-row[data-person="${samId}"] .cb-tile')`, 15000);
  };
  ok(await openCrew(), '(setup) Crew → Day with Sam’s Burns Home tile');
  const tabsBefore = await A.ev(`document.querySelectorAll('#projects .bt-tab').length`);
  const tapTile = async () => {
    const T = await A.ev(`(() => { const r = document.querySelector('#day .cb-row[data-person="${samId}"] .cb-tile').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await A.cmd('Input.dispatchMouseEvent', { type, x: T.x, y: T.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
  };
  const popped = `(() => { const r = document.querySelector('#projects'); const pn = r.querySelector('.pj-panel'); return !r.classList.contains('hidden') && r.classList.contains('pj-pop') && !!pn && pn.dataset.id === ${JSON.stringify(j1.id)} && pn.getBoundingClientRect().width > 300 && getComputedStyle(r.querySelector('.bt-strip') || document.body).display !== 'flex'; })()`;
  const crewBehind = `!document.querySelector('#day').classList.contains('hidden') && !!document.querySelector('#day .cb-row[data-person="${samId}"] .cb-tile')`;
  await tapTile();
  ok(await A.until(popped, 8000), 'tapping the tile pops up Burns Home’s card (on the visit tapped): ' + await A.ev(`(() => { const r = document.querySelector('#projects'); const pn = r.querySelector('.pj-panel'); return [r.className, !!pn, pn && pn.getBoundingClientRect().width, getComputedStyle(r.querySelector('.bt-strip') || document.body).display, (pn?.textContent || '').slice(0, 60)].join(' | '); })()`));
  ok(await A.ev(crewBehind), 'the calendar stays behind it, on Crew');
  ok(await A.ev(`(() => { const pn = document.querySelector('#projects .pj-panel').getBoundingClientRect(); return pn.left > 200 && pn.right < innerWidth - 200; })()`), 'the card sits in the middle of the page, not as a side panel on a board');
  ok(await A.ev(`!document.querySelector('#projects .pj-board, #projects .pj-bar') || getComputedStyle(document.querySelector('#projects .pj-bar')).display === 'none'`), 'no board around it');
  ok(await A.ev(`![...document.querySelectorAll('[data-tab=projects].on, [data-go="tab:projects"].on')].length`), 'Boards isn’t lit');
  if (process.env.SHOTS) { const r = await A.cmd('Page.captureScreenshot', { format: 'png' }); FS.writeFileSync(process.env.SHOTS + '/job-pop.png', Buffer.from(r.result.data, 'base64')); }
  await A.ev(`document.querySelector('#projects .pj-panel-h [aria-label=Close]').click(); true`);
  ok(await A.until(`document.querySelector('#projects').classList.contains('hidden') && !document.querySelector('#projects').classList.contains('pj-pop')`), '✕ closes it');
  ok(await A.ev(crewBehind), 'and he’s still on Crew');
  // Escape.
  await tapTile();
  await A.until(popped, 8000);
  await A.cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await A.cmd('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  ok(await A.until(`document.querySelector('#projects').classList.contains('hidden')`), 'Escape closes it');
  // A tap on the dimmed page.
  await tapTile();
  await A.until(popped, 8000);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await A.cmd('Input.dispatchMouseEvent', { type, x: 60, y: 500, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
  ok(await A.until(`document.querySelector('#projects').classList.contains('hidden')`), 'a tap beside the card closes it');
  ok(await A.ev(crewBehind), 'still on Crew');
  // Boards itself: the job opens in the board's own panel.
  await A.ev(`document.querySelector('[data-tab=projects]').click(); true`);
  ok(await A.until(`!document.querySelector('#projects').classList.contains('hidden') && !document.querySelector('#projects').classList.contains('pj-pop') && !!document.querySelector('#projects .pj-board .pj-card-r')`, 10000), 'Boards opens as a page, not a pop-up');
  ok(await A.ev(`document.querySelectorAll('#projects .bt-tab').length`) >= 1 && tabsBefore <= await A.ev(`document.querySelectorAll('#projects .bt-tab').length`), '(Boards has its tabs)');
  await A.ev(`[...document.querySelectorAll('#projects .pj-card-r')].find((x) => /Burns Home/.test(x.textContent)).click(); true`);
  ok(await A.until(`!!document.querySelector('#projects .pj-board') && document.querySelector('#projects .pj-panel')?.dataset.id === ${JSON.stringify(j1.id)} && !document.querySelector('#projects').classList.contains('pj-pop')`), 'a card on a board opens beside the board, as before: ' + await A.ev(`[document.querySelector('#projects').className, !!document.querySelector('#projects .pj-board'), (document.querySelector('#projects .pj-panel')?.textContent || 'no panel').slice(0, 50), [...document.querySelectorAll('#projects .pj-card-r')].map((x) => x.textContent.slice(0, 20)).join(',')].join(' | ')`));
  ok(A.errors.length === 0, 'no errors on the page' + (A.errors.length ? ': ' + A.errors.join(' | ').slice(0, 300) : ''));
} catch (e) {
  ok(false, 'threw ' + e.stack);
} finally {
  srv.kill(); chrome.kill();
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
