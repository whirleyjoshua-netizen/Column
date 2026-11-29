import { CHROME, SERVER_DIR } from './chromebin.mjs';
import * as FS from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import WebSocket from '../server/node_modules/ws/index.js';
import { spawn } from 'node:child_process';
const S = process.argv[2];
const APP = 'http://127.0.0.1:4797/';
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=9334', `--user-data-dir=${S}/dk/chrome2`, '--no-first-run', '--window-size=1200,900', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
async function tab(url) {
  let t;
  for (let i = 0; i < 50 && !t; i++) { await sleep(200); try { t = await (await fetch('http://127.0.0.1:9334/json/new?' + url, { method: 'PUT' })).json(); } catch {} }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  let n = 0; const wait = new Map();
  const errors = [];
  const chooser = [];
  ws.on('message', (d) => { const m = JSON.parse(d); if (m.method === 'Page.fileChooserOpened') chooser.push(m.params); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
  const cmd = (method, params = {}) => new Promise((r) => { const id = ++n; wait.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  await cmd('Runtime.enable');
  const ev = async (expr) => { const r = await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.result?.exceptionDetails) throw new Error(expr.slice(0, 60) + ': ' + r.result.exceptionDetails.exception?.description); return r.result?.result?.value; };
  const KEYS = { Enter: [13, '\r'], Escape: [27], Tab: [9] };
  const key = async (k) => { const [code, text] = KEYS[k]; await cmd('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: k, code: k, windowsVirtualKeyCode: code, ...(text ? { text } : {}) }); await cmd('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: code }); await sleep(40); };
  const type = async (t) => { await cmd('Input.insertText', { text: t }); await sleep(40); };
  const until = async (expr, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(expr).catch(() => false)) return true; await sleep(100); } return false; };
  const tap = async (expr) => {
    // Wait for what's tapped to be there (a menu or panel can take a moment to draw on a busy machine).
    await until(`!!(${expr})`, 8000);
    const [x, y] = await ev(`(() => { const e = ${expr}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cmd('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
    await sleep(80);
  };
  const click = (sel) => ev(`(() => { const e = typeof ${JSON.stringify(sel)} === 'string' ? document.querySelector(${JSON.stringify(sel)}) : null; e.click(); return true; })()`);
  return { ev, key, type, until, click, tap, cmd, errors, chooser, close: () => ws.close() };
}




const A = await tab(APP);
// The job window is in tabs (2026-11-19): pjT(k) opens tab k first, inside a check (it waits for the window).
const pjT = (k, sub) => `(document.querySelector('.pj-panel .pj-tab[data-tab=${k}]:not(.on)')?.click() ?? true) && ${sub ? `(document.querySelector('.pj-panel .pj-subtab[data-fin=${sub}]:not(.on)')?.click() ?? true) && ` : ''}`;
await A.until(`!!document.querySelector('#loginLinks a')`);
await A.ev(`(() => { document.querySelector('[data-mode=create]').click(); const f = document.querySelector('#loginForm'); f.workspace.value = 'ai${Date.now()}'; f.name.value = 'Jo'; f.password.value = 'secret1'; f.device.value = 'A'; if (f.email && f.code !== undefined) { f.email.value = f.name.value.toLowerCase().replace(/[^a-z]/g, '') + f.workspace.value.replace(/[^a-z0-9]/gi, '') + '@t.test'; if (f.password.value.length < 8) f.password.value += 'pad1'; } f.requestSubmit(); })()`);
ok(await A.until(`!document.querySelector('#app').classList.contains('hidden')`), 'signed in');
// This suite uses tools a new team starts without: switch them all on.
await A.ev(`fetch('/api/workspace', { method: 'PATCH', headers: { authorization: 'Bearer ' + JSON.parse(localStorage.getItem('column.token')), 'content-type': 'application/json' }, body: JSON.stringify({ tools: { sidekick: true, docs: true, contacts: true, email: true, folders: true, signs: true, bills: true, meetings: true, map: true, vault: true, projects: true } }) }).then((r) => r.ok)`);
// The tools just switched on: reload so the app starts with them (no guessing how long the live update takes).
await A.ev(`location.reload()`);
await A.until(`!document.querySelector('#app')?.classList.contains('hidden') && !!document.querySelector('#settingsBtn')`, 15000);
const token = await A.ev(`JSON.parse(localStorage.getItem('column.token'))`);
const api = async (m, p, body) => (await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined })).json();
await api('PUT', '/ai/keys/anthropic', { key: 'sk-test-1234567890' });
const crm = await api('POST', '/projects', { template: 'crm', name: 'Sales' });
const C = Object.fromEntries(crm.types.map((t) => [t.key, t]));
const ben = await api('POST', `/projects/${crm.id}/records`, { typeId: C.contacts.id, values: { name: 'Ben Ortiz', stage: C.contacts.fields.find((f) => f.key === 'stage').choices[2].id } });
const bq = await api('POST', '/projects', { template: 'bids', name: 'Estimating' });
const P = Object.fromEntries(bq.types.map((t) => [t.key, t]));
await api('POST', `/projects/${bq.id}/records`, { typeId: P.price_list.id, values: { item: 'Ceramic film install', unit: 'window', price: 185, cost: 70 } });
const cl = await api('POST', `/projects/${bq.id}/records`, { typeId: P.clients.id, values: { name: 'Desert Auto', address: '12 Main St, Las Vegas' } });
await api('POST', `/projects/${bq.id}/records`, { typeId: P.bids.id, values: { job: 'Library glazing', scope: 'Tint the office windows' } });
await sleep(400);
const openProjects = async () => { await A.until(`!!document.querySelector('#tabs [data-tab=projects]')`, 10000); await A.ev(`document.querySelector('#tabs [data-tab=projects]').click()`); await A.until(`!!document.querySelector('#projects .bt-all')`, 10000); await A.ev(`document.querySelector('#projects .bt-all').click()`); };
await openProjects();
await A.tap(`[...document.querySelectorAll('#projects .pj-card')].find((x) => x.textContent.includes('Sales'))`);
await A.tap(`[...document.querySelectorAll('#projects .pj-open')].find((b) => b.textContent === 'Ben Ortiz')`);
await A.tap(`[...document.querySelectorAll('#projects .pj-act-btns .btn')].find((b) => b.textContent === '✦ Next step')`);
ok(await A.until(`document.querySelector('#projects .pj-ai-read')?.textContent.includes('14 vans')`), 'Next step: Sidekick says where Ben stands');
ok(await A.ev(`document.querySelectorAll('#projects .pj-ai-step').length`) === 3, 'with three suggested steps');
await A.tap(`[...document.querySelectorAll('#projects .pj-ai-step .btn')].find((b) => b.textContent === 'Add task')`);
ok(await A.until(`[...document.querySelectorAll('#projects .pj-ai-step')].some((x) => x.textContent.includes('✓ Task added'))`), 'Add task: Sidekick says it’s added');
ok(await A.until(`${pjT('work')}[...document.querySelectorAll('#projects .pj-task')].some((x) => x.textContent.includes('Send Ben fleet pricing'))`), 'Add task makes the task, on Ben (under Work)');
ok(await A.until(`${pjT('overview')}!!document.querySelector('#projects .pj-ai-step')`), 'and back on the Overview, Sidekick’s steps are still there');
await A.tap(`[...document.querySelectorAll('#projects .pj-ai-step .btn')].find((b) => b.textContent === 'Set Stage to Customer')`);
ok(await A.until(`[...document.querySelectorAll('#projects .pj-frow')].some((r) => r.textContent.includes('Stage') && r.textContent.includes('Customer'))`), 'Set Stage moves him to Customer');
await A.tap(`[...document.querySelectorAll('#projects .pj-ai-step .btn')].find((b) => b.textContent === 'Log as sent')`);
ok(await A.until(`${pjT('activity')}[...document.querySelectorAll('#projects .pj-tl')].some((x) => x.textContent.includes('Jo emailed') && x.textContent.includes('Fleet pricing'))`), 'Log as sent puts the email on his timeline');
// estimate
await A.tap(`document.querySelector('#projects .bt-strip [aria-label="All boards"]')`);
await A.tap(`[...document.querySelectorAll('#projects .pj-card')].find((x) => x.textContent.includes('Estimating'))`);
await A.tap(`[...document.querySelectorAll('#projects .pj-types button')].find((b) => b.textContent.includes('Bids'))`);
await A.tap(`[...document.querySelectorAll('#projects .pj-card-r')].find((c) => c.textContent.includes('Library glazing')).querySelector('b')`);
await A.tap(`[...document.querySelectorAll('#projects .pj-items .pj-newrow')].find((b) => b.textContent === '✦ Draft estimate')`);
await A.tap(`document.querySelector('#sheet .primary-btn')`);
ok(await A.until(`document.querySelector('#projects .pj-est .pj-ai-h b')?.textContent === '✦ Draft estimate · $2,305.00'`, 8000), 'the drafted estimate shows: 12 × $185 (price list) + $85 = $2,305');
ok(await A.ev(`document.querySelector('#projects .pj-est').textContent.includes('Are the skylights included?')`), 'with what to check');
await A.tap(`[...document.querySelectorAll('#projects .pj-est .btn')].find((b) => b.textContent === 'Use these lines')`);
ok(await A.until(`document.querySelectorAll('#projects .pj-it tbody tr').length === 2 && !document.querySelector('#projects .pj-est') && document.querySelector('#projects .pj-it-margin b')?.textContent.startsWith('Margin $1,405.00')`), 'Use these lines puts them in, with the margin');
await A.tap(`[...document.querySelectorAll('#projects .pj-qbar .btn')].find((b) => b.textContent === 'Make a quote from this bid')`);
await A.until(`document.querySelector('#projects .pj-panel .pj-title')?.value === 'Library glazing'`);
// client on the quote, then make a job
const field = (name) => `[...document.querySelectorAll('#projects .pj-panel .pj-frow')].find((r) => r.querySelector('.pj-flabel').textContent.endsWith(${JSON.stringify(name)})).querySelector('.pj-cell')`;
await A.tap(field('Client')); await A.tap(`[...document.querySelectorAll('#menu button')].find((b) => b.textContent === 'Desert Auto')`);
await sleep(400);
await A.tap(`[...document.querySelectorAll('#projects .pj-qbar .btn')].find((b) => b.textContent.includes('Make a job from this quote'))`);
ok(await A.until(`document.querySelector('#projects .pj-panel .pj-title')?.value === 'Library glazing' && [...document.querySelectorAll('#projects .pj-panel .pj-frow')].some((r) => r.textContent.includes('Value') && r.textContent.includes('$2,305')) && [...document.querySelectorAll('#projects .pj-panel .pj-frow')].some((r) => r.textContent.includes('Address') && r.textContent.includes('12 Main St'))`), 'a job made from the quote: its value, the client’s address');
ok(await A.ev(`[...document.querySelectorAll('#projects .pj-panel .pj-frow')].some((r) => r.textContent.includes('Status') && r.textContent.includes('Scheduled'))`), 'starting Scheduled');
// A campaign for the job (2026-11-17): + Campaign on the job starts one for it; each shows the other.
await A.tap(`[...document.querySelectorAll('#projects .pj-panel .pj-act-btns .btn')].find((b) => b.textContent === '+ Campaign')`);
await A.tap(`[...document.querySelectorAll('#menu button')].find((b) => b.textContent === 'New campaign for this job')`);
ok(await A.until(`!document.querySelector('#camps').classList.contains('hidden') && document.querySelector('#projects').classList.contains('hidden') && document.querySelector('#camps .camp-name')?.textContent === 'Library glazing' && document.querySelector('#camps .camp-job')?.textContent === '📋 For Library glazing'`), '+ Campaign on a job starts a campaign for it, which says which job it’s for');
await A.tap(`document.querySelector('#camps .camp-job')`);
ok(await A.until(`${pjT('work')}document.querySelector('#projects .pj-panel .pj-title')?.value === 'Library glazing' && [...document.querySelectorAll('#projects .pj-panel .pj-camp')].some((x) => x.textContent.startsWith('Library glazing'))`), 'and the job lists its campaign');
await A.until(`${pjT('overview')}!!document.querySelector('.pj-panel .pj-add-detail')`); // back to the details
// A step that finishes the job's next stage holds the job until it's done; an owner can move it on with a reason.
{
  const st = await api('GET', '/state');
  const camp = st.campaigns.find((c) => c.name === 'Library glazing');
  const recs = await api('GET', `/projects/${bq.id}/records`);
  const jobR = recs.find((x) => x.id === camp.recordId);
  const jt = (await api('GET', '/state')).projects.find((x) => x.id === bq.id).types.find((x) => x.id === jobR.typeId);
  const sf = jt.fields.find((f) => f.key === 'status');
  const next = sf.choices[sf.choices.findIndex((c) => c.id === jobR.values[sf.id]) + 1];
  const g = await api('POST', '/goals', { campaignId: camp.id, title: 'Glaze it', kind: 'tasks', stage: next.label });
  await api('POST', '/tasks', { text: 'Tint the windows', goalId: g.id });
  await sleep(400);
  await A.tap(field('Status'));
  await A.tap(`[...document.querySelectorAll('#menu button')].find((b) => b.textContent === ${JSON.stringify(next.label)})`);
  ok(await A.until(`!document.querySelector('#sheet').classList.contains('hidden') && document.querySelector('#sheet').textContent.includes('“Glaze it” isn’t done yet') && [...document.querySelectorAll('#sheet .pj-held .pj-link')].some((b) => b.textContent.startsWith('Glaze it · 1 task open'))`), 'moving the job past an open step says what’s open');
  await A.ev(`document.querySelector('#sheet textarea').value = 'Customer tinted them'; [...document.querySelectorAll('#sheet button')].find((b) => b.textContent === 'Move on anyway').click(); true`);
  ok(await A.until(`document.querySelector('#sheet').classList.contains('hidden') && [...document.querySelectorAll('#projects .pj-panel .pj-frow')].some((r) => r.textContent.includes('Status') && r.textContent.includes(${JSON.stringify(next.label)}))`), 'an owner moves it on anyway, with a reason');
  ok(await A.until(`${pjT('activity')}[...document.querySelectorAll('#projects .pj-tl')].some((x) => x.textContent.includes('moved it on with work still open') && x.textContent.includes('Customer tinted them'))`), 'and the reason is on the job’s timeline');
}
// ready-made list and templates
await A.tap(`document.querySelector('#projects .pj-panel [aria-label="Close"]')`);
await A.tap(`document.querySelector('#projects .bt-strip [aria-label="All boards"]')`);
await A.tap(`[...document.querySelectorAll('#projects .pj-card')].find((x) => x.textContent.includes('Sales'))`);
await A.tap(`document.querySelector('#projects [aria-label="Project options"]')`);
await A.ev(`[...document.querySelectorAll('#menu button')].find((b) => b.textContent === 'Add a list…').click()`);
await sleep(200);
await A.ev(`[...document.querySelectorAll('#menu button')].find((b) => b.textContent.startsWith('🏷️ Price list')).click()`);
ok(await A.until(`[...document.querySelectorAll('#projects .pj-types button')].some((b) => b.textContent.includes('Price list'))`), 'a ready-made Price list added to the CRM');
await A.tap(`document.querySelector('#projects [aria-label="Project options"]')`);
await A.ev(`[...document.querySelectorAll('#menu button')].find((b) => b.textContent === 'Save as a template…').click()`);
await A.ev(`document.querySelector('#sheet input').value = 'Sales + pricing'`);
await A.tap(`document.querySelector('#sheet .primary-btn')`);
await sleep(400);
await A.tap(`document.querySelector('#projects .bt-strip [aria-label="All boards"]')`);
await A.tap(`[...document.querySelectorAll('#projects .btn')].find((b) => b.textContent === 'Use a template')`);
ok(await A.until(`[...document.querySelectorAll('#projects .pjn-row')].some((r) => r.textContent.includes('Sales + pricing') && r.previousElementSibling?.textContent.includes('Your templates'))`), 'the saved template is offered for new projects, under Your templates');
ok(await A.ev(`[...document.querySelectorAll('#projects .pjn-group')].length === 8 && ![...document.querySelectorAll('#projects .pjn-row')].some((b) => /Jobs & Installs|Bids & Quotes/.test(b.textContent))`), 'beside the four kinds of work (Jobs & Installs and Bids & Quotes are folded into Construction & Trades)');
await A.tap(`[...document.querySelectorAll('#projects .pjn-row')].find((b) => b.textContent.includes('Sales + pricing'))`);
await A.until(`document.querySelector('#projects .pjn-detail h3')?.textContent === 'Sales + pricing'`);
await A.ev(`(() => { const n = document.querySelector('#projects .pjn-name'); n.value = 'Second office'; n.dispatchEvent(new Event('input')); })()`);
await A.tap(`document.querySelector('#projects .pjn-create')`);
const okNew = await A.until(`document.querySelector('#projects .bt-tab.on .bt-name')?.textContent === 'Second office' && [...document.querySelectorAll('#projects .pj-types button')].map((b) => b.textContent.replace(/\\d+$/, '').trim()).join('|') === '👤 Contacts|💰 Deals|🏢 Companies|🏷️ Price list'`);
if (!okNew) console.log('NOW:', await A.ev(`(document.querySelector('#projects .bt-tab.on .bt-name')?.textContent || 'no name') + ' :: ' + [...document.querySelectorAll('#projects .pj-types button')].map((b) => b.textContent).join('|') + ' :: sheet ' + document.querySelector('#sheet .err')?.textContent`));
ok(okNew, 'a new project from it has the same four lists, empty');
ok(!A.errors.length, 'no page errors' + (A.errors.length ? ': ' + A.errors.join(' / ') : ''));
A.close(); chrome.kill();
console.log(fails ? fails + ' failed' : 'all passed');
process.exit(fails ? 1 : 0);
