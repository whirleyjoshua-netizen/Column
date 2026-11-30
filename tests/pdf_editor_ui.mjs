// The PDF editor (the owner, 2026-11-29: "if we build a pdf editor we'll be able to use it for multiple purposes"). Any
// PDF opened in Kloomie can have white-out, a box, a highlight, a line, a picture and bold, coloured text put on it,
// and its pages turned, taken out, reordered or added from another PDF; Save a copy makes a new PDF beside it.
import * as FS from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/pdf_editor_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5577, APP = `http://127.0.0.1:${PORT}/`, CDP = 9977;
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
  const auth = await post({ mode: 'create', workspace: 'PDF ' + t, name: 'Ada', email: `ada${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const api = async (m, p, body) => (await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth.token }, body: body ? JSON.stringify(body) : undefined })).json();
  const para = (text) => ({ t: 'p', runs: [{ text }] });
  const pdf = await api('POST', '/docs/pdf', { name: 'Contract', blocks: [{ t: 'h1', runs: [{ text: 'Contract' }] }, ...Array.from({ length: 90 }, (_, i) => para(`Clause ${i + 1}: the work is done to code.`))] });
  const permit = await api('POST', '/docs/pdf', { name: 'Permit', blocks: [{ t: 'h1', runs: [{ text: 'Permit' }] }] });
  A = await tab(APP);
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(auth.token)})); location.href = '/?go=file:${pdf.id}'; true`).catch(() => {});
  ok(await A.until(`!!document.querySelector('#preview .pdf-bar') && !!document.querySelector('#preview .pdf-layer')`, 20000), 'the PDF opens in Kloomie');
  ok(await A.ev(`['White-out', 'Box', 'Highlight', 'Line', 'Picture', 'Pages'].every((l) => [...document.querySelectorAll('#preview .pdf-bar button')].some((b) => b.textContent === l))`), 'with White-out, Box, Highlight, Line, Picture and Pages');
  const bar = (l) => `[...document.querySelectorAll('#preview .pdf-bar button')].find((b) => b.textContent === ${JSON.stringify(l)})`;
  const clickPage = async (dx, dy) => { const [x, y] = await A.ev(`(() => { const l = document.querySelector('#preview .pdf-layer'); l.scrollIntoView({ block: 'start' }); const r = l.getBoundingClientRect(); return [r.left + ${dx}, r.top + ${dy}]; })()`); for (const ty of ['mouseMoved', 'mousePressed', 'mouseReleased']) await A.cmd('Input.dispatchMouseEvent', { type: ty, x, y, button: 'left', buttons: ty === 'mousePressed' ? 1 : 0, clickCount: 1 }); await sleep(150); };
  // White-out, a box in a colour, a highlight.
  await A.ev(`${bar('White-out')}.click(); true`);
  await clickPage(120, 120);
  ok(await A.until(`!!document.querySelector('#preview .pm-white')`), 'White-out: a white box is placed where you click');
  await A.ev(`(() => { const c = document.querySelector('#preview .pdf-color'); c.value = '#1f6feb'; c.dispatchEvent(new Event('input')); return true; })()`);
  await A.ev(`${bar('Box')}.click(); true`);
  await clickPage(160, 220);
  ok(await A.until(`!!document.querySelector('#preview .pm-box')`), 'Box: an outline, in the colour picked');
  await A.ev(`${bar('Highlight')}.click(); true`);
  await clickPage(160, 300);
  ok(await A.until(`!!document.querySelector('#preview .pm-hl')`), 'Highlight');
  // Bold text.
  await A.ev(`${bar('Text')}.click(); true`);
  await clickPage(200, 380);
  await A.until(`!!document.querySelector('#preview .pm-text input')`);
  await A.ev(`(() => { const i = document.querySelector('#preview .pm-text input'); i.value = 'APPROVED'; i.dispatchEvent(new Event('input')); document.querySelector('#preview .pm-text [title=Bold]').click(); return true; })()`);
  ok(await A.ev(`document.querySelector('#preview .pm-text input').style.fontWeight === '700'`), 'text can be bold');
  await shot('pdf_editor');
  // Pages: take out page 2, turn page 1, add the permit.
  await A.ev(`${bar('Pages')}.click(); true`);
  ok(await A.until(`document.querySelectorAll('#sheet .pdf-pg-row').length >= 2`, 8000), 'Pages lists the pages');
  const n0 = await A.ev(`document.querySelectorAll('#sheet .pdf-pg-row').length`);
  await A.ev(`document.querySelectorAll('#sheet .pdf-pg-row')[1].querySelector('[data-act=pg-out]').click(); true`);
  await A.ev(`document.querySelectorAll('#sheet .pdf-pg-row')[0].querySelector('[data-act=pg-turn]').click(); true`);
  await A.ev(`document.querySelector('#sheet [data-act=pg-add]').click(); true`);
  await A.until(`[...document.querySelectorAll('#menu button')].some((b) => b.textContent.includes('Permit'))`);
  await A.ev(`[...document.querySelectorAll('#menu button')].find((b) => b.textContent.includes('Permit')).click(); true`);
  ok(await A.until(`document.querySelectorAll('#sheet .pdf-pg-row').length === ${n0} && [...document.querySelectorAll('#sheet .pdf-pg-row')].at(-1).textContent.includes('Permit') && document.querySelector('#sheet .pdf-pg-row').textContent.includes('turned 90°')`, 8000), 'one taken out, one turned, the permit’s page added at the end');
  await A.ev(`[...document.querySelectorAll('#sheet .btns button')].find((b) => b.textContent === 'Done').click(); true`);
  ok(await A.until(`!!document.querySelector('#preview .pdf-pg-badge.out') && document.querySelector('#preview .pdf-pg-badge').textContent.includes('turned 90°')`, 8000), 'the pages say what will happen to them');
  // Save a copy.
  const before = (await api('GET', '/state')).items.filter((x) => /Contract/.test(x.name || '')).length;
  await A.ev(`${bar('Save a copy')}.click(); true`);
  let copy = null;
  for (let i = 0; i < 40 && !copy; i++) { await sleep(250); copy = (await api('GET', '/state')).items.find((x) => /Contract \(edited\)\.pdf/.test(x.name || '')); }
  ok(!!copy, 'Save a copy makes “Contract (edited).pdf” beside it');
  const buf = Buffer.from(await (await fetch(`${APP}api/files/${copy?.id}`, { headers: { authorization: 'Bearer ' + auth.token } })).arrayBuffer());
  const zlib = (await import('node:zlib')).default;
  const raw = buf.toString('latin1');
  let all = raw;
  for (const m of raw.matchAll(/stream\r?\n/g)) { const st = m.index + m[0].length; try { all += zlib.inflateSync(buf.subarray(st, raw.indexOf('endstream', st))).toString('latin1'); } catch {} }
  ok(buf.subarray(0, 5).toString() === '%PDF-' && /\/Rotate 90/.test(all), 'it’s a PDF, with the page turned');
  ok((await api('GET', '/state')).items.filter((x) => /Contract/.test(x.name || '')).length === before + 1, 'and the original is still there');
  void permit;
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
