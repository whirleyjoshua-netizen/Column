// Calendar → Team (the owner, 2026-11-29: "a drop down menu small right next to views that says 'team' … lets you check
// which members of your team's work you want to see on the same calendar … default should be all … a way for admin to
// be able to focus on one thing at a time"). Rico (owner) opens the Calendar: beside Views is Team. Sam's job visit and
// the task given to Sam are on Rico's day with Sam's name, beside Rico's own task. Only Sam: just Sam's. Sam off: his go.
// Everyone: all back. Their personal plans never show. Mo, a member, has no Team until the team's schedule is on for
// members (Settings → Members' access), as on the Team page.
import * as FS from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/cal_team';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5569, APP = `http://127.0.0.1:${PORT}/`, CDP = 9775;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
try { (await import('node:child_process')).execSync(`pkill -f remote-debugging-port=${CDP}`); await sleep(400); } catch {}
FS.rmSync(`${S}/dk/chrome-cal_team`, { recursive: true, force: true });
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${S}/dk/chrome-cal_team`, '--no-first-run', '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, SKIP_SETUP: '1', PORT: String(PORT), PUBLIC_URL: APP.slice(0, -1), DATA_DIR: DIR, MAIL_OUTBOX: '1', DATABASE_URL: '', RESEND_API_KEY: '', STRIPE_SECRET_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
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
  const ev = async (expr) => { const r = await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.result?.exceptionDetails) throw new Error(expr.slice(0, 80) + ': ' + r.result.exceptionDetails.exception?.description); return r.result?.result?.value; };
  const until = async (expr, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(expr).catch(() => false)) return true; await sleep(100); } return false; };
  const shot = async (name) => { if (!process.env.SHOTS) return; const r = await cmd('Page.captureScreenshot', { format: 'png' }); FS.writeFileSync(`${process.env.SHOTS}/${name}.png`, Buffer.from(r.result.data, 'base64')); };
  return { ev, until, cmd, errors, shot };
}
const api = (tok) => async (m, p, body) => { const r = await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); return r.json().catch(() => null); };
const vis = (sel) => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; })()`;
const rect = (sel) => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height, b: r.bottom, r: r.right }; })()`;
const bar = `[...document.querySelectorAll('#appDock > button')].map((b) => b.dataset.go)`;
const tapGo = (A, g, where = '#appDock') => A.ev(`document.querySelector('${where} [data-go="${g}"]').click(); true`);
const signIn = async (A, tok, mode) => {
  if (mode === 'phone') { await A.cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await A.cmd('Emulation.setTouchEmulationEnabled', { enabled: true }); }
  else await A.cmd('Emulation.setDeviceMetricsOverride', { width: 420, height: 900, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(tok)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && document.querySelectorAll('#appDock > button').length > 0`, 15000);
};
try {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(APP + 'api/health')).ok) break; } catch {} await sleep(150); }
  const t = Date.now();
  const a = await api()('POST', '/auth', { mode: 'create', workspace: 'Calteam ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = api(a.token);
  let st = await rico('GET', '/state');
  const s = await api()('POST', '/auth', { mode: 'join', workspace: 'Calteam ' + t, code: st.workspace.inviteCode, name: 'Sam Reed', email: `sam${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  const m = await api()('POST', '/auth', { mode: 'join', workspace: 'Calteam ' + t, code: st.workspace.inviteCode, name: 'Mo Lane', email: `mo${t}@t.test`, password: 'longenough3', device: 'Mac', deviceId: 'd3' });
  const sam = api(s.token);
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  st = await rico('GET', '/state');
  const samId = st.workspace.members.find((x) => x.name === 'Sam Reed').id;
  const d0 = new Date(); const dayK = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, '0')}-${String(d0.getDate()).padStart(2, '0')}`;
  const p = await rico('POST', '/projects', { template: 'trades', trades: ['cleaning'] });
  const job = await rico('POST', `/projects/${p.id}/records`, { typeId: p.types[0].id, values: { job: 'Burns Home' } });
  const v = await rico('POST', `/records/${job.id}/visits`, { kind: 'Clean', date: dayK, start: 14 * 60 + 30, end: 15 * 60 + 30, memberIds: [samId] });
  await rico('POST', '/tasks', { text: 'TM-SAM order blinds', due: dayK, assigneeId: samId });
  await rico('POST', '/tasks', { text: 'TM-RICO call Lopez', due: dayK });
  await sam('POST', '/entries', { text: 'TM-PRIVATE dentist', date: dayK, start: 9 * 60, end: 10 * 60 });
  ok(!!(v.id || v.visit?.id || v.visits), '(setup) Sam has a visit today, a task, and a private plan');

  const A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  const open = async (tok) => {
    await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(tok)})); localStorage.setItem('column.dayView', JSON.stringify('day')); localStorage.removeItem('column.calTeam'); location.reload(); true`).catch(() => {});
    await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('#side [data-tab=work], [data-tab=work]')`, 15000);
    await sleep(500);
    await A.ev(`(document.querySelector('#side [data-tab=work]') || document.querySelector('[data-tab=work]')).click(); true`);
    return A.until(`!document.querySelector('#day').classList.contains('hidden') && !!document.querySelector('#day .cal-views-btn')`, 10000);
  };
  const day = `document.querySelector('#day').textContent`;
  ok(await open(a.token), 'Rico opens the Calendar (Day)');
  ok(await A.until(`document.querySelector('#day .cal-team-btn')?.textContent.trim().startsWith('Team')`), 'beside Views is Team');
  ok(await A.until(`/Sam · Visit, Burns Home/.test(${day}) && /Sam: TM-SAM order blinds/.test(${day}) && /TM-RICO call Lopez/.test(${day})`, 10000), 'everyone by default: Sam’s visit and Sam’s task, with his name, beside Rico’s own');
  ok(await A.ev(`!/TM-PRIVATE/.test(${day})`), 'Sam’s own plans stay his');
  await A.ev(`document.querySelector('#day .cal-team-btn').click(); true`);
  ok(await A.until(`!document.querySelector('#day .cal-team-menu').hidden && [...document.querySelectorAll('#day .cal-team-menu .cal-tm-pick > span:last-child')].map((x) => x.textContent).join('|') === 'Rico Vega (you)|Sam Reed|Mo Lane'`), 'its menu: Rico (you), Sam, Mo, each ticked');
  ok(await A.ev(`document.querySelector('#day .cal-views-menu:not(.cal-team-menu)').hidden`), 'Views stays closed');
  await A.ev(`[...document.querySelectorAll('#day .cal-tm-row')].find((r) => /Sam Reed/.test(r.textContent)).querySelector('.cal-tm-only').click(); true`);
  ok(await A.until(`/Sam: TM-SAM order blinds/.test(${day}) && !/TM-RICO call Lopez/.test(${day}) && /Team · 1/.test(document.querySelector('#day .cal-team-btn').textContent)`), 'Only Sam: just Sam’s work (Team · 1)');
  await A.ev(`document.querySelector('#day .cal-tm-row input[data-member="${samId}"]').click(); true`);
  ok(await A.until(`!/Sam ·|Sam:/.test(${day})`), 'Sam unticked too: his are gone');
  await A.ev(`document.querySelector('#day .cal-tm-all').click(); true`);
  ok(await A.until(`/Sam · Visit, Burns Home/.test(${day}) && /TM-RICO call Lopez/.test(${day})`), 'Everyone: all back');
  // Month: Sam's on it too.
  await A.ev(`document.querySelector('#day .day-modes [data-view=month]').click(); true`);
  ok(await A.until(`[...document.querySelectorAll('#day .mo-cell.today button')].some((b) => /Sam · Visit/.test(b.textContent) || /Sam: TM-SAM/.test(b.textContent))`), 'Month shows Sam’s work on today too');
  // Views still work on them: Job visits off hides his visit.
  await A.ev(`document.querySelector('#day .day-modes [data-view=day]').click(); true`);
  await A.ev(`document.querySelector('#day .cal-views-btn').click(); true`);
  await A.ev(`document.querySelector('#day .cal-views-menu input[data-layer=visits]').click(); true`);
  ok(await A.until(`!/Sam · Visit/.test(${day}) && /Sam: TM-SAM/.test(${day})`), 'Views → Job visits off: his visit goes, his task stays');
  await A.ev(`document.querySelector('#day .cal-views-menu input[data-layer=visits]').click(); true`);

  // Mo, a member: no Team until the team's schedule is on for members.
  ok(await open(m.token), 'Mo opens the Calendar');
  ok(await A.ev(`!document.querySelector('#day .cal-team-btn') && !/Sam ·|Sam:/.test(${day})`), 'Mo has no Team, and no one else’s work');
  await rico('PATCH', '/workspace', { memberAccess: { teamSchedule: true } });
  ok(await open(m.token) && await A.until(`!!document.querySelector('#day .cal-team-btn')`), 'with the team’s schedule on for members, Mo has Team too');
  ok(A.errors.length === 0, 'no errors on the page' + (A.errors.length ? ': ' + A.errors.join(' | ').slice(0, 300) : ''));
} catch (e) {
  ok(false, 'threw ' + e.stack);
} finally {
  srv.kill(); chrome.kill();
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
