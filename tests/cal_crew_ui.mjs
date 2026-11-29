// Calendar → Crew → Day, the dispatch board (the owner, 2026-11-29: "allow the dragging and extending the tiles to
// represent the time desired … auto fill the information in the card so that the card doesnt pop up when you drag a job
// onto the schedule … add the map view under the schedule (optionally) … correlate to the chart as far as members and
// time and time duration"). Rico (owner) opens Crew → Day at full size: a lane for each person with their visits as
// solid tiles in their colour, sized to their time, and To schedule beside it. He drags Sam's 9:00 visit to 11:00:
// it's at 11:00. He pulls its right edge out an hour: it ends an hour later. He drags it onto Mia's lane: it's Mia's.
// He drags a job from To schedule onto Sam's lane at 2:00 pm: it's booked there, an hour, with no sheet, and Undo takes
// it back. Show map: the map under the board, Sam's and Mia's stops numbered in their colours; hovering a tile lights
// its stop. A tap on a tile opens the job.
import * as FS from 'node:fs';
import http from 'node:http';
import WebSocket from '../server/node_modules/ws/index.js';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/cal_crew_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5590, M_PORT = 5592, CDP = 9776, APP = `http://127.0.0.1:${PORT}/`;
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
  const a = await post('/auth', { mode: 'create', workspace: 'Crew ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = async (m, p, b) => { const r = await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + a.token }, body: b ? JSON.stringify(b) : undefined }); return r.json().catch(() => null); };
  let st = await rico('GET', '/state');
  await post('/auth', { mode: 'join', workspace: 'Crew ' + t, code: st.workspace.inviteCode, name: 'Sam Reed', email: `sam${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  await post('/auth', { mode: 'join', workspace: 'Crew ' + t, code: st.workspace.inviteCode, name: 'Mia Cole', email: `mia${t}@t.test`, password: 'longenough3', device: 'Mac', deviceId: 'd3' });
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  st = await rico('GET', '/state');
  const samId = st.workspace.members.find((x) => x.name === 'Sam Reed').id, miaId = st.workspace.members.find((x) => x.name === 'Mia Cole').id;
  const d0 = new Date(); const today = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, '0')}-${String(d0.getDate()).padStart(2, '0')}`;
  const p = await rico('POST', '/projects', { template: 'trades', trades: ['cleaning'] });
  const tp = p.types[0];
  const rec = (values) => rico('POST', `/projects/${p.id}/records`, { typeId: tp.id, values });
  const j1 = await rec({ job: 'Burns Home', address: '120 Main St' });
  await rico('POST', `/records/${j1.id}/visits`, { kind: 'Cleaning', date: today, start: 540, end: 600, memberIds: [samId] });
  const j2 = await rec({ job: 'Office windows', address: '300 Glass St' });
  await rico('POST', `/records/${j2.id}/visits`, { kind: 'Service', date: today, start: 780, end: 840, memberIds: [miaId] });
  const dana = await rico('POST', '/contacts', { name: 'Dana Ruiz', email: 'dana@x.test', address: '500 Client Way' });
  const j3 = await rec({ job: 'Ruiz deep clean', customer: dana.id ?? dana.contact?.id, address: '500 Client Way' });
  const visitsOf = async (id) => ((await rico('GET', `/projects/${p.id}/records`)) || []).find((x) => x.id === id);
  const sched = async () => rico('GET', '/schedule?date=' + today);

  const A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.href.startsWith(${JSON.stringify(APP)}) && document.readyState === 'complete'`, 15000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(a.token)})); localStorage.setItem('column.dayView', JSON.stringify('crew')); localStorage.setItem('column.jbSched', JSON.stringify('day')); localStorage.removeItem('column.crewMap'); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 20000); await sleep(600);
  await A.ev(`(document.querySelector('#side [data-tab=work]') || document.querySelector('[data-tab=work]')).click(); true`);
  await A.until(`!!document.querySelector('#day .day-modes [data-view=crew]')`);
  await A.ev(`document.querySelector('#day .day-modes [data-view=crew]').click(); true`);
  await A.ev(`document.querySelector('#day .crew-seg [data-sched=day]')?.click(); true`);
  ok(await A.until(`document.querySelectorAll('#day .cb .cb-row[data-person]').length === 3`, 15000), 'Crew → Day is a lane for each person (Rico, Sam, Mia)');
  const tileOf = (sel) => `document.querySelector('#day .cb-row[data-person="${samId}"] .cb-tile') ${sel}`;
  ok(await A.until(`!!document.querySelector('#day .cb-row[data-person="${samId}"] .cb-tile') && /Burns Home/.test(document.querySelector('#day .cb-row[data-person="${samId}"] .cb-tile').textContent) && /To schedule · 1/.test(document.querySelector('#day .cb-side').textContent) && /Ruiz deep clean/.test(document.querySelector('#day .cb-side').textContent)`), 'Sam’s visit is a tile in his lane; Ruiz deep clean is To schedule');
  ok(await A.ev(`(() => { const s = getComputedStyle(document.querySelector('#day .cb-row[data-person="${samId}"] .cb-tile')), m = getComputedStyle(document.querySelector('#day .cb-row[data-person="${miaId}"] .cb-tile')); return parseFloat(s.borderTopLeftRadius) >= 10 && s.boxShadow !== 'none' && s.getPropertyValue('--orb').trim() !== m.getPropertyValue('--orb').trim(); })()`), 'tiles are rounded and raised, each person in their own colour');
  if (process.env.SHOTS) { const r = await A.cmd('Page.captureScreenshot', { format: 'png' }); FS.writeFileSync(process.env.SHOTS + '/crew-board.png', Buffer.from(r.result.data, 'base64')); }

  // Pointer drags, as a mouse does them.
  const mouse = async (type, x, y) => A.cmd('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const dragBy = async (fromX, fromY, toX, toY) => {
    await A.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: fromX, y: fromY, buttons: 0 });
    await mouse('mousePressed', fromX, fromY);
    for (let i = 1; i <= 8; i++) await mouse('mouseMoved', fromX + ((toX - fromX) * i) / 8, fromY + ((toY - fromY) * i) / 8);
    await mouse('mouseReleased', toX, toY);
    await sleep(300);
  };
  const box = (expr) => A.ev(`(() => { const e = ${expr}; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; })()`);
  const lane = async (id) => box(`document.querySelector('#day .cb-lane[data-person="${id}"]')`);
  const minX = (L, m, H0, H1) => L.l + ((m - H0 * 60) / ((H1 - H0) * 60)) * L.w;
  // The board's hours: read from its head.
  const hrs = await A.ev(`[...document.querySelectorAll('#day .cb-hours span')].map((s) => s.textContent)`);
  const H0 = 7, H1 = 7 + hrs.length - 1;
  let T = await box(`document.querySelector('#day .cb-row[data-person="${samId}"] .cb-tile')`);
  let L = await lane(samId);
  // Move: 9:00 → 11:00 (grabbed 10px in from its left edge).
  await dragBy(T.l + 10, T.t + T.h / 2, minX(L, 660, H0, H1) + 10, T.t + T.h / 2);
  let v = (await sched()).visits.find((x) => x.recordId === j1.id);
  ok(await A.until(`/11am – 12pm/.test(document.querySelector('#day .cb-row[data-person="${samId}"] .cb-tile')?.textContent || '')`) && v.start === 660 && v.end === 720, 'dragged along Sam’s lane: it’s at 11:00 now, still an hour (' + v.start + '–' + v.end + ')');
  // Resize: pull the right edge out an hour.
  T = await box(`document.querySelector('#day .cb-row[data-person="${samId}"] .cb-tile')`);
  L = await lane(samId);
  await dragBy(T.l + T.w - 3, T.t + T.h / 2, minX(L, 780, H0, H1), T.t + T.h / 2);
  v = (await sched()).visits.find((x) => x.recordId === j1.id);
  ok(v.start === 660 && v.end === 780, 'its right edge pulled out: 11:00–1:00, two hours (' + v.start + '–' + v.end + ')');
  // Onto Mia's lane.
  T = await box(`document.querySelector('#day .cb-row[data-person="${samId}"] .cb-tile')`);
  const M = await lane(miaId);
  await dragBy(T.l + 10, T.t + T.h / 2, T.l + 10, M.t + M.h / 2);
  v = (await sched()).visits.find((x) => x.recordId === j1.id);
  ok(v.memberIds.join() === miaId && v.start === 660, 'dragged onto Mia’s lane: it’s Mia’s now, same time');
  ok(await A.until(`!document.querySelector('#day .cb-row[data-person="${samId}"] .cb-tile') && document.querySelectorAll('#day .cb-row[data-person="${miaId}"] .cb-tile').length === 2`), 'the board shows it in Mia’s lane');

  // Book a job from To schedule onto Sam at 2:00 pm: no sheet.
  const J = await box(`document.querySelector('#day .cb-job[data-record="${j3.id}"]')`);
  L = await lane(samId);
  await dragBy(J.l + 16, J.t + J.h / 2, minX(L, 840, H0, H1) + 16, L.t + L.h / 2);
  ok(await A.until(`[...document.querySelectorAll('#day .cb-row[data-person="${samId}"] .cb-tile')].some((x) => /Ruiz deep clean/.test(x.textContent) && /2pm – 3pm/.test(x.textContent))`, 8000), 'dropped on Sam at 2:00 pm: booked there');
  ok(await A.ev(`!document.querySelector('#sheet:not(.hidden)')`), 'no sheet popped up');
  v = (await sched()).visits.find((x) => x.recordId === j3.id);
  ok(v && v.start === 840 && v.end === 900 && v.memberIds.join() === samId, 'a real visit: 2:00–3:00, Sam');
  const undo = `[...document.querySelectorAll('.toast')].find((x) => /^Booked Ruiz deep clean/.test(x.textContent))?.querySelector('button')`;
  ok(await A.until(`${undo}?.textContent === 'Undo'`), 'with Undo');
  await A.ev(`${undo}.click(); true`);
  ok(await A.until(`![...document.querySelectorAll('#day .cb-tile')].some((x) => /Ruiz deep clean/.test(x.textContent))`, 8000) && !(await sched()).visits.some((x) => x.recordId === j3.id), 'Undo: the booking is gone');
  const crewF = tp.fields.find((f) => f.key === 'crew'), stF = tp.fields.find((f) => f.key === 'status');
  await sleep(500);
  const j3now = await visitsOf(j3.id);
  ok((!crewF || !j3now.values[crewF.id]) && (!stF || j3now.values[stF.id] === j3.values[stF.id]), 'and the job is as it was: no crew, its stage back');

  // The map under the board.
  await A.ev(`document.querySelector('#day .cb-map-btn').click(); true`);
  ok(await A.until(`!!document.querySelector('#day .cb-map .leaflet-container, #day .cb-map.leaflet-container') && document.querySelectorAll('#day .cb-map .cb-pin').length === 2`, 15000), 'Show map: the map under the board, with the day’s two stops (' + await A.ev(`document.querySelectorAll('#day .cb-map .cb-pin').length`) + ')');
  ok(await A.ev(`[...document.querySelectorAll('#day .cb-map .cb-pin span')].map((x) => x.textContent).sort().join() === '1,2'`), 'Mia’s stops numbered 1 and 2, in time order');
  T = await box(`[...document.querySelectorAll('#day .cb-tile')].find((x) => /Burns Home/.test(x.textContent))`);
  await A.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: T.l + T.w / 2, y: T.t + T.h / 2, buttons: 0 });
  ok(await A.until(`!!document.querySelector('#day .cb-map .cb-pin.on[data-record="${j1.id}"]')`), 'hovering Burns Home’s tile lights its stop on the map');
  if (process.env.SHOTS) { const r = await A.cmd('Page.captureScreenshot', { format: 'png' }); FS.writeFileSync(process.env.SHOTS + '/crew-map.png', Buffer.from(r.result.data, 'base64')); }
  // A tap opens the job.
  T = await box(`[...document.querySelectorAll('#day .cb-tile')].find((x) => /Office windows/.test(x.textContent))`);
  await A.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: T.l + T.w / 2, y: T.t + T.h / 2, buttons: 0 });
  await mouse('mousePressed', T.l + T.w / 2, T.t + T.h / 2); await mouse('mouseReleased', T.l + T.w / 2, T.t + T.h / 2);
  ok(await A.until(`/Office windows/.test(document.querySelector('#projects:not(.hidden), .pj-panel, #sheet:not(.hidden), #tool')?.textContent || '')`, 8000), 'a tap on a tile opens its job');
  ok(A.errors.length === 0, 'no errors on the page' + (A.errors.length ? ': ' + A.errors.join(' | ').slice(0, 300) : ''));
} catch (e) {
  ok(false, 'threw ' + e.stack);
} finally {
  srv.kill(); chrome.kill(); fake.close();
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
