// The quote & invoice page designer (the owner, 2026-11-29: "a full quote and invoice builder … that edits in a pdf
// editor inside our platform"). Money → Brand & look lists templates and starting points; one opens as a page with the
// blocks to add, the page (drag a block to move it, its corner to size it) and the chosen block's settings; Save keeps it.
import * as FS from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/doc_designer_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5572, APP = `http://127.0.0.1:${PORT}/`, CDP = 9973;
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
  const auth = await post({ mode: 'create', workspace: 'DD ' + t, name: 'Ada', email: `ada${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const api = async (m, p, body) => (await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth.token }, body: body ? JSON.stringify(body) : undefined })).json();
  const st = await api('GET', '/state');
  await api('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true, bills: true } });
  await api('PATCH', '/docs-settings', { business: { name: 'Ada Painting', phone: '(555) 010-9999' } });
  A = await tab(APP);
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(auth.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('#tabs [data-tab=work]')`, 15000);
  await A.ev(`document.querySelector('#tabs [data-tab=work]').click(); true`);
  await A.until(`!!document.querySelector('#workTabs [data-tab=money]')`, 8000);
  await A.ev(`document.querySelector('#workTabs [data-tab=money]').click(); true`);
  await A.until(`!!document.querySelector('#tool [data-fin=look]')`, 8000);
  await A.ev(`document.querySelector('#tool [data-fin=look]').click(); true`);
  ok(await A.until(`document.querySelectorAll('#tool .dz-sec [data-preset]').length === 3 && !!document.querySelector('#tool .dz-sec .dz-thumb .dl-page')`, 8000), 'Brand & look has three starting points, each drawn as a little page');
  ok(await A.ev(`document.querySelector('#tool .dz-sec').textContent.includes('Ada Painting') || document.querySelector('#tool .dz-sec .dz-thumb').innerHTML.includes('Ada Painting')`), 'drawn with the team’s own name');
  await A.ev(`document.querySelector('#tool [data-preset=band]').click(); true`);
  ok(await A.until(`!!document.querySelector('#tool .dz .dz-canvas .dl-page') && document.querySelectorAll('#tool .dz-frame').length >= 10`, 8000), 'Start from Bold band opens the designer with the page and a frame on each block');
  const tid = (await api('GET', '/money-templates')).templates[0]?.id;
  ok(!!tid, '(it made the template)');
  await shot('designer');
  // Add a text block.
  const n0 = await A.ev(`document.querySelectorAll('#tool .dz-frame').length`);
  await A.ev(`document.querySelector('#tool [data-add=text]').click(); true`);
  ok(await A.until(`document.querySelectorAll('#tool .dz-frame').length === ${n0 + 1} && document.querySelector('#tool .dz-frame.on')?.dataset.type === 'text' && !!document.querySelector('#tool .dz-panel [data-dz=text]')`), '+ Text adds a block, chosen, with its settings on the right');
  await A.ev(`(() => { const i = document.querySelector('#tool .dz-panel [data-dz=text]'); i.value = 'Thanks, {customer}!'; i.dispatchEvent(new Event('change')); return true; })()`);
  ok(await A.until(`document.querySelector('#tool .dz-canvas .dl-page').textContent.includes('Thanks, Jordan Lee!')`), 'its text shows on the page, {customer} filled in');
  // Drag the logo 60 pixels right and 30 down.
  const lb = await A.ev(`(() => { const f = document.querySelector('#tool .dz-frame[data-type=logo]'); f.scrollIntoView({ block: 'center' }); const r = f.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, f.dataset.block]; })()`);
  await A.mouse('mouseMoved', lb[0], lb[1]); await A.mouse('mousePressed', lb[0], lb[1]);
  for (let i = 1; i <= 6; i++) { await A.mouse('mouseMoved', lb[0] + i * 10, lb[1] + i * 5); await sleep(20); }
  await A.mouse('mouseReleased', lb[0] + 60, lb[1] + 30);
  await sleep(300);
  ok(await A.ev(`document.querySelector('#tool .dz-frame.on')?.dataset.block === ${JSON.stringify(lb[2])} && Number(document.querySelector('#tool .dz-panel [data-dz=x]').value) > 36`), 'dragging the logo moves it (and chooses it): x ' + await A.ev(`document.querySelector('#tool .dz-panel [data-dz=x]')?.value`));
  // Size it by its corner.
  const g = await A.ev(`(() => { const r = document.querySelector('#tool .dz-frame.on [data-grip]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  const w0 = Number(await A.ev(`document.querySelector('#tool .dz-panel [data-dz=w]').value`));
  await A.mouse('mouseMoved', g[0], g[1]); await A.mouse('mousePressed', g[0], g[1]);
  for (let i = 1; i <= 4; i++) { await A.mouse('mouseMoved', g[0] + i * 10, g[1] + i * 4); await sleep(20); }
  await A.mouse('mouseReleased', g[0] + 40, g[1] + 16);
  await sleep(300);
  ok(Number(await A.ev(`document.querySelector('#tool .dz-panel [data-dz=w]').value`)) > w0, 'its corner makes it wider');
  // Arrow keys nudge; ⌘Z undoes.
  const x1 = Number(await A.ev(`document.querySelector('#tool .dz-panel [data-dz=x]').value`));
  await A.cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, modifiers: 8 });
  ok(await A.until(`Number(document.querySelector('#tool .dz-panel [data-dz=x]')?.value) === ${x1 + 10}`), 'Shift+→ nudges it 10 points');
  await A.cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: 4 });
  ok(await A.until(`Number(document.querySelector('#tool .dz-panel [data-dz=x]')?.value) === ${x1}`), '⌘Z undoes it');
  // A setting: the heading's size.
  await A.ev(`document.querySelector('#tool .dz-frame[data-type=heading]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); window.dispatchEvent(new PointerEvent('pointerup')); true`);
  await A.until(`document.querySelector('#tool .dz-frame.on')?.dataset.type === 'heading'`);
  await A.ev(`(() => { const i = document.querySelector('#tool .dz-panel [data-dz=size]'); i.value = '34'; i.dispatchEvent(new Event('change')); return true; })()`);
  ok(await A.ev(`!/null|undefined/.test(document.querySelector('#tool .dz-panel').textContent)`), 'the settings panel shows no stray null');
  // Save.
  await A.ev(`document.querySelector('#tool [data-act=dz-save]').click(); true`);
  let tp = null;
  for (let i = 0; i < 30; i++) { await sleep(200); tp = (await api('GET', '/money-templates')).templates.find((x) => x.id === tid); if (tp?.blocks?.some((b) => b.type === 'text')) break; }
  const logo = tp?.blocks?.find((b) => b.id === lb[2]);
  ok(tp?.blocks?.some((b) => b.type === 'text' && b.s.text === 'Thanks, {customer}!') && logo?.x > 36 && logo?.w > w0 - 1 && tp.blocks.find((b) => b.type === 'heading')?.s?.size === 34, 'Save keeps the new text, the moved and sized logo, and the heading’s size');
  ok(await A.until(`document.querySelector('#tool [data-act=dz-save]').textContent === 'Saved'`), 'and says Saved');
  await shot('designer2');
  // Back to the list: its card, and Use for invoices.
  await A.ev(`document.querySelector('#tool [data-act=dz-back]').click(); true`);
  ok(await A.until(`!!document.querySelector('#tool .dz-card[data-tpl="${tid}"]')`, 8000), '‹ Templates goes back, with its card');
  await A.ev(`document.querySelector('#tool .dz-card[data-tpl="${tid}"] [data-act=tpl-menu]').click(); true`);
  await A.until(`[...document.querySelectorAll('#menu button')].some((b) => b.textContent === 'Use for invoices')`);
  await A.ev(`[...document.querySelectorAll('#menu button')].find((b) => b.textContent === 'Use for invoices').click(); true`);
  let dd = null;
  for (let i = 0; i < 30 && dd?.invoice !== tid; i++) { await sleep(200); dd = (await api('GET', '/money-templates')).defaults; }
  ok(dd?.invoice === tid, 'Use for invoices makes it the invoice template');
  ok(await A.until(`document.querySelector('#tool .dz-card[data-tpl="${tid}"] small').textContent.includes('Invoices')`), 'and its card says so');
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
