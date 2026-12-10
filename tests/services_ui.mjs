// Services in the app (the owner, 2026-11-29): Jobs → Services, a service made from Items with a checklist, length and
// flow; New job as client (found or added), services, details; the service's length on a new visit; + Add a service on a
// job's price lines.
import * as FS from 'node:fs';
import WebSocket from '../server/node_modules/ws/index.js';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/services_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5522, CDP = 9613, APP = `http://127.0.0.1:${PORT}/`;
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: APP.slice(0, -1), DATA_DIR: DIR + '/data', MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1' }, stdio: 'ignore' }); // one job a request: the app has to repeat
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
  const a = await api()('POST', '/auth', { mode: 'create', workspace: 'SV ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = api(a.token);
  let st = await rico('GET', '/state');
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const p = await rico('POST', '/projects', { template: 'trades', trades: ['hvac'] });
  const tp = p.types.find((x) => x.key === 'trade_hvac');
  const itemsF = tp.fields.find((f) => f.type === 'items').id, checkF = tp.fields.find((f) => f.type === 'checklist').id;
  const labour = (await rico('POST', '/job-items', { name: 'Tune-up labour', price: 12900 })).item;
  const filter = (await rico('POST', '/job-items', { name: 'Filter', price: 2400, unit: 'each' })).item;
  const flow = await rico('POST', '/job-flows', { name: 'Tune-ups', list: { projectId: p.id, typeId: tp.id }, steps: [{ kind: 'client', name: 'Client' }, { kind: 'book', name: 'Book' }] });
  await rico('POST', `/job-flows/${flow.id}/publish`);
  await rico('POST', '/contacts', { name: 'Dee Chen', address: '1 Elm St' });

  const A = await tab(APP);
  await A.until(`location.href.startsWith(${JSON.stringify(APP)}) && document.readyState === 'complete'`, 15000);
  await A.ev(`localStorage.setItem('column.token', ${JSON.stringify(JSON.stringify(a.token))}); location.reload(); true`);
  await A.until(`!!document.querySelector('#workTabs [data-tab=jobs]')`, 15000);
  await A.ev(`document.querySelector('#workTabs [data-tab=jobs]').click(); true`);
  ok(await A.until(`['jobs', 'map', 'issues', 'services', 'flows'].join() === [...document.querySelectorAll('#tool [data-jb]')].map((x) => x.dataset.jb).join()`), 'an owner’s Jobs has Jobs, Map, Services and Job Flows');

  // Making a service.
  await A.tap(TOOL('[data-jb=services]'));
  await A.tap(TOOL('[data-act=new-service]'));
  ok(await A.until(`!!document.querySelector('#svcEd input[name=svcname]')`), '+ New service opens the editor, a card like the job card');
  const type = (sel, v) => A.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await type('#svcEd input[name=svcname]', 'AC tune-up');
  await type('#svcEd input[name=svcicon]', '❄️');
  await A.until(`[...document.querySelectorAll('#svcEd .svc-add option')].length >= 3`);
  await A.pick(`document.querySelector('#svcEd .svc-add')`, labour.id);
  await A.pick(`document.querySelector('#svcEd .svc-add')`, filter.id);
  await type('#svcEd .svc-line[data-item="' + filter.id + '"] .svc-qty', '2');
  ok(await A.until(`document.querySelector('#svcEd .svc-total')?.textContent === '$177.00'`), 'its lines come from Items and add up: 1 × $129 + 2 × $24 = ' + await A.ev(`document.querySelector('#svcEd .svc-total')?.textContent`));
  await type('#svcEd textarea[name=svcsteps]', 'Check refrigerant\nReplace filter');
  await type('#svcEd input[name=svchrs]', '1');
  await type('#svcEd input[name=svcmins]', '30');
  await A.pick(`document.querySelector('#svcEd select[name=svcflow]')`, flow.id);
  await A.tap(`document.querySelector('#svcEd [data-act=svc-save]')`);
  ok(await A.until(`!!document.querySelector('#tool .svc-card') && /AC tune-up/.test(document.querySelector('#tool .svc-card').textContent) && /\\$177\\.00/.test(document.querySelector('#tool .svc-card').textContent) && /1 h 30 min/.test(document.querySelector('#tool .svc-card').textContent)`), 'the service shows as a card: name, $177, 1 h 30 min');
  const svc = (await rico('GET', '/services')).services[0];
  ok(svc?.flowId === flow.id && svc.checklist.length === 2 && svc.minutes === 90, 'saved with its checklist, length and flow');

  // A service whose item doesn't exist yet (the owner, 2026-11-29: "turn the service into an item from that page so they
  // wouldn't have to leave and go make an item in the money page"): + New item makes it in Items and puts it on the service.
  await A.tap(TOOL('[data-act=new-service]'));
  await A.until(`!!document.querySelector('#svcEd input[name=svcname]')`);
  await type('#svcEd input[name=svcname]', 'Duct cleaning');
  await A.tap(`document.querySelector('#svcEd [data-act=svc-new-item]')`);
  ok(await A.until(`document.querySelector('#svcEd input[name=niname]')?.value === 'Duct cleaning'`), '+ New item starts with the service’s name (a service with no lines yet)');
  await type('#svcEd input[name=niprice]', '249.50');
  await type('#svcEd input[name=niunit]', 'job');
  await A.tap(`document.querySelector('#svcEd [data-act=svc-make-item]')`);
  ok(await A.until(`document.querySelectorAll('#svcEd .svc-line').length === 1 && document.querySelector('#svcEd .svc-total')?.textContent === '$249.50'`), 'Add item puts it on the service: $249.50');
  const madeItem = (await rico('GET', '/job-items')).items?.find((x) => x.name === 'Duct cleaning');
  ok(madeItem?.price === 24950 && madeItem.unit === 'job', 'and it’s in Money → Items at $249.50 a job');
  await A.tap(`document.querySelector('#svcEd [data-act=svc-save]')`);
  ok(await A.until(`[...document.querySelectorAll('#tool .svc-card')].some((c) => /Duct cleaning/.test(c.textContent) && /\\$249\\.50/.test(c.textContent))`), 'the service saves with it');
  ok((await rico('GET', '/services')).services.find((x) => x.name === 'Duct cleaning')?.lines[0]?.itemId === madeItem?.id, 'its line is that item');

  // New job: a brand-new client, the service, details.
  await A.tap(TOOL('[data-jb=jobs]'));
  await A.tap(TOOL('[data-act=new-job]'));
  ok(await A.until(`!!document.querySelector('#sheet input[name=njclient]') && document.querySelectorAll('#sheet .nj-step').length === 3`), 'New job: 1 Client, 2 Services, 3 Details');
  await type('#sheet input[name=njclient]', 'Dee');
  ok(await A.until(`[...document.querySelectorAll('#sheet .nj-hits [data-contact]')].some((b) => /Dee Chen/.test(b.textContent))`), 'typing finds the contact');
  await type('#sheet input[name=njclient]', 'Pat Lee');
  await A.tap(`document.querySelector('#sheet [data-act=new-client]')`);
  ok(await A.until(`!!document.querySelector('#sheet input[name=njphone]')`), 'or adds a new client');
  await type('#sheet input[name=njphone]', '702-555-0101');
  await type('#sheet input[name=njaddress]', '9 Oak Ave');
  await A.tap(`document.querySelector('#sheet .nj-svc[data-svc="${svc.id}"]')`);
  ok(await A.until(`document.querySelector('#sheet .nj-svc[data-svc="${svc.id}"]')?.getAttribute('aria-pressed') === 'true' && /\\$177\\.00 on the job/.test(document.querySelector('#sheet .nj-sum')?.textContent) && /about 1 h 30 min/.test(document.querySelector('#sheet .nj-sum')?.textContent)`), 'picking the service shows what it adds: $177, about 1 h 30 min');
  ok(await A.ev(`document.querySelector('#sheet select[name=njflow]')?.value === ${JSON.stringify(flow.id)}`), 'its flow is picked');
  ok(await A.ev(`document.querySelector('#sheet input[name=jobname]')?.value === 'Pat Lee · AC tune-up'`), 'the job is named from the client and service: ' + await A.ev(`document.querySelector('#sheet input[name=jobname]')?.value`));
  await A.tap(`document.querySelector('#sheet .btns .primary-btn')`);
  ok(await A.until(`!document.querySelector('#sheet input[name=njclient]')`, 10000), 'Start the job');
  const jobs = (await rico('GET', '/jobs')).jobs;
  const j = jobs.find((x) => x.name === 'Pat Lee · AC tune-up');
  const jflow = j && (await rico('GET', `/jobs/${j.id}/run`)).run?.flowId;
  ok(!!j && j.client?.name === 'Pat Lee' && j.total === 12900 + 2 * 2400 && jflow === flow.id, 'the job: Pat Lee, $177, on the Tune-ups flow: ' + JSON.stringify(j && { c: j.client?.name, total: j.total, flow: jflow === flow.id }));
  const pat = (await rico('GET', '/contacts')).contacts?.find?.((c) => c.name === 'Pat Lee') || (await rico('GET', '/contacts')).find?.((c) => c.name === 'Pat Lee');
  ok(pat?.phone && /9 Oak/.test(pat.address || ''), 'Pat Lee is in Contacts with the phone and address');
  const rec = (await rico('GET', `/projects/${p.id}/records`)).find?.((r) => r.id === j?.id);
  ok(rec && (rec.values[checkF]?.items || []).map((x) => x.text).join('|') === 'Check refrigerant|Replace filter' && rec.serviceIds?.[0] === svc.id, 'its checklist is the service’s, and it knows its service');

  // Booking its visit: the service's 1 h 30 min.
  // The owner's job card: the Overview's Schedule tile picks a day and time; More options opens the visit sheet.
  const BOOK = `document.querySelector('#projects .pj-panel [data-act=jc-schedule]')`;
  await A.tap(`document.querySelector('#projects [data-tab=overview]')`);
  if (await A.until(`!!(${BOOK})`, 8000)) {
    await A.tap(BOOK);
    await A.tap(`document.querySelector('.jqs [data-act=jqs-more]')`);
    ok(await A.until(`(() => { const t = [...document.querySelectorAll('#sheet input[type=time]')]; if (t.length < 2) return false; const m = (v) => +v.slice(0, 2) * 60 + +v.slice(3, 5); return m(t[1].value) - m(t[0].value) === 90; })()`), 'a new visit lasts the service’s 1 h 30 min');
    for (const type2 of ['keyDown', 'keyUp']) await A.cmd('Input.dispatchKeyEvent', { type: type2, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  } else ok(false, 'the open job has a way to book a visit');

  // + Add a service on a job's price lines (Pat Lee's job, open): its lines again, after the two it has.
  await sleep(400);
  await A.tap(`document.querySelector('#projects [data-tab=finance]')`);
  await A.tap(`document.querySelector('#projects .jcfin-b[data-fin=quote]')`);
  if (await A.until(`!!document.querySelector('#projects .pj-from-svc')`, 8000)) {
    await A.tap(`document.querySelector('#projects .pj-from-svc')`);
    await A.tap(`[...document.querySelectorAll('#menu button, .menu button, [role=menu] button')].find((b) => /AC tune-up/.test(b.textContent))`);
    await sleep(1800);
    const r2 = (await rico('GET', `/projects/${p.id}/records`)).find?.((r) => r.id === j?.id);
    ok((r2?.values[itemsF]?.rows || []).map((x) => x.desc).join() === 'Tune-up labour,Filter,Tune-up labour,Filter', '+ Add a service adds its lines to a job’s price lines, and saves them: ' + JSON.stringify((r2?.values[itemsF]?.rows || []).map((x) => x.desc)));
  } else ok(false, 'a job’s price lines have + Add a service');
  ok(!A.errors.length, 'no page errors' + (A.errors.length ? ': ' + A.errors.join(' / ') : ''));
} catch (e) { ok(false, 'threw: ' + e.stack); }
srv.kill(); chrome.kill();
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
