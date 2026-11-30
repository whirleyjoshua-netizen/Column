// The sidebar as a strip of icons (the owner, 2026-11-29: "condense our side bar to a strip with icons and giving the
// platform more space to work with"). At full size the sidebar starts as a slim strip: the Kloomie mark, each place's
// icon with its short name under it (and its full name on hover), Settings at the foot. The button at the top opens the
// full sidebar for anyone who wants it, and this device remembers. A phone and a docked column are as they were.
import * as FS from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/siderail';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5533, APP = `http://127.0.0.1:${PORT}/`, CDP = 9803;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
try { (await import('node:child_process')).execSync(`pkill -f remote-debugging-port=${CDP}`); await sleep(400); } catch {}
FS.rmSync(`${S}/dk/chrome-siderail`, { recursive: true, force: true });
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${S}/dk/chrome-siderail`, '--no-first-run', '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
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
  const a = await api()('POST', '/auth', { mode: 'create', workspace: 'Railline ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  let A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.clear(); localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(a.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && document.querySelectorAll('#tabs button[data-tab]').length > 2`, 15000);
  await sleep(500);
  ok(await A.ev(`document.body.classList.contains('side-folded')`), 'a new device starts with the strip');
  const sw = await A.ev(`Math.round(document.querySelector('#side').getBoundingClientRect().width)`);
  ok(sw >= 64 && sw <= 84, 'it’s slim: ' + sw + 'px');
  ok(await A.ev(`document.querySelector('#main').getBoundingClientRect().left <= 82`), 'the page starts right after it');
  ok(await A.ev(`(() => { const l = document.querySelector('#side .side-logo').getBoundingClientRect(); return l.width >= 24 && l.width <= 40 && getComputedStyle(document.querySelector('#side .side-brand')).display !== 'none'; })()`), 'the Kloomie mark at the top');
  const tabs = await A.ev(`JSON.stringify([...document.querySelectorAll('#tabs > button[data-tab]')].filter((b) => b.offsetParent).map((b) => { const i = b.querySelector('.tab-ic').getBoundingClientRect(), st = getComputedStyle(b, '::before'), txt = st.content.replace(/^"|"$/g, ''), c = document.createElement('canvas').getContext('2d'); c.font = st.font; const br = b.getBoundingClientRect(); return { k: b.dataset.tab, s: txt, title: b.title, text: b.textContent, ic: Math.round(i.width), under: st.order === '1' && st.display === 'block', fits: c.measureText(txt).width <= br.width - 4 }; }))`);
  const T = JSON.parse(tabs);
  ok(T.map((x) => x.s).join('|') === 'Home|Chat|Campaigns|Agents|Workspace|Apps', 'each place with its short name: ' + T.map((x) => x.s).join('|'));
  ok(T.every((x) => x.ic >= 20 && x.under && x.fits), 'a bigger icon, the name under it, fitting: ' + tabs);
  ok(T.find((x) => x.k === 'apps')?.title === 'Apps & Integrations' && T.find((x) => x.k === 'apps')?.text === 'Apps & Integrations', 'the full name on hover, and in its text');
  ok(await A.ev(`(() => { const b = document.querySelector('#settingsBtn'); return getComputedStyle(b, '::before').content === '"Settings"' && b.getBoundingClientRect().bottom > innerHeight - 90; })()`), 'Settings at the foot, named');
  ok(await A.ev(`(() => { const r = document.querySelector('#tabs [data-tab=home]').getBoundingClientRect(); return r.height >= 44; })()`), 'each is easy to hit (44px or more)');
  await A.ev(`document.querySelector('#tabs [data-tab=chat]').click(); true`);
  ok(await A.until(`document.querySelector('#tabs [data-tab=chat]').classList.contains('on')`), 'tapping one opens it and lights it');
  // Open the full sidebar.
  ok(await A.ev(`(() => { const b = document.querySelector('#sideFold'); return !!b && b.getBoundingClientRect().width > 0 && /Open the sidebar/.test(b.title); })()`), 'a button opens the full sidebar');
  await A.ev(`document.querySelector('#sideFold').click(); true`);
  ok(await A.until(`!document.body.classList.contains('side-folded') && document.querySelector('#side').getBoundingClientRect().width > 200`), 'it opens');
  ok(await A.ev(`(() => { const l = document.querySelector('#tabs [data-tab=apps] .tab-l'); return l.textContent === 'Apps & Integrations' && l.getBoundingClientRect().width > 0 && getComputedStyle(document.querySelector('#tabs [data-tab=apps]'), '::before').content === 'none'; })()`), 'with full names beside the icons');
  await A.ev(`location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden')`, 15000);
  await sleep(500);
  ok(await A.ev(`!document.body.classList.contains('side-folded')`), 'this device remembers it open');
  await A.ev(`document.querySelector('#sideFold').click(); true`);
  ok(await A.until(`document.body.classList.contains('side-folded')`), 'and the strip again');
  await A.shot('rail-desk');
  ok(A.errors.length === 0, 'no errors: ' + A.errors.slice(0, 3).join(' | '));
  // A phone: the drawer and tab bar, as before.
  A = await tab(APP);
  await signIn(A, a.token, 'phone');
  ok(await A.ev(`!document.body.classList.contains('side-folded') && document.querySelectorAll('#appDock > button').length === 5`), 'a phone keeps its tab bar (no strip)');
  ok(A.errors.length === 0, 'no errors: ' + A.errors.slice(0, 3).join(' | '));
} catch (e) { console.log('FAIL threw', e.stack || e); fails++; }
finally { srv.kill(); chrome.kill(); }
if (fails) console.log(srv.log.slice(-1500));
console.log(fails ? `side_rail_ui: ${fails} failed` : 'side_rail_ui: all passed');
process.exit(fails ? 1 : 0);
