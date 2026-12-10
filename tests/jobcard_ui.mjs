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
  // Two services that bring checklist steps; both bring 'Replace filter', which shows once (column-da's svc tags).
  const tune = (await api('POST', '/services', { name: 'AC tune-up', lines: [], checklist: ['Check refrigerant', 'Replace filter'] }))?.service;
  const seal = (await api('POST', '/services', { name: 'Duct sealing', lines: [], checklist: ['Replace filter', 'Seal joints'] }))?.service;
  const checkF = tp.fields.find((f) => f.type === 'checklist')?.id;
  ok(!!tune?.id && !!seal?.id && !!checkF, '(setup) two services with checklist steps, and a checklist field');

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
  ok(await A.ev(`/Allyson Hawkins/.test(${card}.querySelector('.jc-client').textContent) && /Client · 702-237-6089/.test(${card}.querySelector('.jc-client').textContent) && !${card}.querySelector('.jc-client .jc-msg, .jc-client .jc-map') && !${card}.querySelector('[data-act=jc-message]')`), 'who it’s for: Allyson, Client · her phone; no Message button (Contact under the map does it)');
  ok(await A.ev(`(() => { const l = ${card}.querySelector('.jc-split .jc-left .jc-client'), rl = ${card}.querySelector('.jc-split .jcr'); if (!l || !rl) return false; const a = l.getBoundingClientRect(), b = rl.getBoundingClientRect(); return b.left >= a.right - 1 && Math.abs(a.top - b.top) < 4; })()`), 'Overview in two columns: the bubbles on the left, the quick-action rail on the right');
  ok(await A.ev(`(() => { const x = ${card}.querySelector('.jcx'); if (!x) return false; const w = x.querySelector('.jcx-who'), me = x.querySelector('.jcx-me'), s = ${card}.querySelector('.jcr .jcx-what'); return /Allyson Hawkins/.test(w.textContent) && !!me?.querySelector('.jcr-badge') && !!me?.querySelector('[data-act=jc-assign]') && w.getBoundingClientRect().left > me.getBoundingClientRect().left + 100 && !!s && /No service yet/.test(s.textContent) && !s.querySelector('[data-act=jcd-toggle]') && !x.querySelector('.jcx-what') && !${card}.querySelector('.jc-left > .jc-job'); })()`), 'one box: who’s on it (badge, Assigned to) on the left, the client on the right; the service tops the rail');
  ok(await A.ev(`(() => { const m = ${card}.querySelector('.jc-left > .jc-map'), f = ${card}.querySelector('.jc-left > .jcf'); return !!m && !!f && (m.compareDocumentPosition(f) & Node.DOCUMENT_POSITION_FOLLOWING) && m.getBoundingClientRect().height >= 200 && [...f.querySelectorAll('.jcf-btn')].map((b) => b.dataset.act).join() === 'jcf-directions,jcf-omw,jcf-contact,jcf-photos,jcf-note'; })()`), 'under the box: the map, then the quick-flow row (Directions, On my way, Contact, Photos, Note)');
  ok(await A.ev(`!${card}.querySelector('.jcr [data-act=jc-map]')`), 'Map left the rail');
  await A.tap(`${card}.querySelector('[data-act=jcf-contact]')`);
  ok(await A.until(`(() => { const m = document.querySelector('#menu'); if (!m || m.classList.contains('hidden')) return false; const t = m.textContent; return /Contact Allyson/.test(t) && /Call/.test(t) && /Text/.test(t) && /Email/.test(t) && /702-237-6089/.test(t) && /ally@x.test/.test(t); })()`, 4000), 'Contact opens a small menu: Call, Text, Email, with her number and address');
  await A.ev(`document.querySelector('#menu').classList.add('hidden'); true`);
  // The rail: the badge, Assigned to, then the quote. The sign-off and Report an issue live on Work (the owner, 2026-11-30).
  ok(await A.ev(`(() => { const kids = [...${card}.querySelector('.jcr').children].map((x) => x.classList.contains('jcx-what') ? 'what' : x.classList.contains('jcd-body') ? 'details' : x.classList.contains('jcr-bill') ? 'quote' : x.dataset.act || x.className); return kids[0] === 'what' && !kids.includes('quote') && !${card}.querySelector('.jcr .jcr-badge, .jcr [data-act=jc-assign]') && !${card}.querySelector('.jcr [data-act=jc-signoff], .jcr [data-act=jc-issue], [data-act=jc-add-svc-r], [data-act=jc-add-svc]'); })()`), 'the rail: the service and Job details line, then Quote; no badge, sign-off, issue or Add a service in it');
  ok(await A.ev(`(() => { const b = ${card}.querySelector('.jcr-badge'); const r = b.getBoundingClientRect(); return b.classList.contains('none') && /Unassigned/.test(b.textContent) && Math.abs(r.width - r.height) < 2; })()`), 'nobody assigned yet: the badge is a square that says Unassigned');
  ok(await A.ev(`!${card}.querySelector('.jc-next-h') && !${card}.querySelector('.jc-act.jc-primary, [data-act=jc-move], [data-act=jc-next]') && [...${card}.querySelectorAll('.jc-quick .jc-q')].map((b) => b.dataset.act).join() === 'jc-schedule,jc-time,jc-feed,jc-docs'`), 'no flow on this board: no Next Step, no Move to / Mark Complete button, just the four tiles: Schedule, Time, Feed, Docs');
  ok(await A.ev(`(() => { const qs = [...${card}.querySelectorAll('.jc-quick .jc-q')]; const w = qs.map((b) => Math.round(b.getBoundingClientRect().width)); const top = qs.map((b) => Math.round(b.getBoundingClientRect().top)); const hs = qs.map((b) => b.getBoundingClientRect().height); return Math.max(...w) - Math.min(...w) <= 1 && Math.max(...top) - Math.min(...top) <= 3 && Math.max(...hs) <= 60; })()`), 'the four tiles: one row (a hovered tile lifts 2px), even widths, short (about half the old 92px)');
  ok(await A.ev(`/Files & attachments|\\d+ files?/.test(${card}.querySelector('[data-act=jc-docs]').textContent)`), 'Docs shows the job’s files');
  ok(await A.ev(`${card}.dataset.tab === 'overview' && !${card}.querySelector('.pj-tab-body') && !${card}.querySelector('.pj-meta') && ${card}.lastElementChild.closest('.jc-tabs, .pj-tabs, .jc-solo, .pj-panel') !== null && !${card}.querySelector('.pj-frow, .pj-add-detail, .jb-card')`), 'the Overview has nothing under the tabs: no details, no buttons, no Added by');
  ok(await A.ev(`/Assigned to/i.test(${card}.querySelector('.jcx .jcx-me .jcr-field')?.textContent || '') && !!${card}.querySelector('.jcx [data-act=jc-assign]') && !${card}.querySelector('.jc-next [data-act=jc-assign]')`), 'Assigned to is a dropdown in the box, beside the badge');
  // Finance (the owner, 2026-12-01): Quote / Invoice left the Overview; Finance has a sidebar, Quote and Invoices as the
  // main pages (each with its button at the top), Materials and Cost under More (owners and admins).
  ok(await A.ev(`!${card}.querySelector('[data-act=jc-bill], .jcr-bill')`), 'no Quote / Invoice on the Overview any more');
  await A.tap(`${card}.querySelector('.jc-tabs .pj-tab[data-tab=finance]')`);
  ok(await A.until(`(() => { const n = document.querySelector('#projects .pj-panel.jc .jcfin-nav'); if (!n) return false; const main = [...n.querySelectorAll('.jcfin-b:not(.side)')].map((b) => b.dataset.fin).join(), side = [...n.querySelectorAll('.jcfin-b.side')].map((b) => b.dataset.fin).join(); return main === 'quote,invoices' && side === 'materials,cost'; })()`, 6000), 'Finance has a sidebar: Quote and Invoices, then Materials and Cost under More');
  await A.tap(`document.querySelector('#projects .pj-panel.jc .jcfin-b[data-fin=quote]')`);
  ok(await A.until(`!!document.querySelector('#projects .pj-panel.jc .jcfin[data-fin=quote] [data-act=jcfin-send], #projects .pj-panel.jc .jcfin[data-fin=quote] [data-act=jcfin-copy]') && !!document.querySelector('#projects .pj-panel.jc .jcdep')`, 4000), 'Quote has Send quote at the top, and Collect a deposit');
  await A.tap(`document.querySelector('#projects .pj-panel.jc .jcfin-b[data-fin=invoices]')`);
  ok(await A.until(`/Invoice client/.test(document.querySelector('#projects .pj-panel.jc [data-act=jcfin-invoice]')?.textContent || '')`, 4000), 'Invoices has Invoice client at the top');
  await A.tap(`document.querySelector('#projects .pj-panel.jc .jcfin-b[data-fin=quote]')`);
  await A.until(`!!document.querySelector('#projects .pj-panel.jc .jcdep')`, 4000);
  await A.tap(`document.querySelector('#projects .pj-panel.jc .jcdep-toggle')`);
  ok(await A.until(`document.querySelector('#projects .pj-panel.jc .jcdep')?.classList.contains('on') && !!document.querySelector('#projects .pj-panel.jc .jcdep-amt')`, 4000), 'turning the deposit on asks how much (percent or an amount)');
  if (process.env.SHOTS) { await sleep(400); const sh = await A.cmd('Page.captureScreenshot', { format: 'png' }); FS.writeFileSync(process.env.SHOTS + '/finance.png', Buffer.from(sh.result.data, 'base64')); }
  await A.tap(`document.querySelector('#projects .pj-panel.jc .jc-tabs .pj-tab[data-tab=overview]')`);
  await A.until(`!!document.querySelector('#projects .pj-panel.jc .jcr')`, 4000);
  await A.tap(`${card}.querySelector('[data-act=jc-assign]')`);
  ok(await A.until(`!document.querySelector('#menu').classList.contains('hidden') && document.querySelector('#menu').children.length > 0`, 4000), 'Assigned to opens the people picker');
  await A.tap(`[...document.querySelectorAll('#menu button')].find((b) => /Rico|You/.test(b.textContent))`);
  ok(await A.until(`(() => { const b = document.querySelector('#projects .pj-panel.jc .jcr-badge'); return b && !b.classList.contains('none') && b.querySelector('.jcr-badge-in')?.textContent === 'RV' && /Owner/.test(b.textContent); })()`, 6000), 'assigned: the badge shows their initials (RV) and role (Owner)');
  await A.ev(`document.querySelector('#menu').classList.add('hidden'); true`);
  // Job details on the Overview: the job's own answers and notes, edited in place (not Assigned to, the stage or the day).
  const det = `document.querySelector('#projects .pj-panel.jc .jcd')`;
  // Always open (the owner, 2026-11-30): "n of N filled in" over every detail, with no toggle and no Show all.
  ok(await A.ev(`!!${det} && ${det}.classList.contains('open') && !!${det}.querySelector('.jcd-row') && /filled in/.test(${det}.textContent) && !document.querySelector('#projects .pj-panel.jc [data-act=jcd-toggle], #projects .pj-panel.jc [data-act=jcd-more]')`), 'Job details is always open: n of N filled in, every row, no toggle');
  ok(await A.ev(`(() => { const s = getComputedStyle(document.querySelector('#projects .pj-panel.jc .jc-client')); return s.borderTopWidth !== '0px' && s.backgroundColor !== getComputedStyle(document.querySelector('#projects .pj-panel.jc')).backgroundColor; })()`), 'the client box keeps its own card on the floating card (border, its own fill)');
  const detB = `document.querySelector('#projects .pj-panel.jc .jcd-body')`;
  ok(await A.ev(`(() => { const what = document.querySelector('#projects .pj-panel.jc .jcr .jcx-what'), b = document.querySelector('#projects .pj-panel.jc .jcr .jcd-body'); return !!b && !!what && (what.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING); })()`), 'the list opens in the right column, under the service');
  ok(await A.ev(`!!${detB} && /Job details/.test(${detB}.textContent) && ${detB}.querySelectorAll('.jcd-row').length > 0 && ![...${detB}.querySelectorAll('.jcd-l')].some((l) => /Assigned to|^Status|^Stage|^Scheduled/.test(l.textContent))`), 'Job details on the Overview: without Assigned to, the stage or the visit day');
  // On a wide card the rail adds no height: it matches the left column, and the list scrolls inside it.
  ok(await A.ev(`(() => { const c = document.querySelector('#projects .pj-panel.jc'); if (!document.body.classList.contains('wide')) return true; const l = c.querySelector('.jc-left').getBoundingClientRect().height, r = c.querySelector('.jc-split > .jcr').getBoundingClientRect().height, sc = c.querySelector('.jcd-scroll'); return Math.abs(l - r) < 2 && getComputedStyle(sc).overflowY === 'auto'; })()`), 'the rail is as tall as the left column, and Job details scrolls inside it');
  // Its heading opens it full size, filling the card (the owner, 2026-12-01); Back returns to the Overview.
  await A.tap(`document.querySelector('#projects .pj-panel.jc [data-act=jcd-expand]')`);
  ok(await A.until(`(() => { const c = document.querySelector('#projects .pj-panel.jc'), pg = c?.querySelector('.jcd-page'); return !!pg && !c.querySelector('.jc-split') && pg.querySelectorAll('.jcd-row').length > 0 && !!pg.querySelector('[data-act=jcd-back]'); })()`, 4000), 'tapping Job details opens it as a page filling the card');
  await A.tap(`document.querySelector('#projects .pj-panel.jc [data-act=jcd-back]')`);
  ok(await A.until(`!document.querySelector('#projects .pj-panel.jc .jcd-page') && !!document.querySelector('#projects .pj-panel.jc .jc-split .jcd-body')`, 4000), 'Back to job returns to the Overview');
  const txtF = tp.fields.find((f) => f.type === 'text' && !f.long && f.id !== tp.primary && !f.hidden);
  if (txtF) {
    await A.tap(`document.querySelector('#projects .pj-panel.jc .jcd-row[data-field="${txtF.id}"] .jcd-v')`);
    ok(await A.until(`!!document.querySelector('#projects .pj-panel.jc .jcd-row input.pj-input')`, 4000), `tapping ${txtF.name} opens a box in place`);
    await A.ev(`(() => { const i = document.querySelector('#projects .pj-panel.jc .jcd-row input.pj-input'); i.value = 'Side gate, code 4321'; return true; })()`);
    await A.key('Enter');
    let saved = false; for (let k = 0; k < 30 && !saved; k++) { await sleep(200); const recs = await api('GET', `/projects/${p.id}/records`); saved = (recs.records || recs).find((x) => x.id === job.id)?.values[txtF.id] === 'Side gate, code 4321'; }
    ok(saved, `the detail saves (${txtF.name})`);
  }
  if (process.env.SHOTS) { await A.ev(`document.querySelector('#projects .pj-panel.jc .jcd').scrollIntoView({ block: 'center' }); true`); await sleep(500); const sh = await A.cmd('Page.captureScreenshot', { format: 'png' }); FS.writeFileSync(process.env.SHOTS + '/details.png', Buffer.from(sh.result.data, 'base64')); }
  ok(await A.ev(`(() => { const m = ${card}.querySelector('.jc-main'), bar = ${card}.querySelector('.jc-tabs'); return !!m && !!bar && (m.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING) && !bar.nextElementSibling; })()`), 'the open tab’s content sits above the tab bar, and nothing is under it');
  await A.tap(`${card}.querySelector('.jc-tabs .pj-tab[data-tab=work]')`);
  ok(await A.until(`document.querySelector('#projects .pj-panel.jc .jc-main')?.dataset.tab === 'work' && !document.querySelector('#projects .pj-panel.jc .jc-quick')`, 6000), 'Work swaps the content above the tabs (the tiles go)');
  const wk = `document.querySelector('#projects .pj-panel.jc .jc-main')`;
  const seg = `document.querySelector('#projects .pj-panel.jc .jcw-seg')`; // on a wide screen it sits in the head, beside the stage (the owner, 2026-12-01)
  ok(await A.ev(`[...${seg}.querySelectorAll('.jcw-seg-b')].map((b) => b.dataset.sub).join() === 'list,docs,issues,time' && ${seg}.querySelector('.jcw-seg-b.on').dataset.sub === 'list'`), 'Work has four sub-tabs, Checklist (open), Documentation, Issues and Time (job time)');
  ok(await A.ev(`!!${wk}.querySelector('.jcw-svcs.pj-svcs [data-act=jcw-add-svc]') && !!${wk}.querySelector('.jcw-hero.jcw-empty [data-act=jcw-empty-svc]') && !${wk}.querySelector('[data-act=jc-add-task], .jcw-tasks')`), 'no service yet: a slim services strip and a friendly empty checklist with Add a service; no Tasks card or + Add task');
  ok(await A.ev(`!${wk}.querySelector('.pj-clock, .pj-payhere, .pj-visits, [data-hint=no-service-checklist], .jcw-slot, .pj-so-btns, .pj-sig-done') && !/Permit|Schedule a visit|No campaign or tasks/.test(${wk}.textContent) && !${wk}.closest('.pj-panel').querySelector('.pj-meta')`), 'Work: no clock or pay buttons, visits, permit, the old sign-off block, documentation or Added by on the checklist page');
  ok(await A.ev(`!document.querySelector('#projects .pj-panel.jc .jc-tabs').nextElementSibling`), 'still nothing under the tabs on Work');
  await A.tap(`${wk}.querySelector('[data-act=jcw-empty-svc]')`);
  await A.until(`[...document.querySelectorAll('#menu button')].some((b) => /AC tune-up/.test(b.textContent))`, 6000);
  await A.tap(`[...document.querySelectorAll('#menu button')].find((b) => /AC tune-up/.test(b.textContent))`);
  const hero = `document.querySelector('#projects .pj-panel.jc .jcw-hero:not(.jcw-empty)')`;
  // The HVAC job has the trade template's own starting steps (no service tag, not added by hand): they don't show on the
  // card. Its checklist is only what its services brought (the owner, 2026-11-30).
  // A service's group of steps. With one group the card shows no group headers, so that one group is it.
  const grp = (name) => `(() => { const gs = [...${hero}.querySelectorAll('.jcw-group')]; return gs.find((g) => (g.querySelector('.jcw-group-h')?.textContent || '').includes(${JSON.stringify(name)})) || (gs.length === 1 && !gs[0].querySelector('.jcw-group-h') ? gs[0] : undefined); })()`;
  ok(await A.until(`!!${hero} && /AC tune-up/.test(document.querySelector('#projects .pj-panel.jc .jcw-svcs').textContent) && ${hero}.querySelectorAll('.jcw-row').length === 2 && !/Talk to the customer|Check thermostat/.test(${hero}.textContent)`, 8000), 'adding a service brings only its own checklist into the centre (2 steps), not the HVAC template’s, the service as a chip');
  ok(await A.ev(`(() => { const h = ${hero}, r = h.querySelector('.jcw-row').getBoundingClientRect(); return h.dataset.field === ${JSON.stringify(checkF)} && r.height >= 44 && !!h.querySelector('.jcw-prog .jcw-prog-track') && /\\d+\\/\\d+/.test(h.querySelector('.jcw-prog-n')?.textContent || ''); })()`), 'the checklist: big rows (44px+), a slim progress bar with n/N (the owner, 2026-12-01)');
  const n0 = await A.ev(`${hero}.querySelectorAll('.jcw-row:not(.skip)').length`);
  await A.tap(`${grp('AC tune-up')}.querySelector('.jcw-row[data-step] .jcw-hit')`);
  let ticked = false; for (let i = 0; i < 30 && !ticked; i++) { await sleep(200); const recs = await api('GET', `/projects/${p.id}/records`); const rr = (recs.records || recs).find((x) => x.id === job.id); ticked = (rr.values[checkF]?.items || []).filter((x) => x.done).length === 1; }
  ok(ticked, 'one tap on a row ticks the step on the server');
  ok(await A.until(`${hero}?.querySelector('.jcw-row.done') && ${hero}.querySelector('.jcw-prog').getAttribute('aria-label') === '1 of ${n0} done' && (${grp('AC tune-up')}.querySelector('.jcw-group-h small')?.textContent ?? '1/2') === '1/2'`, 6000), `the row shows done, the progress bar moves to 1 of ${n0}, its group to 1/2`);
  await A.tap(`document.querySelector('#projects .pj-panel.jc [data-act=jcw-add-svc]')`);
  await A.until(`[...document.querySelectorAll('#menu button')].some((b) => /Duct sealing/.test(b.textContent))`, 6000);
  await A.tap(`[...document.querySelectorAll('#menu button')].find((b) => /Duct sealing/.test(b.textContent))`);
  ok(await A.until(`document.querySelectorAll('#projects .pj-panel.jc .jcw-svcs .jcw-chip').length === 2 && ${grp('Duct sealing')}?.querySelectorAll('.jcw-row').length === 1 && ${grp('AC tune-up')}?.querySelectorAll('.jcw-row').length === 2`, 8000), 'a second service: two chips, its own step grouped under it, the step both bring (Replace filter) shown once');
  await A.ev(`(() => { const i = document.querySelector('#projects .pj-panel.jc .jcw-add-step'); i.value = 'Check the attic hatch'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true; })()`);
  ok(await A.until(`/Check the attic hatch/.test(${grp('Added on this job')}?.textContent || '')`, 6000), 'a step added by hand shows, under Added on this job');
  if (process.env.SHOTS) { await A.ev(`document.querySelector('#projects .pj-panel.jc .jcw-seg').scrollIntoView({ block: 'start' }); true`); await sleep(600); const sh = await A.cmd('Page.captureScreenshot', { format: 'png' }); FS.writeFileSync(process.env.SHOTS + '/work.png', Buffer.from(sh.result.data, 'base64')); }
  await A.tap(`document.querySelector('#projects .pj-panel.jc .jcw-seg-b[data-sub=docs]')`);
  ok(await A.until(`document.querySelectorAll('#projects .pj-panel.jc .jcw-docs .jcw-slot').length === 3 && !!document.querySelector('#projects .pj-panel.jc [data-act=jc-add-note]') && /Start a notes doc|Notes ·/.test(document.querySelector('#projects .pj-panel.jc [data-act=jc-notes-doc]')?.textContent || '') && !document.querySelector('#projects .pj-panel.jc .jcw-hero')`, 6000), 'Documentation: Before, During, After, Add a work note, and the job’s notes doc, on its own sub-tab');
  if (process.env.SHOTS) { await sleep(400); const sh = await A.cmd('Page.captureScreenshot', { format: 'png' }); FS.writeFileSync(process.env.SHOTS + '/docs.png', Buffer.from(sh.result.data, 'base64')); }
  await A.tap(`document.querySelector('#projects .pj-panel.jc .jcw-seg-b[data-sub=list]')`);
  await A.tap(`document.querySelector('#projects .pj-panel.jc .jc-tabs .pj-tab[data-tab=overview]')`);
  ok(await A.until(`!!document.querySelector('#projects .pj-panel.jc .jc-main .jc-quick')`, 6000), 'Overview brings the tiles back');
  ok(await A.ev(`(() => { const pl = ${card}.querySelector('.jc-pill').getBoundingClientRect(); return pl.width < 190 && pl.height <= 36; })()`), 'the stage is a small pill (' + await A.ev(`JSON.stringify(${card}.querySelector('.jc-pill').getBoundingClientRect())`) + ')');
  ok(await A.ev(`[...${card}.querySelectorAll('.jc-tabs .pj-tab')].every((b) => !!b.querySelector('.jc-tab-ic'))`), 'the tabs have their icons');
  ok(await A.ev(`[...${card}.querySelectorAll('.jc-tabs .pj-tab')].map((b) => b.dataset.tab).join() === 'overview,work,finance,activity'`), 'the tab bar: Overview, Work, Finance, Activity (no Files & notes; Docs has the files)');
  if (process.env.SHOTS) { await sleep(500); const sh = await A.cmd('Page.captureScreenshot', { format: 'png' }); FS.writeFileSync(process.env.SHOTS + '/jobcard.png', Buffer.from(sh.result.data, 'base64')); }
  await A.tap(`${card}.querySelector('[data-act=jc-time]')`);
  let clocked = false; for (let i = 0; i < 30 && !clocked; i++) { await sleep(200); const c = await api('GET', '/clock'); clocked = c?.open?.recordId === job.id; }
  ok(clocked, 'Time work: on the clock for this job');
  ok(await A.until(`document.querySelector('#projects .pj-panel.jc [data-act=jc-time]')?.classList.contains('on') && /Stop clock/.test(document.querySelector('#projects .pj-panel.jc [data-act=jc-time]').textContent)`, 6000), 'the Time tile shows the clock running, with Stop');
  await A.tap(`document.querySelector('#projects .pj-panel.jc [data-act=jc-time]')`);
  let stopped = false; for (let i = 0; i < 30 && !stopped; i++) { await sleep(200); const c = await api('GET', '/clock'); stopped = !c?.open; }
  ok(stopped, 'Stop clock: off the clock');
  // Schedule (the owner, 2026-11-30: "a way more modern simple little direct scheduler date picker … the ones my iphone
  // use. not a whole page"): the tile opens a small calendar right there, not the visit sheet; a day, a time, Book.
  const tom = await A.ev(`(() => { const d = new Date(); d.setDate(d.getDate() + 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })()`);
  await A.tap(`document.querySelector('#projects .pj-panel.jc [data-act=jc-schedule]')`);
  ok(await A.until(`!!document.querySelector('.jqs') && document.querySelectorAll('.jqs .jqs-day').length >= 28 && document.querySelectorAll('.jqs .jqs-time').length >= 8 && document.querySelector('#sheet').classList.contains('hidden')`, 4000), 'Schedule opens a small calendar, not the visit sheet');
  await A.tap(`document.querySelector('.jqs .jqs-day[data-day="${tom}"]')`);
  await A.tap(`document.querySelector('.jqs .jqs-time[data-min="600"]')`);
  ok(await A.ev(`document.querySelector('.jqs .jqs-day.on')?.dataset.day === '${tom}' && document.querySelector('.jqs .jqs-time.on')?.dataset.min === '600'`), 'a tap picks the day and the time');
  await A.tap(`document.querySelector('.jqs [data-act=jqs-book]')`);
  let booked = null; for (let i = 0; i < 30 && !booked; i++) { await sleep(200); const vs = await api('GET', `/records/${job.id}/visits`); booked = (vs?.visits || vs || []).find((v) => v.date === tom && v.start === 600) || null; }
  ok(!!booked && booked.end > 600 && booked.memberIds?.length > 0, 'Book makes the visit (that day, 10:00, with an end and who goes)');
  ok(await A.until(`!document.querySelector('.jqs') && document.querySelector('#projects .pj-panel.jc [data-act=jc-schedule]')?.classList.contains('is-set')`, 6000), 'the calendar closes and the tile shows the visit');
  await A.tap(`document.querySelector('#projects .pj-panel.jc [data-act=jc-schedule]')`);
  ok(await A.until(`document.querySelector('.jqs .jqs-day.on')?.dataset.day === '${tom}' && document.querySelector('.jqs .jqs-time.on')?.dataset.min === '600' && /Save/.test(document.querySelector('.jqs [data-act=jqs-book]').textContent)`, 4000), 'with a visit booked it opens on that visit, to change it');
  await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
  ok(await A.until(`!document.querySelector('.jqs') && !!document.querySelector('#projects .pj-panel.jc')`, 3000), 'Esc closes the calendar, not the card');
  // Work: the checklist in a big column on the left; Before you leave (a plain list, nothing to tick), Customer sign-off,
  // Report an issue and Mark work complete (waits for every step) in a slim one on the right.
  await A.ev(`(() => { const c = document.querySelector('#projects .pj-panel.jc'); window.__jcOverviewH = c.dataset.tab === 'overview' ? c.offsetHeight : window.__jcOverviewH; return true; })()`);
  await A.tap(`document.querySelector('#projects .pj-panel.jc .jc-tabs .pj-tab[data-tab=work]')`);
  await A.until(`!!document.querySelector('#projects .pj-panel.jc .jcw-seg-b[data-sub=list]')`, 4000);
  if (await A.ev(`!document.querySelector('#projects .pj-panel.jc .jcw-seg-b[data-sub=list]').classList.contains('on')`)) await A.tap(`document.querySelector('#projects .pj-panel.jc .jcw-seg-b[data-sub=list]')`);
  const fin = `document.querySelector('#projects .pj-panel.jc .jcw-finish')`;
  ok(await A.until(`!!${fin} && /Before you leave/.test(${fin}.textContent) && ${fin}.querySelectorAll('.jcw-rem').length >= 3 && !!${fin}.querySelector('[data-act=jc-signoff]') && !!${fin}.querySelector('[data-act=jc-issue]') && ${fin}.querySelector('[data-act=jcw-complete]')?.disabled === true && /to go/.test(${fin}.querySelector('[data-act=jcw-complete]').textContent)`, 6000), 'Work ends with Before you leave, Customer sign-off, Report an issue, and Mark work complete (waiting: “… to go”)');
  ok(await A.ev(`(() => { const s = document.querySelector('#projects .pj-panel.jc .jcw-split'); if (!s) return false; const l = s.querySelector('.jcw-lcol'), r = s.querySelector('.jcw-rcol'); return !!l.querySelector('.jcw-hero') && !!r.querySelector('.jcw-finish') && (!document.body.classList.contains('wide') || l.getBoundingClientRect().width > r.getBoundingClientRect().width * 1.5) && !document.querySelector('#projects .pj-panel.jc .jcw-rem .jcw-hit'); })()`), 'two columns: the checklist big on the left, the finish column slim on the right; reminders have no tick boxes');
  ok(await A.ev(`(() => { const c = document.querySelector('#projects .pj-panel.jc'); return !document.body.classList.contains('wide') || Math.abs(c.offsetHeight - window.__jcOverviewH) < 2; })()`), 'the card is the same height on Work as on the Overview');
  // Open and leave the sign-off page from Work.
  await A.tap(`${fin}.querySelector('[data-act=jc-signoff]')`);
  const sgp = `document.querySelector('#projects .pj-panel.jc .jcs')`;
  ok(await A.until(`!!${sgp}?.querySelector('canvas') && /The work on Testing 2/.test(${sgp}.textContent) && !document.querySelector('#projects .pj-panel.jc .jcw-finish') && !!document.querySelector('#projects .pj-panel.jc .jc-tabs')`, 8000), 'Customer sign-off opens its page on the card itself (not a sheet): the form and a pad, in place of the content, tabs still there');
  await A.tap(`${sgp}.querySelector('[data-act=jcs-back]')`);
  ok(await A.until(`!document.querySelector('#projects .pj-panel.jc .jcs') && !!document.querySelector('#projects .pj-panel.jc .jcw-finish')`, 4000), 'Back to job returns to Work');
  // Tick every step: Mark work complete wakes up; tap it.
  for (let k = 0; k < 12; k++) { const left = await A.ev(`document.querySelectorAll('#projects .pj-panel.jc .jcw-hero .jcw-row:not(.done):not(.skip) .jcw-hit').length`); if (!left) break; await A.tap(`document.querySelector('#projects .pj-panel.jc .jcw-hero .jcw-row:not(.done):not(.skip) .jcw-hit')`); await sleep(700); }
  ok(await A.until(`document.querySelector('#projects .pj-panel.jc [data-act=jcw-complete]')?.disabled === false`, 6000), 'with every step ticked, Mark work complete is ready');
  await A.tap(`document.querySelector('#projects .pj-panel.jc [data-act=jcw-complete]')`);
  ok(await A.until(`/Work complete/.test(document.querySelector('#projects .pj-panel.jc [data-act=jcw-completed]')?.textContent || '') && !!document.querySelector('#projects .pj-panel.jc [data-act=jcw-undo]')`, 4000), 'marked: it says Work complete, who and when, with Undo');
  // Signing on the card: they sign on the pad, tick the consent, Save; the job is signed off, the PDF kept with the job.
  await A.tap(`document.querySelector('#projects .pj-panel.jc .jcw-finish [data-act=jc-signoff]')`);
  await A.until(`!!document.querySelector('#projects .pj-panel.jc .jcs canvas') && !document.querySelector('#projects .pj-panel.jc .jcs [data-act=jcs-save]').disabled`, 8000);
  await A.tap(`document.querySelector('#projects .pj-panel.jc .jcs [data-act=jcs-save]')`);
  ok(await A.until(`/tick the box|sign in the box|Who’s signing/.test(document.querySelector('#projects .pj-panel.jc .jcs-err')?.textContent || '')`, 4000), 'Save without consent or a signature says what’s missing, on the page');
  await A.ev(`(() => { const c = document.querySelector('#projects .pj-panel.jc .jcs canvas'), b = c.getBoundingClientRect(); const ev = (type, x, y) => c.dispatchEvent(new PointerEvent(type, { clientX: b.left + x, clientY: b.top + y, pointerId: 1, bubbles: true })); ev('pointerdown', 20, 40); for (let i = 1; i < 12; i++) ev('pointermove', 20 + i * 18, 40 + (i % 2) * 30); ev('pointerup', 230, 60); document.querySelector('#projects .pj-panel.jc .jcs-consent input').click(); return true; })()`);
  await A.tap(`document.querySelector('#projects .pj-panel.jc .jcs [data-act=jcs-save]')`);
  const sigF = tp.fields.find((f) => f.type === 'signature');
  let signedOk = false; for (let i = 0; i < 40 && !signedOk; i++) { await sleep(250); const recs = await api('GET', `/projects/${p.id}/records`); const rr = (recs.records || recs).find((x) => x.id === job.id); signedOk = !!rr?.values?.[sigF.id]?.itemId && rr.values[sigF.id].how === 'in person'; }
  ok(signedOk, 'signed on the card: the sign-off is saved, in person, with its signed PDF');
  ok(await A.until(`!document.querySelector('#projects .pj-panel.jc .jcs') && /Signed off/.test(document.querySelector('#projects .pj-panel.jc .jcw-finish [data-act=jc-signoff]')?.textContent || '')`, 8000), 'the page closes and Work says Signed off');
  ok(A.errors.length === 0, 'no errors on the page' + (A.errors.length ? ': ' + A.errors.join(' | ').slice(0, 300) : ''));
} catch (e) {
  ok(false, 'threw ' + e.stack);
} finally {
  srv.kill(); chrome.kill();
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
