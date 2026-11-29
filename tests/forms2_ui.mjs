// Forms in chat, step 2, in a real browser (docs/forms/PLAN.md): Mo types /photos in #general, adds a photo and signs
// with the mouse, and sends. The card shows the photo and the signature (the images load), and the photo isn't posted
// in the chat by itself. Then /used: he searches the stock, says 5, picks where from, and the card says they were used;
// Inventory really has 5 fewer.
import * as FS from 'node:fs';
import WebSocket from '../server/node_modules/ws/index.js';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/forms2_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5563, CDP = 9771, APP = `http://127.0.0.1:${PORT}/`;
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
  const a = await post('/auth', { mode: 'create', workspace: 'Gear2 ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const api = async (m, p, b, tok = a.token) => (await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined })).json();
  let st = await api('GET', '/state');
  const mo = await post('/auth', { mode: 'join', workspace: 'Gear2 ' + t, code: st.workspace.inviteCode, name: 'Mo Lane', email: `mo${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  await api('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true, inventory: true } });
  const towels = await api('POST', '/inventory/items', { name: 'Shop towels', onHand: 40 });
  const ph = await api('POST', '/forms', { name: 'Job photos', cmd: 'photos', icon: '📷', action: { kind: 'save' }, fields: [{ label: 'Photos', type: 'photo', required: true }, { label: 'Signature', type: 'signature', required: true }] });
  const used = await api('POST', '/forms', { name: 'Materials used', cmd: 'used', icon: '🧻', action: { kind: 'use' }, fields: [{ label: 'Item', type: 'stock', required: true }, { label: 'Taken from', type: 'place', required: true }] });
  ok(ph.id && used.id, '(setup) Rico made /photos and /used');
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAGElEQVR42mNk+M9AEmAcVTCqYFTBUAUAJ1wQEd1b0vYAAAAASUVORK5CYII=', 'base64');
  FS.writeFileSync(DIR + '/deck-front.png', PNG);

  const A = await tab(APP);
  await A.until(`location.href.startsWith(${JSON.stringify(APP)}) && document.readyState === 'complete'`, 15000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(mo.token)})); location.reload(); true`);
  await A.until(`!document.querySelector('#app')?.classList.contains('hidden') && !!document.querySelector('#settingsBtn')`, 20000); await sleep(600);
  const sheetOpen = (title) => `(document.querySelector('#sheet:not(.hidden) h2')?.textContent || '').includes(${JSON.stringify(title)})`;
  await A.tap(`document.querySelector('#tabs [data-tab=chat]')`);
  const box = `[...document.querySelectorAll('.composer textarea')].find((x) => x.offsetParent)`;
  await A.until(`!!${box}`);
  const slash = async (words) => { await A.ev(`(() => { const ta = ${box}; ta.focus(); ta.value = ''; return true; })()`); await A.type(words); await A.ev(`document.querySelector('.slash-pop')?.remove(); true`); await A.key('Enter'); };

  // Photos and a signature.
  await slash('/photos');
  ok(await A.until(sheetOpen('Job photos') + ` && !!document.querySelector('.fm-field[data-type=photo] input[type=file]') && !!document.querySelector('.fm-field[data-type=signature] canvas')`), '/photos opens with Add photos and a pad to sign on');
  const doc = await A.cmd('DOM.getDocument', {});
  const node = await A.cmd('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '.fm-field[data-type=photo] input[type=file]' });
  await A.cmd('DOM.setFileInputFiles', { nodeId: node.result.nodeId, files: [DIR + '/deck-front.png'] });
  ok(await A.until(`document.querySelectorAll('.fm-photos .fm-th img').length === 1`), 'the photo is added, shown small');
  const [x0, y0, w] = await A.ev(`(() => { const c = document.querySelector('.fm-field[data-type=signature] canvas'); c.scrollIntoView({ block: 'center' }); const r = c.getBoundingClientRect(); return [r.left + 20, r.top + r.height / 2, r.width - 40]; })()`);
  await A.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0, y: y0 });
  await A.cmd('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0, button: 'left', buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 12; i++) await A.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + (w * i) / 12, y: y0 + (i % 2 ? -12 : 12), button: 'left', buttons: 1 });
  await A.cmd('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x0 + w, y: y0, button: 'left', buttons: 0, clickCount: 1 });
  await A.tap(`[...document.querySelectorAll('#sheet .btns .btn')].find((b) => b.textContent === 'Send')`);
  const card = `[...document.querySelectorAll('.msg .fm-card')].find((c) => /Job photos/.test(c.textContent) && c.offsetParent)`;
  ok(await A.until(`document.querySelector('#sheet').classList.contains('hidden') && !!${card}`), 'sent: a Job photos card in the chat');
  ok(await A.until(`(() => { const imgs = [...${card}.querySelectorAll('.fm-pic img')]; return imgs.length === 2 && imgs.every((i) => i.complete && i.naturalWidth > 0); })()`), 'the card shows the photo and the signature, and both load');
  ok(await A.ev(`/Signed by Mo Lane/.test(${card}.textContent)`), 'it says Signed by Mo Lane');
  ok(await A.ev(`![...document.querySelectorAll('#panes .msg, #panes .card')].some((e) => !e.querySelector('.fm-card') && /deck-front\.png|Signature\.png/.test(e.textContent))`), 'the photo and signature aren’t posted in the chat by themselves');
  const sent = (await api('GET', `/forms/${ph.id}/responses`)).responses[0];
  ok(sent?.answers.find((x) => x.type === 'photo')?.value.length === 1, 'the answer has the one photo');

  // Stock used.
  await slash('/used');
  ok(await A.until(sheetOpen('Materials used')), '/used opens');
  await A.fill(`document.querySelector('.fm-field[data-type=stock] input[type=search]')`, 'towel');
  ok(await A.until(`document.querySelector('.fm-field[data-type=stock] select').value === ${JSON.stringify(towels.id)} && /40 at/.test(document.querySelector('.fm-field[data-type=stock] select').selectedOptions[0].textContent)`), 'searching “towel” picks Shop towels, saying 40 are at Main');
  await A.fill(`document.querySelector('.fm-qty')`, '5');
  ok(await A.until(`document.querySelector('.fm-field[data-type=place] select').options.length > 1`), 'the places load');
  await A.ev(`(() => { const s = document.querySelector('.fm-field[data-type=place] select'); s.value = s.options[1].value; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await A.tap(`[...document.querySelectorAll('#sheet .btns .btn')].find((b) => b.textContent === 'Send')`);
  const ucard = `[...document.querySelectorAll('.msg .fm-card')].find((c) => /Materials used/.test(c.textContent) && c.offsetParent)`;
  ok(await A.until(`document.querySelector('#sheet').classList.contains('hidden') && /5 Shop towels used from/.test(${ucard}?.textContent || '')`), 'sent: the card says 5 Shop towels were used');
  const item = await api('GET', '/inventory/items/' + towels.id);
  ok((item.item || item).onHand === 35, 'Inventory really has 35 left');
  ok(A.errors.length === 0, 'no errors on the page' + (A.errors.length ? ': ' + A.errors.join(' | ').slice(0, 300) : ''));
} catch (e) {
  ok(false, 'threw ' + e.stack);
} finally {
  srv.kill(); chrome.kill();
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
