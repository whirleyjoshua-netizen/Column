// Calendar, and To-do in Home (the owner, 2026-11-28: "the calender part of task: month day and week should be broken
// off and made into its own tab in workspace which is calendar … the task tab … is more like a to-do list … it should
// live in the home tab as a sub tab"; built-in layers first). Workspace's first tab is Calendar (Month, Week, Day), with
// switches for what's on it: your plans, your job visits, linked calendars (Google, Apple), to-dos, campaign and job
// steps, money (bills). Home has two sub-tabs, Today (the cards) and To-do (the list), and a To-do card on Today.
import * as FS from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/calendar';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5530, APP = `http://127.0.0.1:${PORT}/`, CDP = 9800;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
try { (await import('node:child_process')).execSync(`pkill -f remote-debugging-port=${CDP}`); await sleep(400); } catch {}
FS.rmSync(`${S}/dk/chrome-calendar`, { recursive: true, force: true });
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${S}/dk/chrome-calendar`, '--no-first-run', '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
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
  const a = await api()('POST', '/auth', { mode: 'create', workspace: 'Calline ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = api(a.token);
  let st = await rico('GET', '/state');
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, camps: true, bills: true } });
  const d0 = new Date(); const dayK = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, '0')}-${String(d0.getDate()).padStart(2, '0')}`;
  await rico('POST', '/entries', { text: 'CAL-PLAN gym', date: dayK, start: 18 * 60, end: 19 * 60 });
  await rico('POST', '/tasks', { text: 'CAL-TODO buy tape', due: dayK });
  const camp = await rico('POST', '/campaigns', { name: 'Spring push' });
  const goal = await rico('POST', '/goals', { campaignId: camp.id, title: 'Flyers', kind: 'tasks' });
  await rico('POST', '/tasks', { goalId: goal.id, text: 'CAL-STEP post flyers', due: dayK });
  await rico('POST', '/bills', { name: 'CAL-BILL van insurance', amount: 120, due: dayK, scope: 'business' });

  // ----- full size -----
  let A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(a.token)})); localStorage.setItem('column.dayView', JSON.stringify('day')); location.reload(); true`).catch(() => {});
  ok(await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('#home .home-grid')`, 15000), 'Rico is in, on Home');
  // Home: Today and To-do.
  ok(await A.until(`[...document.querySelectorAll('#home .home-subs button')].map((b) => b.dataset.sub + ':' + b.textContent.trim()).join('|') === 'today:Today|todo:To-do'`), 'Home has two sub-tabs: Today and To-do');
  ok(await A.ev(`document.querySelector('#home .home-subs [data-sub=today]').classList.contains('on')`), 'Today is the one showing');
  ok(await A.until(`/CAL-TODO buy tape/.test(document.querySelector('#home .home-card.todo')?.textContent || '')`), 'Today has a To-do card with what is due');
  await A.shot('cal-desk-home');
  await A.ev(`document.querySelector('#home .home-subs [data-sub=todo]').click(); true`);
  ok(await A.until(`!document.querySelector('#day').classList.contains('hidden') && /CAL-TODO buy tape/.test(document.querySelector('#day .day-scroll').textContent)`), 'To-do shows the to-do list');
  ok(await A.ev(`document.querySelector('#day .home-subs [data-sub=todo]')?.classList.contains('on') && !document.querySelector('#day .day-modes:not(.hidden)')`), 'the list has Home’s sub-tabs, not the calendar’s views');
  ok(await A.ev(`!!document.querySelector('#side [data-tab=home].on, #side .home-btn.on, #homeBtn.on, [data-tab=home].on') && !document.querySelector('[data-tab=day].on')`), 'Home stays lit on To-do, Calendar doesn’t');
  await A.ev(`document.querySelector('#day .home-subs [data-sub=today]').click(); true`);
  ok(await A.until(`!document.querySelector('#home').classList.contains('hidden') && document.querySelector('#day').classList.contains('hidden')`), 'Today goes back to the cards');

  // Calendar.
  await A.ev(`(document.querySelector('#side [data-tab=work]') || document.querySelector('[data-tab=work]')).click(); true`);
  ok(await A.until(`!document.querySelector('#day').classList.contains('hidden') && document.querySelector('#workTabs [data-tab=day]')?.textContent.trim() === 'Calendar'`), 'Workspace opens on Calendar (its first tab)');
  ok(await A.ev(`[...document.querySelectorAll('#day .day-modes button:not(.hidden)')].map((b) => b.textContent).join('|') === 'Month|Week|Day'`), 'Calendar’s views are Month, Week and Day (the list is in Home)');
  ok(await A.ev(`!document.querySelector('#day .home-subs')`), 'Calendar has no Home sub-tabs');
  const layers = `[...document.querySelectorAll('#day .cal-layers [data-layer]')].map((b) => b.dataset.layer + (b.getAttribute('aria-pressed') === 'true' ? '+' : '-')).join(' ')`;
  ok(await A.until(`(${layers}) === 'plans+ visits+ linked+ todo+ work+ money-'`), 'Show: plans, visits, linked calendars, to-dos and steps on; money off: ' + await A.ev(layers));
  await A.ev(`document.querySelector('#day .day-modes [data-view=day]').click(); true`);
  const txt = `document.querySelector('#day .day-scroll').textContent`;
  ok(await A.until(`/CAL-PLAN gym/.test(${txt}) && /CAL-TODO buy tape/.test(${txt}) && /CAL-STEP post flyers/.test(${txt})`), 'today’s plan, to-do and campaign step are on the day');
  ok(!(await A.ev(`/CAL-BILL/.test(${txt})`)), 'the bill isn’t (money is off)');
  await A.ev(`document.querySelector('#day .cal-layers [data-layer=money]').click(); true`);
  ok(await A.until(`/CAL-BILL van insurance/.test(${txt})`), 'Money on: the bill shows');
  await A.shot('cal-desk-day');
  await A.ev(`document.querySelector('#day .cal-layers [data-layer=todo]').click(); true`);
  ok(await A.until(`!/CAL-TODO/.test(${txt}) && /CAL-STEP/.test(${txt})`), 'To-dos off: the to-do goes, the campaign step stays');
  await A.ev(`document.querySelector('#day .cal-layers [data-layer=plans]').click(); true`);
  ok(await A.until(`!/CAL-PLAN/.test(${txt})`), 'Plans off: the plan goes');
  await A.ev(`document.querySelector('#day .day-modes [data-view=week]').click(); true`);
  ok(await A.until(`/CAL-BILL/.test(${txt}) && /CAL-STEP/.test(${txt}) && !/CAL-TODO/.test(${txt}) && !/CAL-PLAN/.test(${txt})`), 'the week follows the same switches');
  await A.shot('cal-desk-week');
  await A.ev(`document.querySelector('#day .day-modes [data-view=month]').click(); true`);
  ok(await A.until(`/CAL-BILL/.test(${txt}) && /CAL-STEP/.test(${txt}) && !/CAL-TODO/.test(${txt}) && !/CAL-PLAN/.test(${txt})`), 'and so does the month');
  await A.ev(`location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden')`, 15000);
  await A.ev(`(document.querySelector('#side [data-tab=work]') || document.querySelector('[data-tab=work]')).click(); true`);
  ok(await A.until(`(${layers}) === 'plans- visits+ linked+ todo- work+ money+'`), 'this device remembers the switches: ' + await A.ev(layers).catch(() => ''));
  // Back to the defaults for the phone.
  await A.ev(`localStorage.removeItem('column.calLayers'); true`);
  ok(A.errors.length === 0, 'no errors: ' + A.errors.slice(0, 3).join(' | '));

  // ----- a phone -----
  A = await tab(APP);
  await signIn(A, a.token, 'phone');
  ok(await A.until(`(${bar}).join() === 'go:home,tab:day,go:new,tool:chat,go:more' || (${bar}).join() === 'go:home,tab:day,go:new,tab:contacts,go:more'`), 'the tab bar: ' + await A.ev(`(${bar}).join()`));
  ok(await A.ev(`document.querySelector('#appDock [data-go="tab:day"]').textContent.trim() === 'Calendar'`), 'its second tab is Calendar');
  ok(await A.until(`!!document.querySelector('#home .home-subs [data-sub=todo]')`), 'Home has To-do on a phone too');
  await sleep(500); await A.shot('cal-phone-home');
  await tapGo(A, 'go:new');
  ok(await A.until(`[...document.querySelectorAll('#sheet [data-new]')].some((b) => b.dataset.new === 'task' && /to-do/i.test(b.textContent))`), '+ offers a to-do');
  await A.ev(`document.querySelector('#sheet [data-new=task]').click(); true`);
  await A.until(`!!document.querySelector('#sheet input[name=tasktext]')`);
  await A.ev(`(() => { const i = document.querySelector('#sheet input[name=tasktext]'); i.value = 'CAL-PHONE call Dana'; i.dispatchEvent(new Event('input')); document.querySelector('#sheet .btns .primary-btn').click(); return true; })()`);
  await A.ev(`document.querySelector('#home .home-subs [data-sub=todo]')?.click(); true`);
  ok(await A.until(`/CAL-PHONE call Dana/.test(document.querySelector('#day .day-scroll')?.textContent || '')`), 'the new to-do is on the To-do list');
  await sleep(500); await A.shot('cal-phone-todo');
  ok(await A.ev(`document.querySelector('#appDock [data-go="go:home"]').classList.contains('on') && !document.querySelector('#appDock [data-go="tab:day"]').classList.contains('on')`), 'To-do lights Home in the tab bar');
  await tapGo(A, 'go:more');
  ok(await A.until(`!!document.querySelector('#menuPage [data-go="go:todo"]') && !!document.querySelector('#menuPage [data-go="tab:day"]')`), 'More lists To-do and Calendar');
  ok(await A.ev(`/Calendar/.test(document.querySelector('#menuPage [data-go="tab:day"]').textContent) && /To-do/.test(document.querySelector('#menuPage [data-go="go:todo"]').textContent)`), 'by those names');
  await A.ev(`document.querySelector('#menuPage [data-go="go:todo"]').click(); true`);
  ok(await A.until(`!document.querySelector('#day').classList.contains('hidden') && !!document.querySelector('#day .home-subs [data-sub=todo].on')`), 'More → To-do opens the list');
  await tapGo(A, 'tab:day'); await sleep(800); await A.shot('cal-phone-cal');
  ok(A.errors.length === 0, 'no errors: ' + A.errors.slice(0, 3).join(' | '));

  // ----- step 2: Crew, everyone's visits (what was Jobs → Schedule) -----
  const t2 = Date.now();
  const b = await api()('POST', '/auth', { mode: 'create', workspace: 'Crewline ' + t2, name: 'Ada Crew', email: `ada${t2}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd3' });
  const ada = api(b.token);
  let st2 = await ada('GET', '/state');
  await ada('PATCH', '/workspace', { tools: { ...st2.workspace.tools, projects: true } });
  await api()('POST', '/auth', { mode: 'join', workspace: st2.workspace.name, code: st2.workspace.inviteCode, name: 'Sam Field', email: `sam${t2}@t.test`, password: 'longenough2', device: 'iPhone', deviceId: 'd4' });
  st2 = await ada('GET', '/state');
  const samId = st2.workspace.members.find((m) => m.name === 'Sam Field').id;
  const pj = await ada('POST', '/projects', { template: 'trades', trades: ['cleaning'] });
  const job = await ada('POST', `/projects/${pj.id}/records`, { typeId: pj.types[0].id, values: { job: 'CREW-JOB Burns Home' } });
  await ada('POST', `/records/${job.id}/visits`, { kind: 'Clean', date: dayK, start: 600, end: 660, memberIds: [samId] });
  A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.clear(); localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(b.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 15000);
  await A.ev(`(document.querySelector('#side [data-tab=work]') || document.querySelector('[data-tab=work]')).click(); true`);
  ok(await A.until(`[...document.querySelectorAll('#day .day-modes button:not(.hidden)')].map((b) => b.textContent).join('|') === 'Month|Week|Day|Crew'`), 'with Jobs, Calendar has a Crew view');
  await A.ev(`document.querySelector('#day .day-modes [data-view=crew]').click(); true`);
  ok(await A.until(`!!document.querySelector('#day .crew-seg [data-sched=day]') && /CREW-JOB/.test(document.querySelector('#day .cal-crew .ts')?.textContent || '')`, 8000), 'Crew at full size: the day hour by hour, Sam’s visit in his lane');
  await A.ev(`document.querySelector('#day .crew-seg [data-sched=week]').click(); true`);
  ok(await A.until(`!!document.querySelector('#day .cal-crew .jw-row[data-person="${samId}"]') && /CREW-JOB/.test(document.querySelector('#day .cal-crew .jw-row[data-person="${samId}"]').textContent)`, 8000), 'Crew: a row for each person, Sam’s visit on today');
  await A.shot('cal-desk-crew');
  ok(await A.ev(`document.querySelector('#day .cal-layers').classList.contains('hidden')`), 'Crew has no layer switches (it’s everyone’s visits)');
  ok(await A.ev(`/Jobs to schedule/.test(document.querySelector('#day .cal-crew').textContent)`), 'with the jobs still to schedule beside it');
  await A.ev(`document.querySelector('#day [aria-label="Next week"]').click(); true`);
  ok(await A.until(`!!document.querySelector('#day .cal-crew .jw-row[data-person="${samId}"]') && !/CREW-JOB/.test(document.querySelector('#day .cal-crew .jw-row[data-person="${samId}"]').textContent)`, 8000), 'the arrow moves a week');
  await A.ev(`document.querySelector('#day [aria-label="Previous week"]').click(); true`);
  await A.ev(`document.querySelector('#day .day-modes [data-view=day]').click(); true`);
  // Jobs → Schedule opens it.
  await A.ev(`document.querySelector('#workTabs [data-tab=jobs]').click(); true`);
  await A.until(`!!document.querySelector('#tool [data-jb=schedule]')`, 8000);
  await A.ev(`document.querySelector('#tool [data-jb=schedule]').click(); true`);
  ok(await A.until(`!document.querySelector('#day').classList.contains('hidden') && document.querySelector('#tool').classList.contains('hidden') && document.querySelector('#day .day-modes [data-view=crew]')?.classList.contains('on')`, 8000), 'Jobs → Schedule opens Calendar on Crew');
  ok(await A.ev(`document.querySelector('#workTabs [data-tab=day]').classList.contains('on')`), 'with Calendar lit');
  ok(A.errors.length === 0, 'no errors: ' + A.errors.slice(0, 3).join(' | '));
  // A phone: the team's day.
  A = await tab(APP);
  await signIn(A, b.token, 'phone');
  await A.ev(`localStorage.setItem('column.dayView', JSON.stringify('crew')); true`);
  await tapGo(A, 'go:more');
  await A.until(`!!document.querySelector('#menuPage [data-go="tab:day"]')`);
  await A.ev(`document.querySelector('#menuPage [data-go="tab:day"]').click(); true`);
  await A.until(`!!document.querySelector('#day .day-modes [data-view=crew]')`);
  await A.ev(`document.querySelector('#day .day-modes [data-view=crew]').click(); true`);
  ok(await A.until(`/CREW-JOB/.test(document.querySelector('#day .cal-crew')?.textContent || '') && /Sam Field/.test(document.querySelector('#day .cal-crew').textContent) && !document.querySelector('#day .cal-crew .jw')`, 8000), 'on a phone Crew is the team’s day, one person under another');
  await sleep(500); await A.shot('cal-phone-crew');
  ok(await A.ev(`document.querySelector('#day .cal-crew').scrollWidth <= document.querySelector('#day .cal-crew').clientWidth + 1`), 'nothing runs off the side');
  ok(A.errors.length === 0, 'no errors: ' + A.errors.slice(0, 3).join(' | '));
} catch (e) { console.log('FAIL threw', e.stack || e); fails++; }
finally { srv.kill(); chrome.kill(); }
if (fails) console.log(srv.log.slice(-1500));
console.log(fails ? `calendar_ui: ${fails} failed` : 'calendar_ui: all passed');
process.exit(fails ? 1 : 0);
