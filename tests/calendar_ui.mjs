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
  // The owner, 2026-11-29: "a nice drop down menu right under the month/week/day/crew toggle. simple just Views, and
  // have the items with boxes i can check on and off".
  ok(await A.until(`document.querySelector('#day .cal-views-btn')?.textContent.trim().startsWith('Views')`), 'one Views button, no row of switches');
  ok(await A.ev(`(() => { const m = document.querySelector('#day .day-modes').getBoundingClientRect(), v = document.querySelector('#day .cal-views-btn').getBoundingClientRect(), d = document.querySelector('#day .day-head').getBoundingClientRect(); return Math.abs((v.top + v.bottom) / 2 - (m.top + m.bottom) / 2) < 12 && v.left >= m.right - 1 && v.bottom <= d.top + 1; })()`), 'in the top row beside Month / Week / Day, before the dates (the owner, 2026-12-02: save the row under it)');
  ok(await A.ev(`document.querySelector('#day .cal-views-menu').hidden`), 'its menu is closed');
  await A.ev(`document.querySelector('#day .cal-views-btn').click(); true`);
  ok(await A.until(`!document.querySelector('#day .cal-views-menu').hidden && document.querySelectorAll('#day .cal-views-menu input[type=checkbox][data-layer]').length === 7`), 'Views opens a list with a box to check for each');
  await sleep(300); await A.shot('cal-desk-views');
  ok(await A.ev(`[...document.querySelectorAll('#day .cal-views-menu label')].map((l) => l.textContent.trim()).slice(0, 7).join('|') === 'My plans|Job visits|Google & Apple|To-dos|Campaign & job steps|Campaigns|Money'`), 'named: ' + await A.ev(`[...document.querySelectorAll('#day .cal-views-menu label')].map((l) => l.textContent.trim()).join('|')`));
  await A.ev(`document.querySelector('#day .cal-views-menu [data-layer=camps]').click(); true`);
  await sleep(300);
  ok(await A.ev(`!document.querySelector('#day .cal-views-menu').hidden && document.querySelector('#day .cal-views-menu [data-layer=camps]').checked`), 'checking one keeps the menu open');
  await A.ev(`document.querySelector('#day .cal-views-menu [data-layer=camps]').click(); true`);
  await A.cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  ok(await A.until(`document.querySelector('#day .cal-views-menu').hidden`), 'Escape closes it');
  await A.ev(`document.querySelector('#day .cal-views-btn').click(); true`);
  await A.ev(`document.querySelector('#day .day-scroll').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })); true`);
  ok(await A.until(`document.querySelector('#day .cal-views-menu').hidden`), 'and so does tapping outside it');
  const layers = `[...document.querySelectorAll('#day .cal-views-menu input[data-layer]')].map((b) => b.dataset.layer + (b.checked ? '+' : '-')).join(' ')`;
  ok(await A.until(`(${layers}) === 'plans+ visits+ linked+ todo+ work+ camps- money-'`), 'Show: plans, visits, linked calendars, to-dos and steps on; campaigns and money off: ' + await A.ev(layers));
  await A.ev(`document.querySelector('#day .day-modes [data-view=day]').click(); true`);
  const txt = `document.querySelector('#day .day-scroll').textContent`;
  ok(await A.until(`/CAL-PLAN gym/.test(${txt}) && /CAL-TODO buy tape/.test(${txt}) && /CAL-STEP post flyers/.test(${txt})`), 'today’s plan, to-do and campaign step are on the day');
  ok(!(await A.ev(`/CAL-BILL/.test(${txt})`)), 'the bill isn’t (money is off)');
  await A.ev(`(document.querySelector('#day .cal-views-menu').hidden && document.querySelector('#day .cal-views-btn').click(), document.querySelector('#day .cal-views-menu [data-layer=money]').click()); true`);
  ok(await A.until(`/CAL-BILL van insurance/.test(${txt})`), 'Money on: the bill shows');
  await A.shot('cal-desk-day');
  await A.ev(`(document.querySelector('#day .cal-views-menu').hidden && document.querySelector('#day .cal-views-btn').click(), document.querySelector('#day .cal-views-menu [data-layer=todo]').click()); true`);
  ok(await A.until(`!/CAL-TODO/.test(${txt}) && /CAL-STEP/.test(${txt})`), 'To-dos off: the to-do goes, the campaign step stays');
  await A.ev(`(document.querySelector('#day .cal-views-menu').hidden && document.querySelector('#day .cal-views-btn').click(), document.querySelector('#day .cal-views-menu [data-layer=plans]').click()); true`);
  ok(await A.until(`!/CAL-PLAN/.test(${txt})`), 'Plans off: the plan goes');
  await A.ev(`document.querySelector('#day .day-modes [data-view=week]').click(); true`);
  ok(await A.until(`/CAL-BILL/.test(${txt}) && /CAL-STEP/.test(${txt}) && !/CAL-TODO/.test(${txt}) && !/CAL-PLAN/.test(${txt})`), 'the week follows the same switches');
  await A.shot('cal-desk-week');
  await A.ev(`document.querySelector('#day .day-modes [data-view=month]').click(); true`);
  ok(await A.until(`/CAL-BILL/.test(${txt}) && /CAL-STEP/.test(${txt}) && !/CAL-TODO/.test(${txt}) && !/CAL-PLAN/.test(${txt})`), 'and so does the month');
  await A.ev(`location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden')`, 15000);
  await A.ev(`(document.querySelector('#side [data-tab=work]') || document.querySelector('[data-tab=work]')).click(); true`);
  ok(await A.until(`(${layers}) === 'plans- visits+ linked+ todo- work+ camps- money+'`), 'this device remembers the switches: ' + await A.ev(layers).catch(() => ''));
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
  await A.ev(`document.querySelector('#day .cal-views-btn')?.click(); true`); await sleep(400); await A.shot('cal-phone-views');
  ok(A.errors.length === 0, 'no errors: ' + A.errors.slice(0, 3).join(' | '));

  // ----- step 2: Crew, everyone's visits (what was Jobs → Schedule) -----
  const t2 = Date.now();
  const b = await api()('POST', '/auth', { mode: 'create', workspace: 'Crewline ' + t2, name: 'Ada Crew', email: `ada${t2}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd3' });
  const ada = api(b.token);
  let st2 = await ada('GET', '/state');
  await ada('PATCH', '/workspace', { tools: { ...st2.workspace.tools, projects: true } });
  const samAuth = await api()('POST', '/auth', { mode: 'join', workspace: st2.workspace.name, code: st2.workspace.inviteCode, name: 'Sam Field', email: `sam${t2}@t.test`, password: 'longenough2', device: 'iPhone', deviceId: 'd4' });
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
  ok(await A.until(`!!document.querySelector('#day .crew-seg [data-sched=day]') && /CREW-JOB/.test(document.querySelector('#day .cal-crew .cb')?.textContent || '')`, 8000), 'Crew at full size: the day hour by hour (the dispatch board), Sam’s visit in his lane');
  await A.ev(`document.querySelector('#day .crew-seg [data-sched=week]').click(); true`);
  ok(await A.until(`!!document.querySelector('#day .cal-crew .jw-row[data-person="${samId}"]') && /CREW-JOB/.test(document.querySelector('#day .cal-crew .jw-row[data-person="${samId}"]').textContent)`, 8000), 'Crew: a row for each person, Sam’s visit on today');
  await A.shot('cal-desk-crew');
  ok(await A.ev(`document.querySelector('#day .cal-layers').classList.contains('hidden')`), 'Crew has no layer switches (it’s everyone’s visits)');
  ok(await A.ev(`/Jobs to schedule/.test(document.querySelector('#day .cal-crew').textContent)`), 'with the jobs still to schedule beside it');
  await A.ev(`document.querySelector('#day [aria-label="Next week"]').click(); true`);
  ok(await A.until(`!!document.querySelector('#day .cal-crew .jw-row[data-person="${samId}"]') && !/CREW-JOB/.test(document.querySelector('#day .cal-crew .jw-row[data-person="${samId}"]').textContent)`, 8000), 'the arrow moves a week');
  await A.ev(`document.querySelector('#day [aria-label="Previous week"]').click(); true`);
  await A.ev(`document.querySelector('#day .day-modes [data-view=day]').click(); true`);
  // Jobs has no Schedule sub-tab any more (the owner, 2026-11-29): the team's schedule is Calendar → Crew.
  await A.ev(`document.querySelector('#workTabs [data-tab=jobs]').click(); true`);
  ok(await A.until(`!!document.querySelector('#tool [data-jb=jobs]')`, 8000) && !(await A.ev(`!!document.querySelector('#tool [data-jb=schedule]')`)), 'Jobs has no Schedule sub-tab');
  ok(A.errors.length === 0, 'no errors: ' + A.errors.slice(0, 3).join(' | '));
  // ----- step 3: campaigns and money on the calendar (invoices due and quotes expiring for owners and admins) -----
  const cust = await ada('POST', '/contacts', { name: 'Ann Olsen', email: `ann${t2}@t.test` });
  const cid = cust.id ?? cust.contact?.id;
  const priced = async (name, price) => ada('POST', `/projects/${pj.id}/records`, { typeId: pj.types[0].id, values: { job: name, customer: cid, price: { rows: [{ desc: 'Work', qty: 1, price }] } } });
  const ij = await priced('CAL-INV job', 450);
  const inv0 = await ada('POST', `/records/${ij.id}/invoices`, {});
  const invId = inv0.id ?? inv0.invoice?.id;
  await ada('POST', `/invoices/${invId}/send`, {});
  const inv = (await ada('GET', '/invoices')).find((x) => x.id === invId);
  const qj = await priced('CAL-QUOTE job', 900);
  await ada('POST', `/records/${qj.id}/share`, { hours: 0 });
  const quote = ((await ada('GET', '/quotes')).quotes || []).find((x) => x.recordId === qj.id);
  const end10 = (() => { const d = new Date(d0); d.setDate(d.getDate() + 10); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
  await ada('POST', '/campaigns', { name: 'CAL-CAMP fall push', start: dayK, end: end10 });
  ok(!!inv?.due && !!quote, 'an invoice sent (due ' + inv?.due + ') and a quote out (good until ' + quote?.validUntil + ')');
  await A.ev(`location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 15000);
  await A.ev(`(document.querySelector('#side [data-tab=work]') || document.querySelector('[data-tab=work]')).click(); true`);
  await A.until(`!!document.querySelector('#day .day-modes [data-view=day]')`);
  await A.ev(`document.querySelector('#day .day-modes [data-view=day]').click(); true`);
  const goDate = (k) => A.ev(`(() => { const p = document.querySelector('#day .date-pick'); p.value = ${JSON.stringify(k)}; p.dispatchEvent(new Event('change')); return true; })()`);
  await goDate(dayK);
  ok(await A.until(`!!document.querySelector('#day .timeline')`) && !(await A.ev(`/CAL-CAMP/.test(${txt})`)), 'campaigns are off at first');
  await A.ev(`(document.querySelector('#day .cal-views-menu').hidden && document.querySelector('#day .cal-views-btn').click(), document.querySelector('#day .cal-views-menu [data-layer=camps]').click()); true`);
  ok(await A.until(`/CAL-CAMP fall push starts/.test(${txt})`), 'Campaigns on: the day it starts says so');
  await goDate(end10);
  ok(await A.until(`/CAL-CAMP fall push ends/.test(${txt})`), 'and the day it ends');
  await goDate(inv.due);
  ok(await A.until(`!!document.querySelector('#day .timeline')`) && !(await A.ev(`/CAL-INV/.test(${txt})`)), 'money off: no invoice');
  await A.ev(`(document.querySelector('#day .cal-views-menu').hidden && document.querySelector('#day .cal-views-btn').click(), document.querySelector('#day .cal-views-menu [data-layer=money]').click()); true`);
  ok(await A.until(`/${inv.number} due/.test(${txt}) && /CAL-INV job/.test(${txt})`, 8000), 'Money on: the invoice on the day it’s due: ' + inv.number);
  // A quote has a last day once it's sent from a job flow (quoteLook.validUntil); a board's quote link doesn't expire.
  if (quote.validUntil) {
    await goDate(quote.validUntil);
    ok(await A.until(`/Quote.*expires/.test(${txt}) && /CAL-QUOTE job/.test(${txt})`, 8000), 'and the quote on its last day');
  } else ok(!(await A.ev(`/CAL-QUOTE/.test(${txt})`)), 'a quote with no last day isn’t on the calendar');
  await goDate(inv.due);
  await A.ev(`[...document.querySelectorAll('#day .cal-x')].find((b) => /CAL-INV/.test(b.textContent)).click(); true`);
  ok(await A.until(`!document.querySelector('#projects').classList.contains('hidden') || /CAL-INV/.test(document.querySelector('.pj-panel')?.textContent || '')`, 8000), 'tapping the invoice opens its job');
  // A member sees invoices on the calendar only when their role gives them Invoices (canFin).
  const S2 = await tab(APP);
  await S2.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await S2.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  const samCal = async () => {
    await S2.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(samAuth.token)})); localStorage.setItem('column.dayView', JSON.stringify('day')); localStorage.setItem('column.calLayers', JSON.stringify({ money: true })); location.reload(); true`).catch(() => {});
    await S2.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 15000);
    await S2.ev(`(document.querySelector('#side [data-tab=work]') || document.querySelector('[data-tab=work]')).click(); true`);
    await S2.until(`!!document.querySelector('#day .date-pick')`);
    await S2.ev(`(() => { const p = document.querySelector('#day .date-pick'); p.value = ${JSON.stringify(inv.due)}; p.dispatchEvent(new Event('change')); return true; })()`);
    await S2.until(`!!document.querySelector('#day .timeline')`);
    await sleep(1500);
    return S2.ev(`/CAL-INV/.test(document.querySelector('#day .day-scroll').textContent)`);
  };
  ok(!(await samCal()), 'Sam (a member, no Invoices) sees no invoice with Money on');
  const billing = ((await ada('POST', '/roles', { name: 'Billing', memberIds: [samId] })).roles || []).find((x) => x.name === 'Billing');
  await ada('PATCH', '/roles/' + billing.id, { access: { invoices: true } });
  ok(await samCal(), 'given Invoices by his role, he does');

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

  // ----- step 3: your own layers -----
  A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.clear(); localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(b.token)})); localStorage.setItem('column.dayView', JSON.stringify('day')); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 15000);
  await A.ev(`(document.querySelector('#side [data-tab=work]') || document.querySelector('[data-tab=work]')).click(); true`);
  await A.ev(`document.querySelector('#day .cal-views-btn').click(); true`);
  ok(await A.until(`!!document.querySelector('#day .cal-views-menu .cal-layer-add') && document.querySelector('#day .cal-views-menu .cal-layer-add').textContent === '+ Add a layer'`), 'Views offers + Add a layer');
  await A.ev(`document.querySelector('#day .cal-views-menu .cal-layer-add').click(); true`);
  await A.until(`!!document.querySelector('#sheet .cl-add')`);
  await A.ev(`document.querySelector('#sheet .cl-add').click(); true`);
  await A.until(`!!document.querySelector('#sheet input[name=layername]')`);
  await A.ev(`(() => { const i = document.querySelector('#sheet input[name=layername]'); i.value = 'Time off'; i.dispatchEvent(new Event('input')); document.querySelector('#sheet .btns .primary-btn').click(); return true; })()`);
  ok(await A.until(`[...document.querySelectorAll('#day .cal-views-menu input[data-layer^="u:"]')].some((b) => b.closest('label').textContent.trim() === 'Time off' && b.checked)`), 'a Time off layer: its own switch, on');
  const layer = ((await ada('GET', '/state')).me.calLayers || [])[0];
  ok(layer?.name === 'Time off', 'kept on Ada’s account');
  await ada('POST', '/entries', { text: 'CAL-OFF dentist', date: dayK, start: 8 * 60, end: 9 * 60, layer: layer.id });
  await A.ev(`location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 15000);
  await A.ev(`(document.querySelector('#side [data-tab=work]') || document.querySelector('[data-tab=work]')).click(); true`);
  ok(await A.until(`/CAL-OFF dentist/.test(${txt})`), 'an entry on it shows');
  await A.ev(`(document.querySelector('#day .cal-views-menu').hidden && document.querySelector('#day .cal-views-btn').click(), document.querySelector('#day .cal-views-menu [data-layer="u:${layer.id}"]').click()); true`);
  ok(await A.until(`!/CAL-OFF/.test(${txt})`), 'Time off switched off: it’s hidden');
  ok(await A.ev(`document.querySelector('#day .cal-views-menu [data-layer="plans"]').checked`), '(My plans is still on)');
  await A.ev(`document.querySelector('#day .timeline').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 700, clientY: 500 })); true`);
  ok(await A.until(`[...document.querySelectorAll('#sheet select[name=layer] option')].map((o) => o.textContent).join('|') === 'My plans|Time off'`), 'a new entry can go on a layer: My plans or Time off');
  ok(A.errors.length === 0, 'no errors: ' + A.errors.slice(0, 3).join(' | '));
} catch (e) { console.log('FAIL threw', e.stack || e); fails++; }
finally { srv.kill(); chrome.kill(); }
if (fails) console.log(srv.log.slice(-1500));
console.log(fails ? `calendar_ui: ${fails} failed` : 'calendar_ui: all passed');
process.exit(fails ? 1 : 0);
