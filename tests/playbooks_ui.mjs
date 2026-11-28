// Playbooks in the app (docs/campaigns/CAMPAIGNS-PLAN.md): + New → Campaign offers Marketing and Scaling; a playbook asks
// what you want from it and your numbers, shows the plan it makes (worked out again as you type), and makes the
// campaign, every phase now or one at a time. A waiting phase says when its tasks come.
import { CHROME, SERVER_DIR } from './chromebin.mjs';
import * as FS from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2]);
const DIR = S + '/dk/pbui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5506, APP = `http://127.0.0.1:${PORT}/`, CDP = 9764;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
try { (await import('node:child_process')).execSync(`pkill -f remote-debugging-port=${CDP}`); await sleep(400); } catch {}
FS.rmSync(`${S}/dk/chrome-pbui`, { recursive: true, force: true });
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${S}/dk/chrome-pbui`, '--no-first-run', '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
const srv = spawn('node', ['index.js'], { cwd: SERVER_DIR, env: { ...process.env, SKIP_SETUP: '1', PORT: String(PORT), DATA_DIR: DIR, MAIL_OUTBOX: '1', DATABASE_URL: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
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
  const ev = async (expr) => { const r = await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.result?.exceptionDetails) throw new Error(expr.slice(0, 60) + ': ' + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text)); return r.result?.result?.value; };
  const until = async (expr, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(expr).catch(() => false)) return true; await sleep(100); } return false; };
  const mouse = async (type, x, y) => cmd('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' || type === 'mouseMoved' ? 1 : 0, clickCount: 1 });
  const at = (expr) => ev(`(() => { const e = ${expr}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  return { ev, until, mouse, at, cmd, errors, close: () => ws.close() };
}
let A;
const Q = (sel) => `document.querySelector('#sheet ${sel}')`;
const typeIn = (sel, v) => `(() => { const e = document.querySelector('#sheet ${sel}'); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`;
try {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(APP + 'api/health')).ok) break; } catch {} await sleep(150); }
  const t = Date.now();
  const auth = await (await fetch(APP + 'api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'create', workspace: 'Plays ' + t, name: 'Joshua', email: `j${t}@t.test`, password: 'pw-123456' }) })).json();
  const api = async (m, p, body) => (await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth.token }, body: body ? JSON.stringify(body) : undefined })).json();
  const me = (await api('GET', '/state')).me.memberId;
  A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1500, height: 950, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(auth.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=camps]')`, 15000);
  await A.ev(`document.querySelector('[data-tab=camps]').click(); true`);
  const plusNew = `[...document.querySelectorAll('#camps .camp-h button')].find((b) => b.textContent.includes('New'))`;
  await A.until(`!!${plusNew}`);

  // ---- + New → Campaign offers the playbooks ----
  await A.ev(`${plusNew}.click(); true`);
  await A.until(`!!${Q('.cb-kind[data-kind=campaign]')}`);
  await A.ev(`${Q('.cb-kind[data-kind=campaign]')}.click(); true`);
  ok(await A.until(`document.querySelectorAll('#sheet .pb-pick').length === 2`), 'Campaign offers two playbooks: ' + await A.ev(`[...document.querySelectorAll('#sheet .pb-pick b')].map((x) => x.textContent).join(', ')`));
  await A.ev(`${Q('.pb-pick[data-pb=marketing]')}.click(); true`);
  ok(await A.until(`(document.querySelector('#sheet h2')?.textContent || '').includes('Marketing playbook') && document.querySelectorAll('#sheet .pb-variant').length === 5`), 'Marketing asks what you want more of, with 5 answers');
  ok(await A.ev(`/Pick one/.test(${Q('.pb-outline')}.textContent)`), 'the plan waits for a pick');
  await A.ev(`${Q('.pb-variant[data-variant=customers]')}.click(); true`);
  ok(await A.until(`/Leads needed/.test(${Q('.pb-outline')}?.textContent || '') && document.querySelectorAll('#sheet .pb-phase').length >= 5`, 8000), 'New customers shows the plan: the numbers and its phases');
  await A.ev(`(() => { const set = (k, v) => { const i = document.querySelector('#sheet .pb-qs input[data-key=' + k + ']'); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); }; set('jobs', '12'); set('close', '25'); set('budget', '1500'); return true; })()`);
  ok(await A.until(`/48 at your 25% booking rate/.test(${Q('.pb-numbers')}?.textContent || '')`, 8000), 'changing the numbers works the plan out again: 12 jobs at 25% need 48 leads');
  ok(await A.ev(`/Jobs booked 12/.test(${Q('.pb-targets')}.textContent) && /Owner/.test(${Q('.pb-outline')}.textContent)`), 'with the targets and the seats');
  await A.ev(`${Q('.pb-pace [data-pace=phase]')}.click(); true`);
  ok(await A.ev(`${Q('.pb-pace [data-pace=phase]')}.classList.contains('on')`), 'One phase at a time can be picked');
  await A.ev(`${Q('.primary-btn')}.click(); true`);
  ok(await A.until(`(document.querySelector('#camps .cc-head h1, #camps h1, #camps .cc-name')?.textContent || document.querySelector('#camps').textContent).includes('Marketing: New customers')`, 8000), 'Make the campaign opens it');
  ok(await A.until(`!!document.querySelector('#camps .cc-done-edit')`, 5000), 'in Edit, to name the seats and adjust');
  ok(await A.until(`[...document.querySelectorAll('#camps .cc-row')].some((r) => r.textContent.includes('Write one sentence') && r.textContent.includes('Owner'))`), 'each task says its seat (Owner), not just “A role”');
  ok(await A.ev(`[...document.querySelectorAll('#camps .cc-phase-meta')].some((x) => /tasks once the phase before is done/.test(x.textContent))`), 'a waiting phase says its tasks come once the phase before is done');
  const camp = (await api('GET', '/state')).campaigns.find((x) => x.name === 'Marketing: New customers');
  ok(camp?.playbook?.pace === 'phase', 'made one phase at a time');
  await A.ev(`document.querySelector('#camps .cc-done-edit').click(); true`);
  ok(await A.until(`[...document.querySelectorAll('#camps .cc-rlater')].some((x) => /come once the phase before is done/.test(x.textContent))`, 5000), 'reading it, a waiting phase says its tasks come once the phase before is done');
  ok(A.errors.length === 0, 'no script errors' + (A.errors.length ? ': ' + A.errors.join(' | ') : ''));
} catch (e) { ok(false, 'threw: ' + e.stack); }
A?.close();
chrome.kill();
srv.kill();
if (fails) console.log(srv.log.split('\n').slice(-6).join('\n'));
console.log(fails ? fails + ' failed' : 'all passed');
process.exit(fails ? 1 : 0);
