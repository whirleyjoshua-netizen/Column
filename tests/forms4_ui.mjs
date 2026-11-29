// Forms in chat, step 4, in a real browser (docs/forms/PLAN.md): the owner starts a form from "Fuel": it logs company
// money, with Fuel as its category. Mo sends /fuel 45 in chat: the card says it's waiting for an OK. Rico approves it,
// and Mo's card changes by itself to say it was logged, OK'd by Rico.
import * as FS from 'node:fs';
import WebSocket from '../server/node_modules/ws/index.js';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/forms4_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5566, CDP = 9773, APP = `http://127.0.0.1:${PORT}/`;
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
  const a = await post('/auth', { mode: 'create', workspace: 'Fuel ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const api = async (m, p, b, tok = a.token) => (await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined })).json();
  let st = await api('GET', '/state');
  const mo = await post('/auth', { mode: 'join', workspace: 'Fuel ' + t, code: st.workspace.inviteCode, name: 'Mo Lane', email: `mo${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  await api('PATCH', '/workspace', { tools: { ...st.workspace.tools, bills: true } });

  const A = await tab(APP);
  await A.until(`location.href.startsWith(${JSON.stringify(APP)}) && document.readyState === 'complete'`, 15000);
  const signIn = async (tok) => { await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(tok)})); location.reload(); true`); await A.until(`!document.querySelector('#app')?.classList.contains('hidden') && !!document.querySelector('#settingsBtn')`, 20000); await sleep(600); };
  const sheetOpen = (title) => `(document.querySelector('#sheet:not(.hidden) h2')?.textContent || '').includes(${JSON.stringify(title)})`;

  await signIn(a.token);
  await A.ev(`document.querySelector('#settingsBtn').click(); true`);
  await A.until(`!document.querySelector('#settings').classList.contains('hidden')`);
  await A.tap(`document.querySelector('#settings .setx-item[data-page=forms]')`);
  await A.tap(`document.querySelector('#settings .fm-new')`);
  await A.tap(`[...document.querySelectorAll('#menu button')].find((b) => /Fuel/.test(b.textContent))`);
  ok(await A.until(sheetOpen('New form') + ` && document.querySelector('.fm-does-sel').value === 'money' && document.querySelector('.fm-mcat').value === 'Fuel' && !document.querySelector('.fm-mlab').classList.contains('hidden') && document.querySelector('.fm-slab').classList.contains('hidden')`), 'the Fuel start: logs company money, category Fuel');
  ok(await A.ev(`/waits for an OK/.test(document.querySelector('.fm-does-hint').textContent)`), 'it says crew’s wait for an OK');
  await A.tap(`[...document.querySelectorAll('#sheet .btns .btn')].find((b) => b.textContent === 'Make the form')`);
  ok(await A.until(`document.querySelector('#sheet').classList.contains('hidden') && /\\/fuel/.test(document.querySelector('#settings .fm-sec')?.textContent || '')`), 'made /fuel');
  const fm = (await api('GET', '/forms')).forms.find((f) => f.cmd === 'fuel');
  ok(fm?.action.kind === 'money' && fm.action.category === 'Fuel', 'saved: money, Fuel');

  await signIn(mo.token);
  await A.tap(`document.querySelector('#tabs [data-tab=chat]')`);
  const box = `[...document.querySelectorAll('.composer textarea')].find((x) => x.offsetParent)`;
  await A.until(`!!${box}`);
  await A.ev(`(() => { const ta = ${box}; ta.focus(); ta.value = ''; return true; })()`);
  await A.type('/fuel 45');
  await A.ev(`document.querySelector('.slash-pop')?.remove(); true`);
  await A.key('Enter');
  ok(await A.until(sheetOpen('Fuel') + ` && document.querySelector('.fm-field[data-type=number] input').value === '45'`), '/fuel 45 opens with 45 filled in');
  await A.fill(`document.querySelector('.fm-field[data-type=text] input')`, 'Shell on 5th');
  await A.tap(`[...document.querySelectorAll('#sheet .btns .btn')].find((b) => b.textContent === 'Send')`);
  const card = `[...document.querySelectorAll('.msg .fm-card')].find((c) => /Fuel/.test(c.textContent) && c.offsetParent)`;
  ok(await A.until(`document.querySelector('#sheet').classList.contains('hidden') && /Waiting for an OK to log \\$45\\.00 Fuel/.test(${card}?.querySelector('.fm-res.wait')?.textContent || '')`), 'sent: the card says it’s waiting for an OK');
  const ask = (await api('GET', '/approvals')).approvals.find((x) => x.status === 'pending' && x.action === 'spend');
  await api('POST', `/approvals/${ask.id}/approve`, { note: '' });
  ok(await A.until(`/\\$45\\.00 Fuel logged\\. OK’d by Rico Vega\\./.test(${card}?.querySelector('.fm-res')?.textContent || '') && !${card}.querySelector('.fm-res.wait')`), 'Rico OKs it: Mo’s card changes by itself to say it was logged');
  ok((await api('GET', '/state')).money.some((x) => x.amount === 4500 && x.scope === 'business' && x.category === 'Fuel'), 'and it’s the company’s $45 of Fuel');
  ok(A.errors.length === 0, 'no errors on the page' + (A.errors.length ? ': ' + A.errors.join(' | ').slice(0, 300) : ''));
} catch (e) {
  ok(false, 'threw ' + e.stack);
} finally {
  srv.kill(); chrome.kill();
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
