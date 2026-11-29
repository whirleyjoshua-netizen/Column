// Forms in chat, step 3 (docs/forms/PLAN.md): a scanned QR label offers the team's forms with what was scanned already
// picked. Mo scans a pressure washer that's in: its sheet offers Equipment checkout (not the return form). He opens
// it, the washer is picked, he picks #crew to post in and sends: it's out, and the card is in #crew. Scanned again it's
// out, so the return form is offered instead. Scanning the shop towels offers Materials used with them picked, and
// scanning the truck offers it with the truck as the place.
import * as FS from 'node:fs';
import WebSocket from '../server/node_modules/ws/index.js';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/forms3_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5564, CDP = 9772, APP = `http://127.0.0.1:${PORT}/`;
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
  const a = await post('/auth', { mode: 'create', workspace: 'Scan ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const api = async (m, p, b, tok = a.token) => (await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined })).json();
  let st = await api('GET', '/state');
  const mo = await post('/auth', { mode: 'join', workspace: 'Scan ' + t, code: st.workspace.inviteCode, name: 'Mo Lane', email: `mo${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  await api('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true, inventory: true } });
  st = await api('GET', '/state');
  const moId = st.workspace.members.find((m) => m.name === 'Mo Lane').id;
  const crew = (await api('POST', '/channels', { name: 'crew', memberIds: [moId] })).channels.find((x) => x.name === 'crew');
  const pw = await api('POST', '/inventory/items', { name: 'Pressure washer', track: 'units', onHand: 2 });
  const [u1] = (await api('GET', '/inventory/items/' + pw.id)).units;
  const towels = await api('POST', '/inventory/items', { name: 'Shop towels', onHand: 40 });
  const truck = await api('POST', '/inventory/places', { name: 'Truck 1', kind: 'truck' });
  const out = await api('POST', '/forms', { name: 'Equipment checkout', cmd: 'gearout', icon: '🧰', action: { kind: 'checkout' }, fields: [{ label: 'Equipment', type: 'equipment', required: true }, { label: 'Note', type: 'text' }] });
  const back = await api('POST', '/forms', { name: 'Equipment return', cmd: 'gearin', icon: '📦', action: { kind: 'return' }, fields: [{ label: 'Equipment', type: 'equipment', required: true }, { label: 'Where', type: 'place', required: true }] });
  const used = await api('POST', '/forms', { name: 'Materials used', cmd: 'used', icon: '🧻', action: { kind: 'use' }, fields: [{ label: 'Item', type: 'stock', required: true }, { label: 'From', type: 'place', required: true }] });
  const unitTag = (await api('GET', `/inventory/items/${pw.id}/labels`)).labels.find((l) => l.id === u1.id || l.unitId === u1.id)?.tag || (await api('GET', `/inventory/items/${pw.id}/labels`)).labels[0].tag;
  const labs = (await api('GET', `/inventory/labels?items=${towels.id}&places=${truck.id}`)).labels;
  ok(out.id && back.id && used.id && unitTag, '(setup) three forms and the labels');

  const A = await tab(APP);
  await A.until(`location.href.startsWith(${JSON.stringify(APP)}) && document.readyState === 'complete'`, 15000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(mo.token)})); location.reload(); true`);
  await A.until(`!document.querySelector('#app')?.classList.contains('hidden') && !!document.querySelector('#settingsBtn')`, 20000); await sleep(600);
  const sheetOpen = (title) => `(document.querySelector('#sheet:not(.hidden) h2')?.textContent || '').includes(${JSON.stringify(title)})`;
  const scan = (tag) => A.ev(`location.href = ${JSON.stringify(APP + '?go=asset:')} + ${JSON.stringify(tag)}; true`);
  const offered = `[...document.querySelectorAll('#sheet .fm-scan-btn')].map((b) => b.textContent).join('|')`;

  await scan(unitTag);
  ok(await A.until(sheetOpen('Pressure washer') + ` && !!document.querySelector('#sheet .fm-scan')`, 15000), 'scanning the washer opens it, with the team’s forms');
  ok(await A.ev(`${offered} === '🧰 Equipment checkout'`), 'it’s in, so it offers the checkout form, not the return (' + await A.ev(offered) + ')');
  await A.tap(`document.querySelector('#sheet .fm-scan-btn')`);
  ok(await A.until(sheetOpen('Equipment checkout') + ` && document.querySelector('.fm-field[data-type=equipment] select').value === ${JSON.stringify(u1.id)}`), 'the form opens with the washer picked');
  ok(await A.ev(`!!document.querySelector('.fm-postin')`), 'opened outside a chat, it asks where to post it');
  await A.ev(`(() => { const s = document.querySelector('.fm-postin'); s.value = ${JSON.stringify(crew.id)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await A.fill(`document.querySelector('.fm-field[data-type=text] input')`, 'for the deck');
  await A.tap(`[...document.querySelectorAll('#sheet .btns .btn')].find((b) => b.textContent === 'Send')`);
  ok(await A.until(`document.querySelector('#sheet').classList.contains('hidden')`), 'sent');
  const unit = (await api('GET', '/inventory/units/' + u1.id)).unit;
  ok(unit.status === 'out' && unit.memberId === moId, 'the washer is really out, with Mo');
  const resp = (await api('GET', `/forms/${out.id}/responses`)).responses;
  ok(resp.length === 1 && resp[0].channelId === crew.id, 'the card went to #crew');

  await scan(unitTag);
  ok(await A.until(sheetOpen('Pressure washer') + ` && ${offered} === '📦 Equipment return'`, 15000), 'scanned again while it’s out: the return form is offered instead');

  await scan(labs.find((l) => l.kind === 'item').tag);
  ok(await A.until(sheetOpen('Shop towels') + ` && ${offered} === '🧻 Materials used'`, 15000), 'scanning the towels offers Materials used');
  await A.tap(`document.querySelector('#sheet .fm-scan-btn')`);
  ok(await A.until(sheetOpen('Materials used') + ` && document.querySelector('.fm-field[data-type=stock] select').value === ${JSON.stringify(towels.id)}`), 'with the towels picked');

  await scan(labs.find((l) => l.kind === 'place').tag);
  ok(await A.until(sheetOpen('Truck 1') + ` && /Materials used/.test(${offered}) && /Equipment return/.test(${offered})`, 15000), 'scanning the truck offers the forms with a place field');
  await A.tap(`[...document.querySelectorAll('#sheet .fm-scan-btn')].find((b) => /Materials used/.test(b.textContent))`);
  ok(await A.until(sheetOpen('Materials used') + ` && document.querySelector('.fm-field[data-type=place] select').value === ${JSON.stringify(truck.id)}`), 'with the truck as the place');
  ok(A.errors.length === 0, 'no errors on the page' + (A.errors.length ? ': ' + A.errors.join(' | ').slice(0, 300) : ''));
} catch (e) {
  ok(false, 'threw ' + e.stack);
} finally {
  srv.kill(); chrome.kill();
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
