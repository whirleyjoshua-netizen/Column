// Jobs → Map in the app (the owner, 2026-11-29): a sub-tab of Jobs for everyone who has Jobs; Today shows today's jobs
// on the map and in a list beside it with their client, time and who's on them; Week shows the week by day; tapping a
// person shows only theirs; tapping a row opens its pin, and Open opens the job. A member gets it with the Map tool off
// for members.
import * as FS from 'node:fs';
import http from 'node:http';
import WebSocket from '../server/node_modules/ws/index.js';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/jobs_map_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5497, M_PORT = 5498, CDP = 9763, APP = `http://127.0.0.1:${PORT}/`;
// A stand-in Mapbox: an address's longitude is its first number.
const fake = http.createServer((req, res) => {
  const n = Number((String(new URL(req.url, 'http://x').searchParams.get('q') || '').match(/\d+/) || [])[0]);
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ features: n ? [{ geometry: { coordinates: [-112 + n / 1000, 33.4 + n / 2000] } }] : [] }));
});
await new Promise((r) => fake.listen(M_PORT, '127.0.0.1', r));
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: APP.slice(0, -1), DATA_DIR: DIR + '/data', MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1', MAPBOX_API: `http://127.0.0.1:${M_PORT}`, MAPBOX_TOKEN: 'tok' }, stdio: 'ignore' });
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${DIR}/chrome`, '--no-first-run', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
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
  const api = (tok) => async (m, p, body) => { const r = await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); return r.json().catch(() => null); };
  const a = await api()('POST', '/auth', { mode: 'create', workspace: 'JM ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = api(a.token);
  let st = await rico('GET', '/state');
  const b = await api()('POST', '/auth', { mode: 'join', workspace: 'JM ' + t, code: st.workspace.inviteCode, name: 'Sam Reed', email: `sam${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  await api()('POST', '/auth', { mode: 'join', workspace: 'JM ' + t, code: st.workspace.inviteCode, name: 'Mia Cruz', email: `mia${t}@t.test`, password: 'longenough3', device: 'Mac', deviceId: 'd3' });
  st = await rico('GET', '/state');
  const samId = st.workspace.members.find((m) => m.name === 'Sam Reed').id, miaId = st.workspace.members.find((m) => m.name === 'Mia Cruz').id;
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true, map: true }, memberAccess: { map: false } });
  const tz = st.workspace.tz || 'UTC';
  const dayOf = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
  const today = dayOf(Date.now());
  // A day later this week, so Week has two days (Saturday: the day before).
  const dow = new Date(today + 'T12:00:00Z').getUTCDay();
  const other = dayOf(Date.now() + (dow === 6 ? -1 : 1) * 86400000);
  const p = await rico('POST', '/projects', { template: 'trades', trades: ['cleaning'] });
  const tp = p.types[0];
  const dana = await rico('POST', '/contacts', { name: 'Dana Ruiz', email: 'dana@x.test', address: '100 Client Way' });
  const danaId = dana.id ?? dana.contact?.id;
  const rec = (values) => rico('POST', `/projects/${p.id}/records`, { typeId: tp.id, values });
  const j1 = await rec({ job: 'Ruiz deep clean', customer: danaId });
  await rico('POST', `/records/${j1.id}/visits`, { kind: 'Cleaning', date: today, start: 540, end: 600, memberIds: [samId] });
  const j2 = await rec({ job: 'Office windows', address: '300 Glass St' });
  await rico('POST', `/records/${j2.id}/visits`, { kind: 'Service', date: today, start: 780, end: 840, memberIds: [miaId] });
  const j3 = await rec({ job: 'Garage haul', address: '500 Haul Rd' });
  await rico('POST', `/records/${j3.id}/visits`, { kind: 'Service', date: other, start: 600, end: 660, memberIds: [samId, miaId] });

  const A = await tab(APP);
  await A.until(`location.href.startsWith(${JSON.stringify(APP)}) && document.readyState === 'complete'`, 15000);
  await A.ev(`localStorage.setItem('column.token', ${JSON.stringify(JSON.stringify(a.token))}); location.reload(); true`);
  await A.until(`!!document.querySelector('#workTabs [data-tab=jobs]')`, 15000);
  await A.ev(`document.querySelector('#workTabs [data-tab=jobs]').click(); true`);
  ok(await A.until(`!!document.querySelector('#tool [data-jb=map]')`), 'Jobs has a Map sub-tab');
  await A.tap(TOOL('[data-jb=map]'));
  ok(await A.until(`!!document.querySelector('#tool .jm-map.leaflet-container')`, 15000), 'it opens a map');
  ok(await A.until(`document.querySelector('#tool [data-mv=today]')?.classList.contains('on') && document.querySelectorAll('#tool .jm-job').length === 2`), 'Today: today’s two jobs in the list');
  const row = (id) => `document.querySelector('#tool .jm-job[data-job="${id}"]')`;
  ok(await A.ev(`(() => { const r = ${row(j1.id)}?.textContent || ''; return /Ruiz deep clean/.test(r) && /Dana Ruiz/.test(r) && /100 Client Way/.test(r) && /Sam Reed/.test(r) && /9(:00)?\s*am/i.test(r) && /Cleaning/.test(r); })()`), 'a row: the job, its client, address, time and kind, and who’s on it: ' + await A.ev(`${row(j1.id)}?.textContent`));
  ok(!!(await A.ev(`${row(j2.id)}?.textContent.includes('Mia Cruz')`)) && !(await A.ev(`!!${row(j3.id)}`)), 'Mia’s job today too; the other day’s job isn’t');
  ok(await A.until(`document.querySelectorAll('#tool .jm-map path.leaflet-interactive').length === 2`), 'two pins on the map');
  ok(await A.ev(`(() => { const r = [...document.querySelectorAll('#tool .jm-job')].map((x) => x.dataset.job); return r.join() === ${JSON.stringify([j1.id, j2.id].join())}; })()`), 'in time order (9:00 before 1:00)');
  // Who: Sam's only.
  ok(await A.ev(`!!document.querySelector('#tool .jm-legend [data-who="${samId}"]') && !!document.querySelector('#tool .jm-legend [data-who="${miaId}"]')`), 'the people on today’s jobs, to pick from');
  await A.tap(TOOL(`.jm-legend [data-who="${samId}"]`));
  ok(await A.until(`document.querySelectorAll('#tool .jm-job').length === 1 && !!${row(j1.id)} && document.querySelectorAll('#tool .jm-map path.leaflet-interactive').length === 1`), 'tapping Sam shows only his job, on the map and in the list');
  await A.tap(TOOL(`.jm-legend [data-who=all]`));
  ok(await A.until(`document.querySelectorAll('#tool .jm-job').length === 2`), 'Everyone shows both again');
  // Week.
  await A.tap(TOOL('[data-mv=week]'));
  ok(await A.until(`document.querySelectorAll('#tool .jm-job').length === 3 && document.querySelectorAll('#tool .jm-day').length === 2`), 'Week: all three jobs under two days');
  ok(await A.ev(`(${row(j3.id)}?.textContent || '').includes('Sam Reed, Mia Cruz')`), 'a visit with two people lists both');
  // By date: the other day.
  await A.tap(TOOL('[data-mv=day]'));
  await A.pick(TOOL('[data-field=map-day]'), other);
  ok(await A.until(`document.querySelectorAll('#tool .jm-job').length === 1 && !!${row(j3.id)}`), 'Day, picked: that day’s job only');
  await A.tap(TOOL('[data-mv=today]'));
  ok(await A.until(`document.querySelectorAll('#tool .jm-job').length === 2`), 'back to Today');
  // A row opens its pin; Open opens the job.
  await A.tap(TOOL(`.jm-job[data-job="${j2.id}"] .jm-top`));
  ok(await A.until(`!!document.querySelector('#tool .leaflet-popup .jm-pop[data-point="${j2.id}"]')`), 'tapping a row opens its pin’s details on the map');
  ok(await A.ev(`(document.querySelector('#tool .leaflet-popup .jm-pop')?.textContent || '').includes('Mia Cruz')`), 'and they say who’s on it');
  await A.tap(`document.querySelector('#tool .leaflet-popup [data-act=open-job]')`);
  ok(await A.until(`(document.querySelector('#projects')?.textContent || '').includes('Office windows')`, 10000), 'Open the job opens it');

  // A member, with the Map tool off for members.
  const B = await tab(APP);
  await B.until(`location.href.startsWith(${JSON.stringify(APP)}) && document.readyState === 'complete'`, 15000);
  await B.ev(`localStorage.setItem('column.token', ${JSON.stringify(JSON.stringify(b.token))}); location.reload(); true`);
  await B.until(`!!document.querySelector('#workTabs [data-tab=jobs]')`, 15000);
  await B.ev(`document.querySelector('#workTabs [data-tab=jobs]').click(); true`);
  await B.tap(TOOL('[data-jb=map]'));
  ok(await B.until(`document.querySelectorAll('#tool .jm-job').length >= 1 && !!document.querySelector('#tool .jm-job[data-job="${j1.id}"]')`, 15000), 'Sam gets Jobs → Map with the Map off for members');
  ok(!A.errors.length && !B.errors.length, 'no errors on either page: ' + [...A.errors, ...B.errors].join(' | ').slice(0, 300));
} catch (e) {
  ok(false, 'threw: ' + (e.stack || e));
}
srv.kill(); chrome.kill(); fake.close();
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
