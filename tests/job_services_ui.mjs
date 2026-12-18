// Services on a job's Work tab (docs/plans/JOBCARD-ROUND.md, Phase A; the owner, 2026-11-29: "when a service is created
// it should show up under the work tab on the job card. Services, with a drop down to choose from what the admins have
// selected"). Dana opens Chen house on its board, goes to Work: Services, with + Add a service. She picks AC tune-up: a
// chip, its steps on the Checklist, its lines on the job. ✕ takes it off: the chip goes, the steps stay. Mo, a member not
// on the job, sees the services but no menu and no ✕.
import * as FS from 'node:fs';
import WebSocket from '../server/node_modules/ws/index.js';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/job_services_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5548, CDP = 9812, APP = `http://127.0.0.1:${PORT}/`;
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: APP.slice(0, -1), DATA_DIR: DIR + '/data', MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1' }, stdio: 'ignore' });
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
try {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(APP + 'api/health')).ok) break; } catch {} await sleep(150); }
  const t = Date.now();
  const post = async (p, b) => (await fetch(APP + 'api' + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json();
  const a = await post('/auth', { mode: 'create', workspace: 'SvcUI ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = async (m, p, b) => { const r = await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + a.token }, body: b ? JSON.stringify(b) : undefined }); return r.json().catch(() => null); };
  const st = await dana('GET', '/state');
  const moA = await post('/auth', { mode: 'join', workspace: 'SvcUI ' + t, code: st.workspace.inviteCode, name: 'Mo Patel', email: `mo${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  await dana('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const p = await dana('POST', '/projects', { template: 'trades', trades: ['hvac'], name: 'HVAC jobs' });
  const tp = p.types.find((x) => x.key === 'trade_hvac');
  const checkF = tp.fields.find((f) => f.type === 'checklist').id, itemsF = tp.fields.find((f) => f.type === 'items').id;
  const labour = (await dana('POST', '/job-items', { name: 'Tune-up labour', price: 12900, unit: 'each' })).item;
  const tune = (await dana('POST', '/services', { name: 'AC tune-up', icon: '❄️', lines: [{ itemId: labour.id, qty: 1 }], checklist: ['Check refrigerant', 'Clean coils'] })).service;
  await dana('POST', '/services', { name: 'Duct sealing', lines: [{ itemId: labour.id, qty: 2 }], checklist: [] });
  const job = await dana('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { [tp.primary]: 'Chen house' } });
  const recNow = async () => (await dana('GET', `/projects/${p.id}/records`)).find((x) => x.id === job.id);
  ok(!!job?.id && !!tune?.id, '(setup) a job, two services');

  const A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.href.startsWith(${JSON.stringify(APP)}) && document.readyState === 'complete'`, 15000);
  const openCard = async (tok) => {
    await A.ev(`localStorage.clear(); localStorage.setItem('column.token', JSON.stringify(${JSON.stringify('TOK')}.replace('TOK', ${JSON.stringify(tok)}))); location.reload(); true`).catch(() => {});
    await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 20000); await sleep(500);
    await A.ev(`(document.querySelector('#side [data-tab=work]') || document.querySelector('[data-tab=work]')).click(); true`);
    await A.until(`!!document.querySelector('#workTabs [data-tab=projects]')`);
    await A.ev(`document.querySelector('#workTabs [data-tab=projects]').click(); true`);
    await A.until(`!!document.querySelector('#projects .bt-all')`, 10000);
    await A.ev(`document.querySelector('#projects .bt-all').click(); true`);
    const card = `[...document.querySelectorAll('#projects .pj-grid .pj-card')].find((c) => /HVAC jobs/.test(c.textContent))`;
    await A.until(`!!${card}`, 10000);
    await A.ev(`${card}.click(); true`);
    await A.until(`[...document.querySelectorAll('#projects .pj-card-r, #projects .pj-open')].some((x) => /Chen house/.test(x.textContent))`, 10000);
    await A.ev(`[...document.querySelectorAll('#projects .pj-card-r, #projects .pj-open')].find((x) => /Chen house/.test(x.textContent)).click(); true`);
    await A.until(`!!document.querySelector('#projects .pj-panel [data-tab=work]')`, 10000);
    await A.ev(`document.querySelector('#projects .pj-panel [data-tab=work]').click(); true`);
    return A.until(`!!document.querySelector('#projects .pj-panel .pj-svcs')`, 10000);
  };
  ok(await openCard(a.token), 'Dana opens Chen house → Work: its services strip (the owner’s job card)');
  // + Add a service opens a menu of the team’s services not on the job yet.
  const menuOpts = async () => { await A.ev(`(document.querySelector('#projects .pj-svcs [data-act=jcw-add-svc]') || document.querySelector('#projects [data-act=jcw-empty-svc]')).click(); true`); await A.until(`document.querySelectorAll('#menu button').length > 0`, 4000); const o = await A.ev(`[...document.querySelectorAll('#menu button')].map((b) => b.textContent).join('|')`); return o; };
  const opts1 = await menuOpts();
  ok(/^❄️ AC tune-up\|🧰 Duct sealing(\|❄️ HVAC [a-z]+)*$/.test(opts1), 'a menu of the team’s services: ' + opts1);
  await A.ev(`[...document.querySelectorAll('#menu button')].find((b) => /AC tune-up/.test(b.textContent)).click(); true`);
  ok(await A.until(`[...document.querySelectorAll('#projects .pj-svcs .jcw-chip')].some((x) => /AC tune-up/.test(x.textContent))`, 8000), 'picking AC tune-up: a tile for it');
  ok(await A.until(`/Check refrigerant/.test(document.querySelector('#projects .pj-panel').textContent) && /Clean coils/.test(document.querySelector('#projects .pj-panel').textContent)`, 8000), 'its steps on the job’s Checklist');
  let x = await recNow();
  ok(JSON.stringify(x.serviceIds) === JSON.stringify([tune.id]) && x.values[itemsF]?.rows?.[0]?.price === 12900, 'the job has it, with its line at the item’s price');
  const opts2 = await menuOpts();
  ok(!/AC tune-up/.test(opts2), 'the menu no longer offers it: ' + opts2);
  await A.cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await A.ev(`document.querySelector('#menu') && (document.querySelector('#menu').classList.add('hidden'), true)`);
  await A.ev(`document.querySelector('#projects .pj-svcs').scrollIntoView(); true`);
  if (process.env.SHOTS) { const r = await A.cmd('Page.captureScreenshot', { format: 'png' }); FS.writeFileSync(process.env.SHOTS + '/job-services.png', Buffer.from(r.result.data, 'base64')); }
  await A.ev(`document.querySelector('#projects .pj-svcs .jcw-chip[data-svc="${tune.id}"] .jcw-chip-x').click(); true`);
  ok(await A.until(`!document.querySelector('#projects .pj-svcs .jcw-chip')`, 8000), '✕ takes it off');
  x = await recNow();
  ok(!x.serviceIds.length && !(x.values[itemsF]?.rows || []).length && !(x.values[checkF]?.items || []).some((i) => i.text === 'Clean coils'), 'its line and its steps go with it (the owner, 2026-11-30: “if no service is selected there should be no checklist”)');
  await dana('POST', `/records/${job.id}/services/${tune.id}`);
  ok(await openCard(moA.token), 'Mo (a member not on the job) opens it → Work');
  ok(await A.until(`[...document.querySelectorAll('#projects .pj-svcs .jcw-chip')].some((x) => /AC tune-up/.test(x.textContent))`, 8000) && await A.ev(`!document.querySelector('#projects .pj-svcs [data-act=jcw-add-svc]') && !document.querySelector('#projects .pj-svcs .jcw-chip-x')`), 'he sees AC tune-up, with no + Service and no ✕');
  ok(A.errors.length === 0, 'no errors on the page' + (A.errors.length ? ': ' + A.errors.join(' | ').slice(0, 300) : ''));
} catch (e) {
  ok(false, 'threw ' + e.stack);
} finally {
  srv.kill(); chrome.kill();
}
console.log(fails ? `${fails} FAILED` : 'job_services_ui: all passed');
process.exit(fails ? 1 : 0);
