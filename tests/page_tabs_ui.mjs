// Pages kept as Boards tabs, only on the Boards page (the owner, 2026-11-29: "I want any page to be able to open and
// saved as a boards tab", then "revert page tabs. i dont like it. have that be only in the boards page"). On Boards, +
// offers a new board or a page as a tab: Rico adds Jobs and Calendar, and they sit in Boards' row beside his board.
// Tapping Jobs opens Jobs; no tab row shows there or on any other page. ✕ closes one, and a reload keeps what's left.
// The server keeps only boards in his team and the app's own page keys.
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
  const strip = `document.querySelector('#projects .bt-strip')`;
  const addPage = async (name) => {
    await A.tap(`${strip}.querySelector('.bt-add')`);
    await A.until(`[...document.querySelectorAll('#menu button')].some((b) => b.textContent.trim().endsWith(${JSON.stringify(name)}))`);
    await A.ev(`[...document.querySelectorAll('#menu button')].find((b) => b.textContent.trim().endsWith(${JSON.stringify(name)})).click(); true`);
  };
  await work('projects');
  ok(await A.until(`!document.querySelector('#projects').classList.contains('hidden') && !!${strip}?.querySelector('.bt-tab[data-board="${board.id}"]')`), 'Boards, with his board’s tab');
  await A.tap(`${strip}.querySelector('.bt-add')`);
  ok(await A.until(`(() => { const t = [...document.querySelectorAll('#menu button')].map((b) => b.textContent); return t.some((x) => /New board/.test(x)) && t.some((x) => /Calendar$/.test(x.trim())) && t.some((x) => /Jobs$/.test(x.trim())); })()`), '+ offers a new board, or a page as a tab (Calendar, Jobs…)');
  await A.ev(`document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); true`); await sleep(200);
  await addPage('Jobs');
  ok(await A.until(`!!${strip}.querySelector('.bt-page[data-page="tab:jobs"]')`), 'Jobs is a tab on Boards now');
  await addPage('Calendar');
  ok(await A.until(`!!${strip}.querySelector('.bt-page[data-page="tab:day"]')`), 'and Calendar');
  await sleep(500);
  await A.tap(`${strip}.querySelector('.bt-page[data-page="tab:jobs"]')`);
  ok(await A.until(`!!document.querySelector('#tool:not(.hidden) [data-jb]') && document.querySelector('#projects').classList.contains('hidden')`), 'tapping the Jobs tab opens Jobs');
  ok(await A.ev(`!document.querySelector('#pageTabs') && ![...document.querySelectorAll('.bt-strip')].some((x) => x.offsetParent)`), 'no tab row on Jobs (only on Boards)');
  await work('day');
  ok(await A.until(`!document.querySelector('#day').classList.contains('hidden')`) && await A.ev(`![...document.querySelectorAll('.bt-strip')].some((x) => x.offsetParent)`), 'nor on Calendar');
  await work('projects');
  await A.until(`!!${strip}?.querySelector('.bt-page[data-page="tab:jobs"]')`);
  await A.ev(`${strip}.querySelector('.bt-page[data-page="tab:jobs"] .bt-x').click(); true`);
  ok(await A.until(`!${strip}.querySelector('.bt-page[data-page="tab:jobs"]')`), '✕ closes the Jobs tab');
  await sleep(600);
  await load();
  await work('projects');
  ok(await A.until(`!!${strip}?.querySelector('.bt-page[data-page="tab:day"]') && !${strip}.querySelector('.bt-page[data-page="tab:jobs"]') && !!${strip}.querySelector('.bt-tab[data-board="${board.id}"]')`), 'after a reload: Calendar and the board are still tabs, Jobs isn’t');
  ok(A.errors.length === 0, 'no errors on the page' + (A.errors.length ? ': ' + A.errors.join(' | ').slice(0, 300) : ''));
} catch (e) {
  ok(false, 'threw ' + e.stack);
} finally {
  srv.kill(); chrome.kill();
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
