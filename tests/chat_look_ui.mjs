// The Chat page's look (the owner, 2026-11-29: "lets add some style to the chat page look and tabs and text.. its pretty
// plain right now. if we can just use the theme of the rest and give it some vibes"). The sidebar's channels, the
// header, the pins, the messages and the box to write in wear the app's glossy theme: the open channel is a glossy key,
// your own messages are glossy bubbles and others' are raised cards with their initial in an orb, and Send shines.
import * as FS from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/chat_look_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5578, APP = `http://127.0.0.1:${PORT}/`, CDP = 9978;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
try { (await import('node:child_process')).execSync(`pkill -f remote-debugging-port=${CDP}`); await sleep(400); } catch {}
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${DIR}/chrome`, '--no-first-run', '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, SKIP_SETUP: '1', PORT: String(PORT), DATA_DIR: DIR + '/data', MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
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
  const ev = async (expr) => { const r = await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.result?.exceptionDetails) throw new Error(expr.slice(0, 60) + ': ' + r.result.exceptionDetails.exception?.description); return r.result?.result?.value; };
  const until = async (expr, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(expr).catch(() => false)) return true; await sleep(100); } return false; };
  const mouse = async (type, x, y) => cmd('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' || type === 'mouseMoved' ? 1 : 0, clickCount: 1 });
  const pick = (sel, value) => ev(`(() => { const s = ${sel}; s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value === ${JSON.stringify(value)}; })()`);
  const tap = async (expr) => { const [x, y] = await ev(`(() => { const e = ${expr}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`); for (const ty of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cmd('Input.dispatchMouseEvent', { type: ty, x, y, button: 'left', buttons: ty === 'mousePressed' ? 1 : 0, clickCount: 1 }); await sleep(80); };
  return { ev, until, tap, mouse, cmd, pick, errors, close: () => ws.close() };
}




let A;
const SHOT = process.env.SHOT_DIR;
const shot = async (n) => { if (!SHOT) return; const r = await A.cmd('Page.captureScreenshot', { format: 'png' }); FS.writeFileSync(`${SHOT}/${n}.png`, Buffer.from(r.result.data, 'base64')); };
try {
  for (let i = 0; i < 200; i++) { try { if ((await fetch(APP + 'api/health')).ok) break; } catch {} await sleep(150); }
  const t = Date.now();
  const post = async (b) => (await fetch(APP + 'api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json();
  const auth = await post({ mode: 'create', workspace: 'Chat ' + t, name: 'Ada Lane', email: `ada${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const call = (tok) => async (m, p, body) => (await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: body ? JSON.stringify(body) : undefined })).json();
  const ada = call(auth.token);
  const st = await ada('GET', '/state');
  const sam = call((await post({ mode: 'join', workspace: 'Chat ' + t, code: st.workspace.inviteCode, name: 'Sam Reed', email: `sam${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' })).token);
  const general = (st.workspace.channels || []).find((c) => c.name === 'general')?.id || 'general';
  for (const [who, text] of [[sam, 'Morning! Truck 2 is loaded for the Henderson job.'], [ada, 'Great, thanks Sam. Can you send a photo of the panel when you get there?'], [sam, 'Will do. Customer asked about adding a sub-panel, I’ll quote it on site.'], [ada, 'Perfect 👍 use the price list for the breaker.'], [sam, 'On my way now.']]) await who('POST', '/items', { type: 'message', text });
  A = await tab(APP);
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(auth.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('#tabs [data-tab=chat]')`, 15000);
  await A.ev(`document.querySelector('#tabs [data-tab=chat]').click(); true`);
  ok(await A.until(`document.querySelectorAll('#chat .msg').length >= 5`, 10000), 'the chat page shows the conversation');
  await sleep(600);
  await shot('chat_look');
  const st2 = (sel, prop) => `getComputedStyle(document.querySelector(${JSON.stringify(sel)}))[${JSON.stringify(prop)}]`;
  ok(await A.ev(`${st2('#chat .ch-row.on', 'backgroundImage')}.includes('gradient')`), 'the open channel is a glossy key, like the sidebar’s');
  ok(await A.ev(`${st2('#chat .msg.mine .bubble', 'backgroundImage')}.includes('gradient')`), 'your own messages are glossy bubbles');
  ok(await A.ev(`${st2('#chat .msg:not(.mine) .bubble', 'boxShadow')} !== 'none'`), 'others’ messages are raised cards');
  ok(await A.ev(`!!document.querySelector('#chat .msg:not(.mine) .msg-av') && document.querySelector('#chat .msg:not(.mine) .msg-av').textContent === 'S'`), 'with their initial in an orb');
  ok(await A.ev(`${st2('#chat .composer', 'boxShadow')} !== 'none'`), 'the box to write in is raised');
  // A phone: the same look, the conversation filling the screen.
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(700);
  ok(await A.until(`document.querySelectorAll('#chat .msg').length >= 5 && !!document.querySelector('#chat .msg:not(.mine) .msg-av')`, 8000), 'on a phone too');
  await shot('chat_look_phone');
  await A.cmd('Emulation.clearDeviceMetricsOverride');
  ok(A.errors.length === 0, 'no script errors' + (A.errors.length ? ': ' + A.errors.join(' | ').slice(0, 300) : ''));
} catch (e) {
  ok(false, 'threw: ' + e.stack);
} finally {
  A?.close();
  try { chrome.kill('SIGKILL'); } catch {}
  srv.kill();
  if (fails) console.log(srv.log.slice(-1200));
  console.log(fails ? `${fails} failed` : 'all passed');
  process.exit(fails ? 1 : 0);
}
