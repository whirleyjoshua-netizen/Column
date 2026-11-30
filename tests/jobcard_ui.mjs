// The job card (the owner, 2026-11-29: "this image is spot on"; docs/plans/JOBCARD-ROUND.md). On a board with no
// flow: the job's bubble, its name and its stage pill (picking a stage moves it); a row with what it is, its day and
// Files (n); who it's for with Message; and Move to <next stage>, Schedule, Add Note; then the tabs with icons. Add
// Note puts a note on the job's timeline.
import * as FS from 'node:fs';
import WebSocket from '../server/node_modules/ws/index.js';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/jobcard_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5597, CDP = 9789, APP = `http://127.0.0.1:${PORT}/`;
const t = Date.now();
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: APP.slice(0, -1), DATA_DIR: DIR + '/data', MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1' }, stdio: 'ignore' });
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${DIR}/chrome`, '--no-first-run', '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' });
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
  const a = await post('/auth', { mode: 'create', workspace: 'Card ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const api = async (m, p, b) => { const r = await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + a.token }, body: b ? JSON.stringify(b) : undefined }); return r.json().catch(() => null); };
  let st = await api('GET', '/state');
  await api('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const p = await api('POST', '/projects', { template: 'trades', trades: ['hvac'] });
  const tp = p.types[0];
  const ana = await api('POST', '/contacts', { name: 'Allyson Hawkins', phone: '702-237-6089', email: 'ally@x.test' });
  const anaId = ana.id ?? ana.contact?.id;
  const custF = tp.fields.find((f) => f.type === 'contact');
  const job = await api('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { [tp.primary]: 'Testing 2', ...(custF ? { [custF.id]: anaId } : {}) } });
  const sf = tp.fields.find((f) => f.type === 'select' && ['status', 'stage'].includes(f.key));
  ok(!!job.id && !!sf, '(setup) a job for Allyson on an HVAC board');

  const A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.href.startsWith(${JSON.stringify(APP)}) && document.readyState === 'complete'`, 15000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(a.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work], #workTabs [data-tab=projects]')`, 20000); await sleep(800);
  await A.ev(`(document.querySelector('#workTabs [data-tab=projects]') || (document.querySelector('[data-tab=work]').click(), document.querySelector('#workTabs [data-tab=projects]'))).click(); true`);
  await sleep(600);
  await A.ev(`document.querySelector('#workTabs [data-tab=projects]')?.click(); true`);
  await A.ev(`[...document.querySelectorAll('#projects .bt-tab')].find((x) => /HVAC|Jobs/.test(x.textContent))?.click(); true`);
  ok(await A.until(`[...document.querySelectorAll('#projects .pj-card-r')].some((c) => /Testing 2/.test(c.textContent))`, 10000), 'the job is on the board');
  await A.tap(`[...document.querySelectorAll('#projects .pj-card-r')].find((c) => /Testing 2/.test(c.textContent))`);
  const card = `document.querySelector('#projects .pj-panel.jc')`;
  ok(await A.until(`!!${card}`, 8000), 'it opens as the new job card');
  ok(await A.ev(`!!${card}.querySelector('.jc-head .jc-orb') && ${card}.querySelector('.jc-head .pj-title').value === 'Testing 2' && !!${card}.querySelector('.jc-pill .jc-stage')`), 'the head: its bubble, its name, its stage pill');
  ok(await A.ev(`(() => { const m = ${card}.querySelector('.jc-meta').textContent; return /HVAC|Job/i.test(m) && /No date yet|\\d{4}/.test(m) && /Files \\(\\d+\\)/.test(m) && !!${card}.querySelector('.jc-plus'); })()`), 'the row: what it is, its day, Files (n), and +');
  ok(await A.ev(`/Allyson Hawkins/.test(${card}.querySelector('.jc-client').textContent) && /Client · 702-237-6089/.test(${card}.querySelector('.jc-client').textContent) && !!${card}.querySelector('.jc-msg')`), 'who it’s for: Allyson, Client · her phone, Message');
  ok(await A.ev(`!${card}.querySelector('.jc-next-h') && /Move to/.test(${card}.querySelector('.jc-act.jc-primary')?.textContent || '') && !!${card}.querySelector('[data-act=jc-schedule]') && !!${card}.querySelector('[data-act=jc-note]')`), 'no flow on this board: no Next Step, but Move to …, Schedule and Add Note');
  ok(await A.ev(`(() => { const pl = ${card}.querySelector('.jc-pill').getBoundingClientRect(); return pl.width < 190 && pl.height <= 36; })()`), 'the stage is a small pill (' + await A.ev(`JSON.stringify(${card}.querySelector('.jc-pill').getBoundingClientRect())`) + ')');
  ok(await A.ev(`[...${card}.querySelectorAll('.jc-tabs .pj-tab')].every((b) => !!b.querySelector('.jc-tab-ic'))`), 'the tabs have their icons');
  if (process.env.SHOTS) { await sleep(500); const sh = await A.cmd('Page.captureScreenshot', { format: 'png' }); FS.writeFileSync(process.env.SHOTS + '/jobcard.png', Buffer.from(sh.result.data, 'base64')); }
  const before = sf.choices.find((c) => c.id === job.values?.[sf.id])?.label;
  const nextLabel = (await A.ev(`${card}.querySelector('.jc-act.jc-primary b').textContent`)).replace('Move to ', '');
  await A.tap(`${card}.querySelector('.jc-act.jc-primary')`);
  let moved = false; for (let i = 0; i < 30 && !moved; i++) { await sleep(200); const recs = await api('GET', `/projects/${p.id}/records`); const rr = (recs.records || recs).find((x) => x.id === job.id); moved = sf.choices.find((c) => c.id === rr.values[sf.id])?.label === nextLabel; }
  ok(moved, `Move to ${nextLabel}: the job moved (from ${before || 'no stage'})`);
  await A.tap(`document.querySelector('#projects .pj-panel.jc [data-act=jc-note]')`);
  ok(await A.until(`!!document.querySelector('#sheet:not(.hidden) .jc-note')`), 'Add Note opens a note box');
  await A.ev(`(() => { const t = document.querySelector('#sheet .jc-note'); t.value = 'Filters changed, unit tested'; return true; })()`);
  await A.tap(`[...document.querySelectorAll('#sheet .btns .btn')].find((b) => b.textContent === 'Add note')`);
  let noted = false; for (let i = 0; i < 30 && !noted; i++) { await sleep(200); const tl = await api('GET', `/records/${job.id}/log`); noted = JSON.stringify(tl || '').includes('Filters changed'); }
  ok(noted, 'the note is on the job’s timeline');
  ok(A.errors.length === 0, 'no errors on the page' + (A.errors.length ? ': ' + A.errors.join(' | ').slice(0, 300) : ''));
} catch (e) {
  ok(false, 'threw ' + e.stack);
} finally {
  srv.kill(); chrome.kill();
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
