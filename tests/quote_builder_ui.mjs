// The quote builder (the owner, 2026-11-29: "the build out full of the quotes and invoices like servicetitan"). Money →
// Quotes → + New quote picks the customer and opens the quote as a page of its own: its price lines beside the quote as
// the customer will see it, redrawn as you type; a look (template) picked for it; Send; back to the list, and a quote
// in the list opens it again.
import * as FS from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/quote_builder_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5573, APP = `http://127.0.0.1:${PORT}/`, CDP = 9974;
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
  const auth = await post({ mode: 'create', workspace: 'QB ' + t, name: 'Ada', email: `ada${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const api = async (m, p, body) => (await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth.token }, body: body ? JSON.stringify(body) : undefined })).json();
  const st = await api('GET', '/state');
  await api('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true, bills: true } });
  await api('PATCH', '/docs-settings', { business: { name: 'Ada Heating' } });
  await api('POST', '/contacts', { name: 'Ann Olsen', email: `ann${t}@t.test`, address: '9 Elm St' });
  await api('POST', '/projects', { template: 'trades', trades: ['hvac'] });
  const bold = (await api('POST', '/money-templates', { preset: 'band', name: 'Bold look' })).template;
  A = await tab(APP);
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(auth.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('#tabs [data-tab=work]')`, 15000);
  await A.ev(`document.querySelector('#tabs [data-tab=work]').click(); true`);
  await A.until(`!!document.querySelector('#workTabs [data-tab=money]')`, 8000);
  await A.ev(`document.querySelector('#workTabs [data-tab=money]').click(); true`);
  await A.until(`!!document.querySelector('#tool [data-fin=quotes]')`, 8000);
  await A.ev(`document.querySelector('#tool [data-fin=quotes]').click(); true`);
  await A.until(`!!document.querySelector('#tool [data-act=new-quote]')`, 8000);
  await A.ev(`document.querySelector('#tool [data-act=new-quote]').click(); true`);
  await A.until(`[...document.querySelectorAll('#sheet .pj-pick-row, .pp .pj-pick-row')].some((b) => /Ann Olsen/.test(b.textContent))`, 8000);
  await A.ev(`[...document.querySelectorAll('#sheet .pj-pick-row, .pp .pj-pick-row')].find((b) => /Ann Olsen/.test(b.textContent)).click(); true`);
  ok(await A.until(`!!document.querySelector('#tool .qb .pj-items') && document.querySelector('#tool .qb-who b')?.textContent === 'Ann Olsen'`, 10000), '+ New quote opens the quote builder for Ann');
  ok(await A.until(`!!document.querySelector('#tool .qb-sheet .dl-page') && document.querySelector('#tool .qb-sheet').textContent.includes('Ann Olsen') && document.querySelector('#tool .qb-sheet').textContent.includes('Ada Heating')`, 8000), 'beside it, the quote as Ann will see it, with the business');
  // Its title, typed at the top.
  await A.ev(`(() => { const i = document.querySelector('#tool [data-qb=title]'); i.value = 'Furnace service'; i.dispatchEvent(new Event('change')); return true; })()`);
  ok(await A.until(`document.querySelector('#tool .qb-sheet').textContent.includes('Furnace service')`, 10000), 'the title typed at the top goes on the quote');
  ok(await A.ev(`![...document.querySelectorAll('#tool .qb-send button')].some((b) => b.textContent === 'Download PDF')`), 'one PDF button (at the top), not two');
  // A line, typed: the preview follows.
  await A.ev(`[...document.querySelectorAll('#tool .qb .pj-newrow')].find((b) => b.textContent === '+ Add a line').click(); true`);
  await A.until(`!!document.querySelector('#tool .qb tbody tr:last-child .desc')`);
  await A.ev(`(() => { const tr = document.querySelector('#tool .qb tbody tr:last-child'); const d = tr.querySelector('.desc'); d.value = 'Furnace tune-up'; d.dispatchEvent(new Event('input')); const p = tr.querySelector('.price'); p.value = '149'; p.dispatchEvent(new Event('input')); p.blur(); return true; })()`);
  ok(await A.until(`document.querySelector('#tool .qb-sheet').textContent.includes('Furnace tune-up') && document.querySelector('#tool .qb-sheet').textContent.includes('$149.00')`, 10000), 'a line typed in shows on the quote a moment later, with its price');
  const q = (await api('GET', '/quotes')).quotes;
  // The look: the Bold template for this quote.
  await A.pick(`document.querySelector('#tool [data-qb=template]')`, bold.id);
  let tl = null;
  for (let i = 0; i < 30; i++) { await sleep(200); tl = await api('GET', '/money-templates'); if (Object.values(tl.for || {}).includes(bold.id)) break; }
  const recId = Object.keys(tl.for || {}).find((k) => tl.for[k] === bold.id);
  ok(!!recId, 'picking a look keeps it for this quote');
  ok(await A.until(`document.querySelector('#tool .qb-sheet .dl-page').innerHTML.includes('background:#5b4ee0') || /background:#[0-9a-f]{6}.{0,80}width:100cqw/.test(document.querySelector('#tool .qb-sheet').innerHTML)`, 8000), 'and the preview is drawn in it (the band)');
  await shot('quote_builder');
  // Send.
  await A.ev(`[...document.querySelectorAll('#tool .qb-send button')].find((b) => b.textContent.includes('Send to customer')).click(); true`);
  ok(await A.until(`[...document.querySelectorAll('#tool .qb-send button')].some((b) => b.textContent.includes('Copy customer link'))`, 10000), 'Send to customer: it’s sent, and the builder offers its link');
  let qs = [];
  for (let i = 0; i < 30 && !qs.some((x) => x.recordId === recId && x.total === 14900); i++) { await sleep(200); qs = (await api('GET', '/quotes')).quotes; }
  ok(qs.some((x) => x.recordId === recId && x.total === 14900 && x.title === 'Furnace service'), 'Money → Quotes has it, Furnace service, $149: ' + JSON.stringify(qs.map((x) => [x.title, x.total])));
  // The customer's page is in the Bold look.
  const rec = (await api('GET', `/projects/${qs.find((x) => x.recordId === recId).projectId}/records`)).find((x) => x.id === recId);
  const page = await (await fetch(APP + 'q/' + rec.share.token)).text();
  ok(page.includes('class="sheet"') && page.includes('Furnace tune-up'), 'the customer’s page is the quote in that look');
  if (SHOT) { const Q = await tab(APP + 'q/' + rec.share.token); await sleep(1500); const r2 = await Q.cmd('Page.captureScreenshot', { format: 'png' }); FS.writeFileSync(`${SHOT}/customer_quote.png`, Buffer.from(r2.result.data, 'base64')); await Q.cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(600); const r3 = await Q.cmd('Page.captureScreenshot', { format: 'png' }); FS.writeFileSync(`${SHOT}/customer_quote_phone.png`, Buffer.from(r3.result.data, 'base64')); Q.close(); }
  // Back to the list; the row opens it again.
  await A.ev(`document.querySelector('#tool [data-act=qb-back]').click(); true`);
  await A.until(`!!document.querySelector('#tool .fin-q-f')`, 8000);
  await A.ev(`[...document.querySelectorAll('#tool .fin-q-f button')].find((b) => b.textContent === 'All').click(); true`);
  ok(await A.until(`!!document.querySelector('#tool .fin-q[data-rec="${recId}"]')`, 8000), '‹ Quotes goes back to the list, with it');
  await A.ev(`document.querySelector('#tool .fin-q[data-rec="${recId}"]').click(); true`);
  ok(await A.until(`!!document.querySelector('#tool .qb .pj-items') && document.querySelector('#tool [data-qb=template]').value === ${JSON.stringify(bold.id)}`, 8000), 'and tapping it opens it in the builder again, with its look');
  void q;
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
