// The Boards page (the owner, 2026-11-29): boards open like a browser's tabs and stay until closed or deleted; Boards
// always opens on a board (the one in front last time); + asks Job board, Task board or Project board, then shows only
// that kind's templates; a team starts with an empty Job board and Task board open; columns with depth and gloss, and
// each job a raised, glossy tile with a bubble icon, its date and its people.
import * as FS from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/boardtabs';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5534, APP = `http://127.0.0.1:${PORT}/`, CDP = 9804;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
try { (await import('node:child_process')).execSync(`pkill -f remote-debugging-port=${CDP}`); await sleep(400); } catch {}
FS.rmSync(`${S}/dk/chrome-boardtabs`, { recursive: true, force: true });
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${S}/dk/chrome-boardtabs`, '--no-first-run', '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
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
  const a = await api()('POST', '/auth', { mode: 'create', workspace: 'Boardline ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = api(a.token);
  const st = await rico('GET', '/state');
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  let A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(a.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 15000);
  const openBoards = async () => {
    await A.ev(`(document.querySelector('#side [data-tab=work]') || document.querySelector('[data-tab=work]')).click(); true`);
    await A.until(`!!document.querySelector('#workTabs [data-tab=projects]')`);
    await A.ev(`document.querySelector('#workTabs [data-tab=projects]').click(); true`);
  };
  const tabs = `[...document.querySelectorAll('#projects .bt-strip .bt-tab')].map((b) => b.querySelector('.bt-name').textContent + (b.classList.contains('on') ? '*' : '')).join('|')`;
  await openBoards();
  ok(await A.until(`(${tabs}) === 'Jobs*|Tasks'`, 10000), 'a new team: Boards opens on an empty Job board, with a Task board beside it, as tabs: ' + await A.ev(tabs).catch(() => ''));
  ok(await A.until(`!!document.querySelector('#projects .pj-board .pj-col')`), 'on the board itself, not a list of boards');
  ok(await A.ev(`[...document.querySelectorAll('#projects .pj-col .pj-col-h b')].map((b) => b.textContent).join('|') === 'New|Scheduled|In progress|Done'`), 'the Job board’s columns');
  // The look: columns with depth, jobs as raised glossy tiles with a bubble.
  await rico('POST', `/projects/${(await rico('GET', '/projects')).find((p) => p.name === 'Jobs').id}/records`, { typeId: (await rico('GET', '/projects')).find((p) => p.name === 'Jobs').types[0].id, values: { name: 'BT-JOB Bryan’s home' } });
  await A.ev(`location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden')`, 15000);
  await openBoards();
  ok(await A.until(`[...document.querySelectorAll('#projects .pj-card-r')].some((c) => /BT-JOB/.test(c.textContent))`, 10000), 'a job on the board (after a reload, back on the same board)');
  await sleep(400); await A.shot('boards-job');
  const look = await A.ev(`(() => { const c = document.querySelector('#projects .pj-card-r'), col = document.querySelector('#projects .pj-col'), o = c.querySelector('.pj-orb'), cs = getComputedStyle(c), ks = getComputedStyle(col), os = o && getComputedStyle(o); return { r: parseFloat(cs.borderTopLeftRadius), sh: cs.boxShadow, colSh: ks.boxShadow, orb: !!o && o.getBoundingClientRect().width >= 36 && os.borderRadius.includes('50%') || (!!o && parseFloat(os.borderTopLeftRadius) >= 18), orbBg: os && os.backgroundImage }; })()`);
  ok(look.r >= 14 && look.sh !== 'none' && look.colSh !== 'none' && look.orb && /gradient/.test(look.orbBg || ''), 'a rounded, raised tile with a glossy bubble icon; the column has depth: ' + JSON.stringify(look));
  // Tabs.
  await A.ev(`[...document.querySelectorAll('#projects .bt-tab')].find((b) => /Tasks/.test(b.textContent)).click(); true`);
  ok(await A.until(`(${tabs}) === 'Jobs|Tasks*' && [...document.querySelectorAll('#projects .pj-col .pj-col-h b')].map((b) => b.textContent).join('|') === 'To do|Doing|Done'`), 'the Task board: To do, Doing, Done');
  // + : what kind of board.
  await A.ev(`document.querySelector('#projects .bt-add').click(); true`);
  await A.until(`[...document.querySelectorAll('#menu button')].some((b) => /New board/.test(b.textContent))`);
  await A.ev(`[...document.querySelectorAll('#menu button')].find((b) => /New board/.test(b.textContent)).click(); true`); // + is a menu now: a new board, or a page as a tab
  ok(await A.until(`[...document.querySelectorAll('#sheet [data-kind]')].map((b) => b.dataset.kind).join() === 'job,task,project'`), '+ asks: a job board, a task board or a project board');
  ok(await A.ev(`/Job board/.test(document.querySelector('#sheet').textContent) && /Task board/.test(document.querySelector('#sheet').textContent) && /Project board/.test(document.querySelector('#sheet').textContent)`), 'by name');
  await A.ev(`document.querySelector('#sheet [data-kind=project]').click(); true`);
  const rows = `[...document.querySelectorAll('#projects .pjn-row')].map((r) => r.dataset.k)`;
  ok(await A.until(`(${rows}).includes('crm') && !(${rows}).includes('board') && !(${rows}).includes('trades') && !(${rows}).includes('tasks')`, 8000), 'a project board shows only project templates: ' + await A.ev(`(${rows}).join()`));
  await A.ev(`[...document.querySelectorAll('#projects .pjn-row')].find((r) => r.dataset.k === 'crm').click(); true`);
  await A.until(`!!document.querySelector('#projects .pjn-name')`);
  await A.ev(`(() => { const i = document.querySelector('#projects .pjn-name'); i.value = 'BT Sales'; i.dispatchEvent(new Event('input')); document.querySelector('#projects .pjn-create').click(); return true; })()`);
  ok(await A.until(`(${tabs}) === 'Jobs|Tasks|BT Sales*'`, 8000), 'the new board opens as a new tab, in front: ' + await A.ev(tabs).catch(() => ''));
  ok((await rico('GET', '/projects')).find((p) => p.name === 'BT Sales')?.kind === 'project', 'made as a project board');
  await A.ev(`document.querySelector('#projects .bt-add').click(); true`);
  await A.until(`[...document.querySelectorAll('#menu button')].some((b) => /New board/.test(b.textContent))`);
  await A.ev(`[...document.querySelectorAll('#menu button')].find((b) => /New board/.test(b.textContent)).click(); true`); // + is a menu now: a new board, or a page as a tab
  await A.until(`!!document.querySelector('#sheet [data-kind=job]')`);
  await A.ev(`document.querySelector('#sheet [data-kind=job]').click(); true`);
  ok(await A.until(`(${rows}).includes('board') && (${rows}).includes('trades') && !(${rows}).includes('crm') && !(${rows}).includes('tasks')`, 8000), 'a job board shows only job templates: ' + await A.ev(`(${rows}).join()`));
  await A.ev(`document.querySelector('#projects .pjn-head .icon-btn, #projects [aria-label="Back to Boards"]')?.click(); true`);
  ok(await A.until(`(${tabs}) === 'Jobs|Tasks|BT Sales*' && !!document.querySelector('#projects .pj-board, #projects .pj-body')`, 8000), 'backing out returns to the board you were on');
  // Close a tab; it stays closed; reload keeps the tabs and the one in front.
  await A.ev(`[...document.querySelectorAll('#projects .bt-tab')].find((b) => /Tasks/.test(b.textContent)).querySelector('.bt-x').click(); true`);
  ok(await A.until(`(${tabs}) === 'Jobs|BT Sales*'`), '✕ closes a tab (the board is still there)');
  await A.ev(`location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden')`, 15000);
  await openBoards();
  ok(await A.until(`(${tabs}) === 'Jobs|BT Sales*'`, 10000), 'after a reload: the same tabs, the same one in front');
  ok((await rico('GET', '/state')).me.boardTabs.tabs.length === 2, 'kept on Rico’s account');
  // All boards: open a closed one again.
  await A.ev(`document.querySelector('#projects .bt-all').click(); true`);
  ok(await A.until(`[...document.querySelectorAll('#projects .pj-grid .pj-card')].some((c) => /Tasks/.test(c.textContent))`), 'All boards lists every board, closed ones too');
  await A.ev(`[...document.querySelectorAll('#projects .pj-grid .pj-card')].find((c) => /Tasks/.test(c.textContent)).click(); true`);
  ok(await A.until(`(${tabs}) === 'Jobs|BT Sales|Tasks*'`), 'opening one puts it back as a tab');
  // Deleted: gone from the tabs.
  await rico('DELETE', '/projects/' + (await rico('GET', '/projects')).find((p) => p.name === 'BT Sales').id);
  ok(await A.until(`(${tabs}) === 'Jobs|Tasks*'`, 8000), 'a board deleted (anywhere) leaves the tabs');
  await A.shot('boards-desk');
  ok(A.errors.length === 0, 'no errors: ' + A.errors.slice(0, 3).join(' | '));
  // A phone: the tabs scroll sideways.
  A = await tab(APP);
  await signIn(A, a.token, 'phone');
  await tapGo(A, 'go:more');
  await A.until(`!!document.querySelector('#menuPage [data-go="tab:projects"]')`);
  await A.ev(`document.querySelector('#menuPage [data-go="tab:projects"]').click(); true`);
  ok(await A.until(`(${tabs}) === 'Jobs|Tasks*'`, 10000), 'on a phone: the same tabs');
  ok(await A.ev(`document.querySelector('#projects').scrollWidth <= document.querySelector('#projects').clientWidth + 1 && getComputedStyle(document.querySelector('#projects .bt-strip')).overflowX === 'auto'`), 'the strip scrolls; the page doesn’t run off the side');
  await sleep(400); await A.shot('boards-phone');
  ok(A.errors.length === 0, 'no errors: ' + A.errors.slice(0, 3).join(' | '));
} catch (e) { console.log('FAIL threw', e.stack || e); fails++; }
finally { srv.kill(); chrome.kill(); }
if (fails) console.log(srv.log.slice(-1500));
console.log(fails ? `boards_tabs_ui: ${fails} failed` : 'boards_tabs_ui: all passed');
process.exit(fails ? 1 : 0);
