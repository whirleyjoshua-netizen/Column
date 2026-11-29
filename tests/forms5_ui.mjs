// Forms in chat, step 5, in a real browser (docs/forms/PLAN.md): Rico opens a form in Settings → Forms and ticks
// "Anyone with the link can fill it in": the link shows, with Copy link. A customer opens it (no account): the page
// asks for their name and the form's words and dates, not its teammate field. They send it and see the thanks. Back in
// Kloomie, the card is in #general, saying who it's from.
import * as FS from 'node:fs';
import WebSocket from '../server/node_modules/ws/index.js';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/forms5_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5568, CDP = 9774, APP = `http://127.0.0.1:${PORT}/`;
const t = Date.now();
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: APP.slice(0, -1), DATA_DIR: DIR + '/data', MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1' }, stdio: 'ignore' });
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${DIR}/chrome`, '--no-first-run', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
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
  const a = await post('/auth', { mode: 'create', workspace: 'Pub ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const api = async (m, p, b, tok = a.token) => (await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined })).json();
  const wf = await api('POST', '/forms', { name: 'Warranty claim', cmd: 'warranty', icon: '🛠', action: { kind: 'save' }, fields: [{ label: 'What happened', type: 'long', required: true }, { label: 'Install date', type: 'date' }, { label: 'Who took it', type: 'member' }] });
  ok(!!wf.id, '(setup) a Warranty claim form');

  const A = await tab(APP);
  await A.until(`location.href.startsWith(${JSON.stringify(APP)}) && document.readyState === 'complete'`, 15000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(a.token)})); location.reload(); true`);
  await A.until(`!document.querySelector('#app')?.classList.contains('hidden') && !!document.querySelector('#settingsBtn')`, 20000); await sleep(600);
  await A.ev(`document.querySelector('#settingsBtn').click(); true`);
  await A.until(`!document.querySelector('#settings').classList.contains('hidden')`);
  await A.tap(`document.querySelector('#settings .setx-item[data-page=forms]')`);
  await A.tap(`[...document.querySelectorAll('#settings .fm-row button')].find((b) => b.textContent === 'Edit')`);
  ok(await A.until(`!!document.querySelector('#sheet .fm-pub .fm-pub-on') && !document.querySelector('#sheet .fm-pub-link')`), 'the form’s editor has Public link, off');
  await A.tap(`document.querySelector('#sheet .fm-pub-on')`);
  ok(await A.until(`/\\/f\\/[\\w-]{20,}$/.test(document.querySelector('#sheet .fm-pub-link code')?.textContent || '') && !!document.querySelector('#sheet .fm-pub-copy')`), 'ticked: the link shows, with Copy link');
  const url = await A.ev(`document.querySelector('#sheet .fm-pub-link code').textContent`);
  ok(url.startsWith(APP.slice(0, -1) + '/f/'), 'its address is the team’s Kloomie');

  // A customer, with no account.
  const B2 = await tab(url);
  await B2.until(`document.readyState === 'complete' && !!document.querySelector('form')`, 15000);
  ok(await B2.ev(`/Warranty claim/.test(document.querySelector('h1').textContent) && !!document.querySelector('#name') && document.querySelectorAll('textarea, input[type=date]').length === 2 && !/Who took it/.test(document.body.textContent)`), 'the page: their name, What happened, Install date, and not the teammate field');
  await sleep(2700); // a person takes a moment to type
  await B2.ev(`(() => { document.querySelector('#name').value = 'Ana Burns'; document.querySelector('#email').value = 'ana@x.test'; document.querySelector('textarea').value = 'Leaks at the seam'; document.querySelector('input[type=date]').value = '2026-03-02'; document.querySelector('form').submit(); return true; })()`);
  ok(await B2.until(`/Thank you/.test(document.body.textContent)`, 10000), 'sent: Thank you');

  await A.ev(`document.querySelector('#sheet [aria-label=Close]')?.click(); true`);
  await A.ev(`document.querySelector('#settings .setx-back, #settings [aria-label="Close"]')?.click(); true`);
  await A.tap(`document.querySelector('#tabs [data-tab=chat]')`);
  const card = `[...document.querySelectorAll('.msg .fm-card')].find((c) => /Warranty claim/.test(c.textContent) && c.offsetParent)`;
  ok(await A.until(`/From Ana Burns · ana@x.test \\(public link\\)/.test(${card}?.querySelector('.fm-from')?.textContent || '') && /Leaks at the seam/.test(${card}.textContent)`, 10000), 'in #general: the card, from Ana Burns, with her answers');
  ok(A.errors.length === 0, 'no errors on the page' + (A.errors.length ? ': ' + A.errors.join(' | ').slice(0, 300) : ''));
} catch (e) {
  ok(false, 'threw ' + e.stack);
} finally {
  srv.kill(); chrome.kill();
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
