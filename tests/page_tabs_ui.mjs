// Any page kept as a Boards tab (the owner, 2026-11-29: "I want any page to be able to open and saved as a boards tab
// … like how we can pin things … quick access while working especially with tools full page"). At full size, Rico's
// Boards tabs (his boards and the pages he kept) run across the top of every page, not just Boards. On Jobs he taps
// + This page: Jobs is a tab. On Calendar, the Jobs tab takes him back to Jobs, lit; he keeps Calendar too. A board's
// tab opens the board, and Boards' own row has his page tabs. ✕ closes one, and a reload keeps what's left. The server
// keeps only boards in his team and the app's own page keys.
import * as FS from 'node:fs';
import WebSocket from '../server/node_modules/ws/index.js';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/page_tabs_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5595, CDP = 9788, APP = `http://127.0.0.1:${PORT}/`;
const t = Date.now();
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: APP.slice(0, -1), DATA_DIR: DIR + '/data', MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1' }, stdio: 'ignore' });
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${DIR}/chrome`, '--no-first-run', '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
async function tab(url) {
  let tt;
  for (let i = 0; i < 80 && !tt; i++) { await sleep(200); try { tt = await (await fetch(`http://127.0.0.1:${CDP}/json/new?` + url, { method: 'PUT' })).json(); } catch {} }
  const ws = new WebSocket(tt.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  let n = 0; const wait = new Map();
  const errors = [];
  ws.on('message', (d) => { const m = JSON.parse(d); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
  const cmd = (method, params = {}) => new Promise((r) => { const id = ++n; wait.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  await cmd('Runtime.enable');
  const ev = async (expr) => { const r = await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.result?.exceptionDetails) throw new Error(expr.slice(0, 60) + ': ' + r.result.exceptionDetails.exception?.description); return r.result?.result?.value; };
  const until = async (expr, ms = 10000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(expr).catch(() => false)) return true; await sleep(120); } return false; };
  const tap = async (expr) => {
    await until(`!!(${expr})`, 8000);
    await until(`(() => { const e = ${expr}; if (!e) return false; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!top && (top === e || e.contains(top)); })()`, 6000);
    const [x, y] = await ev(`(() => { const e = ${expr}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cmd('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
    await sleep(150);
  };
  const fill = (sel, value) => ev(`(() => { const s = ${sel}; s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  const type = async (text) => { await cmd('Input.insertText', { text }); await sleep(60); };
  const key = async (k) => { const code = { Enter: 13, Escape: 27 }[k]; await cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: code, ...(k === 'Enter' ? { text: '\r' } : {}) }); await cmd('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: code }); await sleep(60); };
  return { ev, until, tap, fill, type, key, cmd, errors };
}
try {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(APP + 'api/health')).ok) break; } catch {} await sleep(150); }
  const post = async (p, b, tok) => (await fetch(APP + 'api' + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: JSON.stringify(b) })).json();
  const a = await post('/auth', { mode: 'create', workspace: 'Tabs ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const api = async (m, p, b) => { const r = await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + a.token }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
  let st = (await api('GET', '/state')).body;
  await api('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const board = (await api('POST', '/projects', { template: 'trades', trades: ['cleaning'] })).body;

  // The server: boards in the team, and page keys; anything else is dropped.
  let r = await api('PUT', '/account/board-tabs', { tabs: [board.id, 'go:tool:inventory', 'go:pin:doc:abc123', 'go:tab:../etc', 'go:javascript:alert(1)', 'nope', 'go:tab:day'], active: board.id });
  ok(r.status === 200 && r.body.tabs.join() === [board.id, 'go:tool:inventory', 'go:pin:doc:abc123', 'go:tab:day'].join(), 'the server keeps the board and page keys, and drops the rest (' + r.body?.tabs + ')');
  await api('PUT', '/account/board-tabs', { tabs: [board.id], active: board.id });

  const A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.href.startsWith(${JSON.stringify(APP)}) && document.readyState === 'complete'`, 15000);
  const load = async () => { await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(a.token)})); location.reload(); true`).catch(() => {}); await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('#workTabs [data-tab=jobs], [data-tab=work]')`, 20000); await sleep(800); };
  await load();
  const work = async (k) => { await A.ev(`(document.querySelector('#workTabs [data-tab=${k}]') || (document.querySelector('[data-tab=work]').click(), document.querySelector('#workTabs [data-tab=${k}]'))).click(); true`); await sleep(400); await A.ev(`document.querySelector('#workTabs [data-tab=${k}]')?.click(); true`); await sleep(500); };
  const row = `document.querySelector('#pageTabs')`;
  await work('jobs');
  ok(await A.until(`!${row}.hidden && !!${row}.querySelector('.bt-tab[data-board="${board.id}"]')`), 'on Jobs, his tabs run across the top: his board');
  ok(await A.until(`!!${row}.querySelector('.bt-add-page')`), 'with + This page');
  if (process.env.SHOTS) { const sh = await A.cmd('Page.captureScreenshot', { format: 'png' }); FS.writeFileSync(process.env.SHOTS + '/tabs-jobs.png', Buffer.from(sh.result.data, 'base64')); }
  ok(await A.ev(`(() => { const b = ${row}.querySelector('.bt-add-page').getBoundingClientRect(); return document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest('#pageTabs') === ${row}; })()`), 'the row is on top, not under the Jobs page');
  await A.tap(`${row}.querySelector('.bt-add-page')`);
  ok(await A.until(`!!${row}.querySelector('.bt-page[data-page="tab:jobs"].on') && !${row}.querySelector('.bt-add-page')`), 'Jobs is a tab now, lit, and + This page goes');
  let me = (await api('GET', '/state')).body;
  const tabsNow = async () => ((await api('GET', '/account')).body?.boardTabs?.tabs || me.me?.boardTabs?.tabs || []);
  await sleep(500);
  ok((await tabsNow()).includes('go:tab:jobs'), 'kept on his account');

  await work('day');
  ok(await A.until(`!document.querySelector('#day').classList.contains('hidden') && !!${row}.querySelector('.bt-page[data-page="tab:jobs"]:not(.on)')`), 'on Calendar, the Jobs tab is there, not lit');
  await A.tap(`${row}.querySelector('.bt-add-page')`);
  ok(await A.until(`!!${row}.querySelector('.bt-page[data-page="tab:day"].on')`), 'he keeps Calendar too');
  await A.tap(`${row}.querySelector('.bt-page[data-page="tab:jobs"]')`);
  ok(await A.until(`!!document.querySelector('#tool:not(.hidden) [data-jb]') && !!${row}.querySelector('.bt-page[data-page="tab:jobs"].on')`), 'tapping the Jobs tab opens Jobs, lit');
  await A.tap(`${row}.querySelector('.bt-tab[data-board="${board.id}"]')`);
  ok(await A.until(`!document.querySelector('#projects').classList.contains('hidden') && ${row}.hidden`), 'his board’s tab opens the board (Boards has its own row)');
  ok(await A.until(`!!document.querySelector('#projects .bt-strip .bt-page[data-page="tab:jobs"]') && !!document.querySelector('#projects .bt-strip .bt-page[data-page="tab:day"]')`), 'and Boards’ row has his page tabs too');
  await A.tap(`document.querySelector('#projects .bt-strip .bt-page[data-page="tab:day"]')`);
  ok(await A.until(`!document.querySelector('#day').classList.contains('hidden') && document.querySelector('#projects').classList.contains('hidden')`), 'Calendar’s tab, from Boards, opens Calendar');

  // ✕ closes one; a reload keeps the rest.
  await A.ev(`${row}.querySelector('.bt-page[data-page="tab:jobs"] .bt-x').click(); true`);
  ok(await A.until(`!${row}.querySelector('.bt-page[data-page="tab:jobs"]')`), '✕ closes the Jobs tab');
  await sleep(600);
  await load();
  await work('day');
  ok(await A.until(`!!${row}.querySelector('.bt-page[data-page="tab:day"]') && !${row}.querySelector('.bt-page[data-page="tab:jobs"]') && !!${row}.querySelector('.bt-tab[data-board="${board.id}"]')`), 'after a reload: Calendar and the board are still tabs, Jobs isn’t');
  ok(A.errors.length === 0, 'no errors on the page' + (A.errors.length ? ': ' + A.errors.join(' | ').slice(0, 300) : ''));
} catch (e) {
  ok(false, 'threw ' + e.stack);
} finally {
  srv.kill(); chrome.kill();
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
