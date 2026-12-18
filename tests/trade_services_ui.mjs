// Trade services in the app (the owner, 2026-12-09): an owner's trade board fills Jobs → Services with that trade's services
// ("Add a price" on each) and Tools → Checklist with their checklists; a trade on the team's boards without its services
// gets a "Load … services" button; the menu beside it loads any other trade's.
import * as FS from 'node:fs';
import WebSocket from '../server/node_modules/ws/index.js';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/trade_services_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5613, CDP = 9812, APP = `http://127.0.0.1:${PORT}/`;
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: APP.slice(0, -1), DATA_DIR: DIR + '/data', MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1' }, stdio: 'ignore' }); // one job a request: the app has to repeat
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${DIR}/chrome`, '--no-first-run', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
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
const TOOL = (sel) => `document.querySelector('#tool ${sel}')`;
try {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(APP + 'api/health')).ok) break; } catch {} await sleep(150); }
  const t = Date.now();
  const api = (tok) => async (m, p, body) => { const r = await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); return r.json(); };
  const a = await api()('POST', '/auth', { mode: 'create', workspace: 'TS ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = api(a.token);
  let st = await rico('GET', '/state');
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  await rico('POST', '/projects', { template: 'trades', trades: ['hvac'] });
  // A board a member made: its trade's services aren't loaded (members don't make services).
  const b = await api()('POST', '/auth', { mode: 'join', workspace: 'TS ' + t, code: st.workspace.inviteCode, name: 'Luis Ortega', email: `luis${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd2' });
  await api(b.token)('POST', '/projects', { template: 'trades', trades: ['roofing'] });

  const A = await tab(APP);
  await A.until(`location.href.startsWith(${JSON.stringify(APP)}) && document.readyState === 'complete'`, 15000);
  await A.ev(`localStorage.setItem('column.token', ${JSON.stringify(JSON.stringify(a.token))}); location.reload(); true`);
  await A.until(`!!document.querySelector('#workTabs [data-tab=jobs]')`, 15000);
  await A.ev(`document.querySelector('#workTabs [data-tab=jobs]').click(); true`);
  await A.tap(TOOL('[data-jb=services]'));
  const cards = `[...document.querySelectorAll('#tool .svc-card b')].map((x) => x.textContent)`;
  ok(await A.until(`${cards}.length === 4`), 'Services already has the HVAC board’s 4 services: ' + await A.ev(`${cards}.join(', ')`));
  ok(await A.ev(`[...document.querySelectorAll('#tool .svc-card small')].every((x) => /Add a price/.test(x.textContent))`), 'each says Add a price');
  ok(await A.until(`!!document.querySelector('#tool .svc-load-btn[data-trade=roofing]')`), 'the roofing board (made by a member) gets a Load button: ' + await A.ev(`document.querySelector('#tool .svc-load')?.textContent || ''`));
  ok(!(await A.ev(`!!document.querySelector('#tool .svc-load-btn[data-trade=hvac]')`)), 'HVAC, loaded already, doesn’t');
  await A.tap(TOOL('.svc-load-btn[data-trade=roofing]'));
  ok(await A.until(`${cards}.length === 9`), 'tapping it adds roofing’s 5 services');
  ok(await A.until(`!document.querySelector('#tool .svc-load-btn')`), 'and the button goes');
  await A.pick(`document.querySelector('#tool .svc-trade-pick')`, 'lawn');
  ok(await A.until(`${cards}.length === 15`), 'the menu beside it loads any other trade’s: lawn care’s 6 are added');

  // The Checklist tool has their checklists.
  const cl = await rico('GET', '/checklists');
  ok(cl.checklists.some((x) => x.name === 'HVAC maintenance') && cl.checklists.some((x) => x.name === 'Gutters'), 'their checklists are saved in the Checklist tool: ' + cl.checklists.length);
  ok(A.errors.length === 0, 'no errors on the page: ' + A.errors.join(' | '));
} catch (e) {
  ok(false, 'threw: ' + e.stack);
} finally {
  srv.kill(); chrome.kill();
}
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
