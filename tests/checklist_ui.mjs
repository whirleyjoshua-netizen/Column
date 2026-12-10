// Tools → Checklist in the app (JOBCARD-ROUND.md Phase A): build and save one (add, move), Start it and tick it,
// Running lists it, + To a job puts it on a job's Checklist, and the service editor picks a saved one or makes one.
import * as FS from 'node:fs';
import WebSocket from '../server/node_modules/ws/index.js';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/checklist_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5527, CDP = 9615, APP = `http://127.0.0.1:${PORT}/`;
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
  const a = await api()('POST', '/auth', { mode: 'create', workspace: 'CK ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = api(a.token);
  const st = await rico('GET', '/state');
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const p = await rico('POST', '/projects', { template: 'trades', trades: ['hvac'] });
  const tp = p.types.find((x) => x.key === 'trade_hvac');
  const checkF = tp.fields.find((f) => f.type === 'checklist').id;
  const job = await rico('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { job: 'Chen tune-up' } });
  const item = (await rico('POST', '/job-items', { name: 'Tune-up', price: 12900 })).item;

  const A = await tab(APP);
  await A.until(`location.href.startsWith(${JSON.stringify(APP)}) && document.readyState === 'complete'`, 15000);
  await A.ev(`localStorage.setItem('column.token', ${JSON.stringify(JSON.stringify(a.token))}); location.reload(); true`);
  await A.until(`!!document.querySelector('#tabs [data-tab=tools]')`, 15000);
  const type = (sel, v) => A.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const enter = (sel) => A.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true; })()`);

  // Tools → Checklist (JOBCARD-ROUND.md: "a list of tasks … a tool: basic building, can be saved").
  await A.ev(`document.querySelector('#tabs [data-tab=tools]').click(); true`);
  ok(await A.until(`!!document.querySelector('#menu [data-tool=checklist], #tool [data-tool=checklist]')`), 'Tools lists Checklist');
  await A.ev(`document.querySelector('#menu [data-tool=checklist], #tool [data-tool=checklist]').closest('button').click(); true`);
  // It opens in the split, like the other tools (the owner, 2026-12-02), drawn in the job card's checklist look.
  const CL = (sel) => `document.querySelector('#split ${sel}')`;
  ok(await A.until(`[...document.querySelectorAll('#split [data-cls]')].map((b) => b.dataset.cls).join() === 'saved,running' && document.body.classList.contains('split-on')`), 'Checklist opens in the split, with Saved and Running');
  await A.tap(CL('[data-act=new-checklist]'));
  // The builder is a page in the tool, the job card's rows: name at the top, Add a step at the foot, Save.
  await A.until(`!!document.querySelector('#split .clb input[name=clsname]')`);
  await type('#split input[name=clsname]', 'Truck check');
  for (const x of ['Oil', 'Tires', 'Lights']) { await type('#split input[name=clsnew]', x); await enter('#split input[name=clsnew]'); await A.until(`!!document.querySelector('#split input[name=clsnew]') && document.querySelector('#split input[name=clsnew]').value === ''`, 3000); }
  ok(await A.until(`document.querySelectorAll('#split .clb-row').length === 3 && /3 steps/.test(document.querySelector('#split .clb-count')?.textContent || '')`), 'steps are added one by one, as the job card’s rows');
  await A.tap(`document.querySelectorAll('#split .clb-row')[1].querySelector('[aria-label="Move up"]')`);
  ok(await A.until(`[...document.querySelectorAll('#split .clb-row .jcw-text')].map((i) => i.textContent).join() === 'Tires,Oil,Lights'`, 3000), 'and moved (Tires up)');
  await A.tap(CL('[data-act=cls-save]'));
  ok(await A.until(`[...document.querySelectorAll('#split .cls-card')].some((c) => /Truck check/.test(c.textContent) && /3 steps/.test(c.textContent))`), 'the saved checklist shows as a card');
  const cl = (await rico('GET', '/checklists')).checklists.find((x) => x.name === 'Truck check');
  ok(cl?.items.map((x) => x.text).join() === 'Tires,Oil,Lights', 'saved in that order');

  // Start it, tick it.
  await A.tap(CL(`.cls-card[data-checklist="${cl.id}"] [data-act=cls-start]`));
  await A.until(`!!document.querySelector('#sheet select[name=clswho]')`);
  await A.tap(`document.querySelector('#sheet .btns .primary-btn')`);
  ok(await A.until(`document.querySelectorAll('#split .cls-item').length === 3 && (document.querySelector('#split .clt-runview .jcw-prog')?.textContent || '').includes('0/3')`), 'Start opens the running checklist: 0/3');
  await A.tap(`document.querySelector('#split .cls-item .jcw-hit')`);
  ok(await A.until(`(document.querySelector('#split .clt-runview .jcw-prog')?.textContent || '').includes('1/3')`), 'ticking one: 1/3');
  const s2 = await rico('GET', '/state');
  const run = s2.campaigns.find((c) => c.type === 'checklist' && c.name === 'Truck check');
  ok(!!run && s2.tasks.filter((x) => s2.goals.some((g) => g.campaignId === run.id && g.id === x.goalId) && x.done).length === 1, 'the task is done on the server');
  await A.tap(`document.querySelector('#split .jb-back')`);
  ok(await A.until(`!!document.querySelector('#split .cls-tr[data-run="${run?.id}"]') && document.querySelector('#split .cls-tr[data-run="${run?.id}"]').textContent.includes('1/3')`), 'Running lists it with 1/3');

  // Add it to a job.
  await A.tap(CL('[data-cls=saved]'));
  await A.tap(CL(`.cls-card[data-checklist="${cl.id}"] [data-act=cls-apply]`));
  // + To a job is a small list beside the button now (pickPop), not a sheet.
  ok(await A.until(`!!document.querySelector('.pp .pj-pick-row') && !document.querySelector('#sheet:not(.hidden) .sheet')`, 8000), '+ To a job opens a small list beside the button');
  // The test team has one job, so it is the first row.
  await A.tap(`[...document.querySelectorAll('.pp .pj-pick-row')][0]`);
  await sleep(800);
  const jr = (await rico('GET', `/projects/${p.id}/records`)).find((r) => r.id === job.id);
  ok(['Tires', 'Oil', 'Lights'].every((x) => (jr?.values[checkF]?.items || []).some((i) => i.text === x)), '+ To a job puts its items on the job’s Checklist');

  // A service's checklist: pick a saved one, or make one there.
  await A.ev(`document.querySelector('#workTabs [data-tab=jobs]').click(); true`);
  await A.tap(TOOL('[data-jb=services]'));
  await A.tap(TOOL('[data-act=new-service]'));
  // The service editor is a card now (the owner, 2026-12-02): its checklist is picked from a small list of the saved ones,
  // or made right there (name and steps), saved into the Checklist tool and picked.
  await A.until(`!!document.querySelector('#svcEd input[name=svcname]')`, 8000);
  await type('#svcEd input[name=svcname]', 'AC tune-up');
  await A.pick(`document.querySelector('#svcEd .svc-add')`, item.id);
  await A.tap(`document.querySelector('#svcEd [data-act=svc-pick-cl]')`);
  await A.until(`[...document.querySelectorAll('.pp .pp-row')].some((b) => /Truck check/.test(b.textContent))`, 8000);
  await A.tap(`[...document.querySelectorAll('.pp .pp-row')].find((b) => /Truck check/.test(b.textContent))`);
  ok(await A.until(`document.querySelectorAll('#svcEd .svc-cl-peek li').length === 3`), 'picking a saved checklist shows its steps, as a little checklist card');
  await A.tap(`document.querySelector('#svcEd [data-act=svc-pick-cl]')`);
  await A.until(`[...document.querySelectorAll('.pp .pp-row')].some((b) => /Create one here/.test(b.textContent))`);
  await A.tap(`[...document.querySelectorAll('.pp .pp-row')].find((b) => /Create one here/.test(b.textContent))`);
  await A.until(`!!document.querySelector('#svcEd input[name=nclitems]')`);
  ok(await A.ev(`document.querySelector('#svcEd input[name=nclname]').value === 'AC tune-up'`), 'Create one here starts with the service’s name');
  for (const t of ['Check refrigerant', 'Clean coils']) { await type('#svcEd input[name=nclitems]', t); await A.ev(`document.querySelector('#svcEd input[name=nclitems]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) || true`); }
  await A.tap(`document.querySelector('#svcEd [data-act=svc-make-cl]')`);
  ok(await A.until(`/AC tune-up/.test(document.querySelector('#svcEd .sve-cl-card b')?.textContent || '') && document.querySelectorAll('#svcEd .svc-cl-peek li').length === 2`), 'and it’s saved and picked');
  await A.tap(`document.querySelector('#svcEd [data-act=svc-save]')`);
  ok(await A.until(`[...document.querySelectorAll('#tool .svc-card')].some((c) => /AC tune-up/.test(c.textContent) && /2 steps · AC tune-up/.test(c.textContent))`), 'the service card says its checklist');
  const svc = (await rico('GET', '/services')).services.find((x) => x.name === 'AC tune-up');
  ok(svc?.checklistItems?.join() === 'Check refrigerant,Clean coils', 'the service carries it');
  ok((await rico('GET', '/checklists')).checklists.some((x) => x.name === 'AC tune-up'), 'and it’s in Tools → Checklist too');
  ok(!A.errors.length, 'no page errors' + (A.errors.length ? ': ' + A.errors.join(' / ') : ''));
} catch (e) { ok(false, 'threw: ' + e.stack); }
srv.kill(); chrome.kill();
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
