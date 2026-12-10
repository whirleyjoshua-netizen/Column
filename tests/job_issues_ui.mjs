// Job issues in the browser (the owner, 2026-12-02): with the location stubbed to fail, report a stop-work issue from a
// step's menu; Work's Issues switch shows 1; the steps from there on are locked (the server refuses a tick, 409); as the
// owner: Jobs -> Issues -> Assign; Resolve on the card; Dispo "fixed" with a note; then the step ticks and Mark work
// complete is ready. Mac only (Chrome), in run.sh like jobcard_ui.mjs.
import * as FS from 'node:fs';
import WebSocket from '../server/node_modules/ws/index.js';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/job_issues_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5682, CDP = 9790, APP = `http://127.0.0.1:${PORT}/`;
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
  return { ev, until, tap, fill, cmd, errors };
}
try {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(APP + 'api/health')).ok) break; } catch {} await sleep(150); }
  const post = async (p, b, tok) => (await fetch(APP + 'api' + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: JSON.stringify(b) })).json();
  const a = await post('/auth', { mode: 'create', workspace: 'Issues ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const api = async (m, p, b) => { const r = await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + a.token }, body: b ? JSON.stringify(b) : undefined }); return r.json().catch(() => null); };
  const st = await api('GET', '/state');
  await api('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const p = await api('POST', '/projects', { template: 'trades', trades: ['hvac'] });
  const tp = p.types[0];
  const job = await api('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { [tp.primary]: 'Panel swap' } });
  const svc = (await api('POST', '/services', { name: 'Panel work', lines: [], checklist: ['Open the panel', 'Swap the breaker', 'Close up'] }))?.service;
  const checkF = tp.fields.find((f) => f.type === 'checklist')?.id;
  ok(!!job.id && !!svc?.id && !!checkF, '(setup) a job, a service with three steps, and a checklist field');
  const stepsOf = async () => { const recs = await api('GET', `/projects/${p.id}/records`); return (recs.records || recs).find((x) => x.id === job.id)?.values[checkF]?.items || []; };
  const issuesOf = async () => { const y = await api('GET', `/records/${job.id}/issues`); return y?.issues || y || []; };

  const A = await tab('about:blank');
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  // Location fails before the app loads: the sheet must still send (without where they were).
  await A.cmd('Page.addScriptToEvaluateOnNewDocument', { source: `try { Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: (ok, bad) => setTimeout(() => bad && bad({ code: 1, message: 'denied' }), 0), watchPosition: () => 0, clearWatch: () => {} } }); } catch (e) {}` });
  await A.cmd('Page.navigate', { url: APP });
  await A.until(`location.href.startsWith(${JSON.stringify(APP)}) && document.readyState === 'complete'`, 15000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(a.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work], #workTabs [data-tab=projects]')`, 20000); await sleep(800);

  const card = `document.querySelector('#projects .pj-panel.jc')`;
  const openCard = async () => {
    await A.ev(`(document.querySelector('#workTabs [data-tab=projects]') || (document.querySelector('[data-tab=work]').click(), document.querySelector('#workTabs [data-tab=projects]'))).click(); true`);
    await sleep(600);
    if (await A.ev(`!${card}`)) {
      await A.ev(`[...document.querySelectorAll('#projects .bt-tab')].find((x) => /HVAC|Jobs/.test(x.textContent))?.click(); true`);
      await A.tap(`[...document.querySelectorAll('#projects .pj-card-r')].find((c) => /Panel swap/.test(c.textContent))`);
    }
    await A.until(`!!${card}`, 8000);
    await A.tap(`${card}.querySelector('.jc-tabs .pj-tab[data-tab=work]')`);
    await A.until(`${card}.querySelector('.jc-main')?.dataset.tab === 'work' && !!${card}.querySelector('.jcw-seg')`, 6000);
  };
  const sub = async (k) => { await A.tap(`${card}.querySelector('.jcw-seg [data-sub=${k}]')`); };
  const jobsTab = async (k) => {
    await A.ev(`document.querySelector('#workTabs [data-tab=jobs]').click(); true`);
    await A.until(`!!document.querySelector('#tool [data-jb=issues]')`, 10000);
    await A.tap(`document.querySelector('#tool [data-jb=${k}]')`);
  };
  const stepRow = (name) => `[...document.querySelectorAll('#projects .pj-panel.jc .jcw-hero .jcw-row')].find((r) => (r.querySelector('.jcw-text')?.textContent || '').includes(${JSON.stringify(name)}))`;

  await openCard();
  await A.tap(`${card}.querySelector('[data-act=jcw-empty-svc]')`);
  await A.until(`[...document.querySelectorAll('#menu button')].some((b) => /Panel work/.test(b.textContent))`, 6000);
  await A.tap(`[...document.querySelectorAll('#menu button')].find((b) => /Panel work/.test(b.textContent))`);
  ok(await A.until(`!!${stepRow('Open the panel')} && !!${stepRow('Swap the breaker')} && !!${stepRow('Close up')}`, 8000), 'the service brings its three steps onto the card');

  // Report an issue on the first step from its menu: stop work.
  await A.tap(`${stepRow('Open the panel')}.querySelector('.jcw-more-b')`);
  await A.tap(`[...document.querySelectorAll('#menu button')].find((b) => /Report an issue/.test(b.textContent))`);
  ok(await A.until(`!!document.querySelector('[data-act=jci-send]') && !!document.querySelector('[data-act=jci-text]')`, 6000), 'Report an issue opens the issue sheet');
  ok(await A.until(`/Location off/.test(document.querySelector('.jci-loc')?.textContent || '')`, 4000), 'the location failed: the sheet says Location off, and goes on');
  await A.tap(`document.querySelector('[data-act=jci-send]')`);
  ok(await A.until(`/Pick what kind/.test(document.querySelector('.jci-err')?.textContent || '')`, 3000), 'Report it with nothing filled in says what is missing');
  await A.tap(`document.querySelector('[data-act=jci-kind]')`);
  await A.fill(`document.querySelector('[data-act=jci-text]')`, 'Breaker is the wrong size');
  ok(await A.ev(`document.querySelector('[data-act=jci-step]')?.checked === true || !!document.querySelector('[data-act=jci-where][value=steps]')?.checked`), 'the step it was started from is already picked');
  await A.tap(`document.querySelector('[data-act=jci-stop]')`);
  await A.tap(`document.querySelector('[data-act=jci-send]')`);
  let iss = null; for (let i = 0; i < 30 && !iss; i++) { await sleep(200); iss = (await issuesOf())[0] || null; }
  ok(!!iss && iss.stop === true && iss.stage === 'open' && iss.text === 'Breaker is the wrong size' && iss.loc == null, 'the issue is on the server: stop work, open, no location');
  ok(await A.until(`document.querySelector('.jcw-seg [data-sub=issues] small')?.textContent === '1'`, 6000), 'Work’s Issues switch shows 1');

  // The steps from there on are locked.
  await sub('list');
  ok(await A.until(`/locked/.test(${stepRow('Swap the breaker')}?.className || '')`, 6000), 'the next step shows locked');
  await A.tap(`${stepRow('Swap the breaker')}.querySelector('.jcw-hit')`);
  ok(await A.until(`[...document.querySelectorAll('#toasts .toast')].length > 0`, 4000), 'ticking it shows the server’s refusal as a toast');
  ok(!(await stepsOf()).find((x) => x.text === 'Swap the breaker')?.done, 'the step was not ticked on the server (409)');

  // The owner: Jobs -> Issues -> Assign.
  await jobsTab('issues');
  ok(await A.until(`!!document.querySelector('#tool [data-act=jbi-assign]')`, 8000), 'Jobs → Issues lists the issue');
  await A.tap(`document.querySelector('#tool [data-act=jbi-assign]')`);
  await A.tap(`[...document.querySelectorAll('.pp .pj-pick-row')].find((b) => /Rico/.test(b.textContent))`);
  let asg = false; for (let i = 0; i < 30 && !asg; i++) { await sleep(200); const x = (await issuesOf())[0]; asg = x?.stage === 'assigned' && !!x.assignee; }
  ok(asg, 'Assign: the issue is assigned to Rico');

  // Resolve it on the card (its detail).
  await openCard();
  await sub('issues');
  await A.tap(`${card}.querySelector('.jci-row')`);
  await A.tap(`${card}.querySelector('[data-act=jci-resolve]')`);
  await A.until(`!!document.querySelector('#sheet:not(.hidden) textarea')`, 4000);
  await A.fill(`document.querySelector('#sheet textarea')`, 'New breaker on the truck');
  await A.tap(`[...document.querySelectorAll('#sheet .primary-btn')].find((b) => /Resolve/.test(b.textContent))`);
  let res = false; for (let i = 0; i < 30 && !res; i++) { await sleep(200); res = (await issuesOf())[0]?.stage === 'resolved'; }
  ok(res, 'Resolve: the issue is resolved');
  await sub('list');
  ok(/locked/.test(await A.ev(`${stepRow('Swap the breaker')}?.className || ''`)), 'resolved is not dispo’d: the next step is still locked');

  // Dispo: fixed, with a note. Jobs → Issues lists one stage at a time; this one is under Resolved now.
  await jobsTab('issues');
  await A.tap(`document.querySelector('#tool .jbi-seg [data-stage=resolved]')`);
  await A.tap(`document.querySelector('#tool [data-act=jbi-dispo]')`);
  await A.tap(`[...document.querySelectorAll('.pp .pj-pick-row')].find((b) => /Fixed on site/.test(b.textContent))`);
  await A.until(`!!document.querySelector('#sheet:not(.hidden) textarea')`, 4000);
  await A.tap(`[...document.querySelectorAll('#sheet .primary-btn')].find((b) => /Dispo it/.test(b.textContent))`);
  ok(await A.until(`/Add a note/.test(document.querySelector('#sheet .err')?.textContent || '')`, 3000), 'Dispo without a note is refused: “Add a note”');
  await A.fill(`document.querySelector('#sheet textarea')`, 'Swapped for the 200A breaker');
  await A.tap(`[...document.querySelectorAll('#sheet .primary-btn')].find((b) => /Dispo it/.test(b.textContent))`);
  let dis = false; for (let i = 0; i < 30 && !dis; i++) { await sleep(200); const x = (await issuesOf())[0]; dis = x?.stage === 'dispod' && x.dispo === 'fixed'; }
  ok(dis, 'Dispo fixed with a note: the issue is dispo’d');

  // The steps tick again; Mark work complete is ready.
  await openCard();
  await sub('list');
  ok(await A.until(`!/locked/.test(${stepRow('Swap the breaker')}?.className || 'locked')`, 6000), 'the steps are unlocked');
  for (let k = 0; k < 8; k++) { const left = await A.ev(`document.querySelectorAll('#projects .pj-panel.jc .jcw-hero .jcw-row:not(.done):not(.skip) .jcw-hit').length`); if (!left) break; await A.tap(`document.querySelector('#projects .pj-panel.jc .jcw-hero .jcw-row:not(.done):not(.skip) .jcw-hit')`); await sleep(700); }
  // The card shows the steps a service brought or someone added (svc / hand); the board's default steps are still seeded
  // on the server and hidden (JOBCARD-ROUND.md, the logic pass, step 4 stops that).
  let allDone = false; for (let i = 0; i < 20 && !allDone; i++) { allDone = (await stepsOf()).filter((x) => !x.skip && (x.svc || x.hand)).every((x) => x.done); if (!allDone) await sleep(250); }
  ok(allDone, 'every step on the card ticks on the server');
  ok(await A.until(`document.querySelector('#projects .pj-panel.jc [data-act=jcw-complete]')?.disabled === false`, 6000), 'Mark work complete is enabled');
  ok(A.errors.length === 0, 'no errors on the page' + (A.errors.length ? ': ' + A.errors.join(' | ').slice(0, 300) : ''));
} catch (e) {
  ok(false, 'threw ' + e.stack);
} finally {
  srv.kill(); chrome.kill();
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
