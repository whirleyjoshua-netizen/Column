// Calendar items as solid 3D tiles, and drag and drop everywhere (the owner, 2026-11-29: "more modern 3d tech looking
// bubbles … rounded corners and solid and fitting perfect inside the squares … simply drag and dropable"). Rico's job
// visit, his plan and his task are solid rounded tiles in Day, Week and Month, each inside its cell. In Month he drags
// the visit's chip to tomorrow: the visit (not just his copy) is tomorrow. In Week he drags its block down an hour: the
// visit is an hour later.
import * as FS from 'node:fs';
import http from 'node:http';
import WebSocket from '../server/node_modules/ws/index.js';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/cal_tiles_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5593, M_PORT = 5594, CDP = 9787, APP = `http://127.0.0.1:${PORT}/`;
// A stand-in Mapbox: an address's longitude is its first number.
const fake = http.createServer((req, res) => {
  const n = Number((String(new URL(req.url, 'http://x').searchParams.get('q') || '').match(/\d+/) || [])[0]);
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ features: n ? [{ geometry: { coordinates: [-112 + n / 1000, 33.4 + n / 2000] } }] : [] }));
});
await new Promise((r) => fake.listen(M_PORT, '127.0.0.1', r));
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: APP.slice(0, -1), DATA_DIR: DIR + '/data', MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1', MAPBOX_API: `http://127.0.0.1:${M_PORT}`, MAPBOX_TOKEN: 'tok' }, stdio: 'ignore' });
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${DIR}/chrome`, '--no-first-run', '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' });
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
  const post = async (p, b, tok) => (await fetch(APP + 'api' + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: JSON.stringify(b) })).json();
  const a = await post('/auth', { mode: 'create', workspace: 'Tiles ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = async (m, p, b) => { const r = await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + a.token }, body: b ? JSON.stringify(b) : undefined }); return r.json().catch(() => null); };
  let st = await rico('GET', '/state');
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  st = await rico('GET', '/state');
  const ricoId = st.workspace.members[0].id;
  const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  // A day in the middle of this month's grid, and the next one, so both are on the Month page.
  const d0 = new Date(); d0.setDate(Math.min(d0.getDate(), 26)); const dayK = key(d0); const d1 = new Date(d0); d1.setDate(d0.getDate() + 1); const nextK = key(d1);
  const p = await rico('POST', '/projects', { template: 'trades', trades: ['cleaning'] });
  const job = await rico('POST', `/projects/${p.id}/records`, { typeId: p.types[0].id, values: { job: 'TILE-VISIT Burns' } });
  const v = await rico('POST', `/records/${job.id}/visits`, { kind: 'Cleaning', date: dayK, start: 600, end: 660, memberIds: [ricoId] });
  await rico('POST', '/entries', { text: 'TILE-PLAN gym', date: dayK, start: 17 * 60, end: 18 * 60, color: 'green' });
  await rico('POST', '/tasks', { text: 'TILE-TASK buy tape', due: dayK });
  const visit = async () => (await rico('GET', `/records/${job.id}/visits`)).find((x) => x.id === v.id);

  const A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.href.startsWith(${JSON.stringify(APP)}) && document.readyState === 'complete'`, 15000);
  const shot = async (n) => { if (!process.env.SHOTS) return; await sleep(400); const r = await A.cmd('Page.captureScreenshot', { format: 'png' }); FS.writeFileSync(`${process.env.SHOTS}/${n}.png`, Buffer.from(r.result.data, 'base64')); };
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(a.token)})); localStorage.setItem('column.dayView', JSON.stringify('month')); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 20000); await sleep(600);
  await A.ev(`(document.querySelector('#side [data-tab=work]') || document.querySelector('[data-tab=work]')).click(); true`);
  await A.ev(`document.querySelector('#day .day-modes [data-view=month]')?.click(); true`);
  const cell = (k) => `document.querySelector('#day .mo-cell[data-date="${k}"]')`;
  ok(await A.until(`!!${cell(dayK)} && [...${cell(dayK)}.querySelectorAll('.mo-chip')].some((c) => /TILE-VISIT/.test(c.textContent))`, 10000), 'Month: the visit is a chip on its day');
  ok(await A.ev(`(() => { const c = [...${cell(dayK)}.querySelectorAll('.mo-chip')]; const box = ${cell(dayK)}.getBoundingClientRect(); return c.length >= 2 && c.every((x) => { const r = x.getBoundingClientRect(), s = getComputedStyle(x); return r.left >= box.left - 0.5 && r.right <= box.right + 0.5 && parseFloat(s.borderTopLeftRadius) >= 6 && s.boxShadow !== 'none'; }); })()`), 'its chips are rounded, raised, and inside their square');
  ok(await A.ev(`(() => { const x = [...${cell(dayK)}.querySelectorAll('.mo-chip')].find((c) => /TILE-PLAN/.test(c.textContent)); const s = getComputedStyle(x); return s.color === 'rgb(255, 255, 255)' && /gradient/.test(s.backgroundImage); })()`), 'a coloured plan is a solid tile in its colour');
  await shot('tiles-month');
  // Drag the visit's chip to the next day.
  const moved = await A.ev(`(() => {
    const chip = [...${cell(dayK)}.querySelectorAll('.mo-chip')].find((c) => /TILE-VISIT/.test(c.textContent)), to = ${cell(nextK)};
    if (!chip || !to || !chip.draggable) return false;
    const dt = new DataTransfer();
    chip.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
    to.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    return true;
  })()`);
  ok(moved, 'the visit’s chip can be dragged');
  let ok1 = false; for (let i = 0; i < 30 && !ok1; i++) { await sleep(200); ok1 = (await visit())?.date === nextK; }
  ok(ok1, 'dropped on the next day: the visit itself is on ' + nextK);
  ok(await A.until(`[...${cell(nextK)}.querySelectorAll('.mo-chip')].some((c) => /TILE-VISIT/.test(c.textContent))`), 'and its chip is there');

  // Week: drag the visit's block down an hour.
  await A.ev(`document.querySelector('#day .mo-cell[data-date="${nextK}"] .mo-num').click(); true`);
  await sleep(500);
  await A.ev(`document.querySelector('#day .day-modes [data-view=week]').click(); true`);
  ok(await A.until(`[...document.querySelectorAll('#day .wk-col .block')].some((b) => /TILE-VISIT/.test(b.textContent))`, 8000), 'Week: the visit is a block');
  ok(await A.ev(`(() => { const b = [...document.querySelectorAll('#day .wk-col .block')].find((x) => /TILE-VISIT/.test(x.textContent)); const s = getComputedStyle(b); return parseFloat(s.borderTopLeftRadius) >= 8 && /gradient/.test(s.backgroundImage) && s.color === 'rgb(255, 255, 255)'; })()`), 'a solid rounded tile');
  await shot('tiles-week');
  const B = await A.ev(`(() => { const b = [...document.querySelectorAll('#day .wk-col .block')].find((x) => /TILE-VISIT/.test(x.textContent)); b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 8, hr: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hour')) || 56 }; })()`);
  const HOUR = 56;
  await A.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: B.x, y: B.y, buttons: 0 });
  await A.cmd('Input.dispatchMouseEvent', { type: 'mousePressed', x: B.x, y: B.y, button: 'left', buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 8; i++) await A.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: B.x, y: B.y + (HOUR * i) / 8, button: 'left', buttons: 1 });
  await A.cmd('Input.dispatchMouseEvent', { type: 'mouseReleased', x: B.x, y: B.y + HOUR, button: 'left', buttons: 0, clickCount: 1 });
  let ok2 = false, got; for (let i = 0; i < 30 && !ok2; i++) { await sleep(200); got = await visit(); ok2 = got?.start === 660 && got?.end === 720; }
  ok(ok2, 'dragged down an hour: the visit is 11am–12pm (' + got?.start + '–' + got?.end + ')');
  await A.ev(`document.querySelector('#day .day-modes [data-view=day]').click(); true`);
  await sleep(800); await shot('tiles-day');
  ok(A.errors.length === 0, 'no errors on the page' + (A.errors.length ? ': ' + A.errors.join(' | ').slice(0, 300) : ''));
} catch (e) {
  ok(false, 'threw ' + e.stack);
} finally {
  srv.kill(); chrome.kill(); fake.close();
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
