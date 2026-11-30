// Jobs → Job Flows as a page like Jobs (the owner, 2026-11-29): the team's trade said at the top, the flows as table rows
// (status, board, steps, jobs running), and a column on the right with + New flow, your trade's templates and saved drafts.
import * as FS from 'node:fs';
import WebSocket from '../server/node_modules/ws/index.js';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/flows_page_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5523, CDP = 9614, APP = `http://127.0.0.1:${PORT}/`;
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
  const a = await api()('POST', '/auth', { mode: 'create', workspace: 'FP ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = api(a.token);
  const st = await rico('GET', '/state');
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const p = await rico('POST', '/projects', { template: 'trades', trades: ['hvac'] });
  const tp = p.types.find((x) => x.key === 'trade_hvac');
  const list = { projectId: p.id, typeId: tp.id };
  const live = await rico('POST', '/job-flows', { name: 'Tune-ups', list, steps: [{ kind: 'client', name: 'Client' }, { kind: 'book', name: 'Book' }, { kind: 'work', name: 'Tune it' }] });
  await rico('POST', `/job-flows/${live.id}/publish`);
  const draft = await rico('POST', '/job-flows', { name: 'Installs', list, steps: [{ kind: 'client', name: 'Client' }, { kind: 'book', name: 'Book' }] });
  await rico('POST', '/jobs', { flowId: live.id, values: { job: 'Chen tune-up' } });

  const A = await tab(APP);
  await A.until(`location.href.startsWith(${JSON.stringify(APP)}) && document.readyState === 'complete'`, 15000);
  await A.ev(`localStorage.setItem('column.token', ${JSON.stringify(JSON.stringify(a.token))}); location.reload(); true`);
  await A.until(`!!document.querySelector('#workTabs [data-tab=jobs]')`, 15000);
  await A.ev(`document.querySelector('#workTabs [data-tab=jobs]').click(); true`);
  await A.tap(TOOL('[data-jb=flows]'));
  // The owner, 2026-11-29: "change the look of the job flows to match the jobs page, more solid rows, spreadsheet look …
  // the new button in the column on the right with the template options and where you can save flows … this page should
  // have the theme you chose stated somewhere: Construction, or HVAC."
  ok(await A.until(`/HVAC/.test(document.querySelector('#tool .jf-trade')?.textContent || '')`), 'the page says the team’s trade: HVAC');
  ok(await A.until(`document.querySelectorAll('#tool .jb-table tr.jf-tr[data-flow]').length === 2`), 'the flows are rows in a table, like Jobs');
  const cell = (id, col) => `document.querySelector('#tool tr[data-flow="${id}"] [data-col=${col}]')?.textContent || ''`;
  ok(await A.ev(`/Live/.test(${cell(live.id, 'status')}) && /Draft/.test(${cell(draft.id, 'status')})`), 'each says Live or Draft');
  ok(await A.ev(`/3/.test(${cell(live.id, 'steps')}) && /1/.test(${cell(live.id, 'jobs')}) && /HVAC/.test(${cell(live.id, 'board')})`), 'with its steps, its running jobs and its board');
  ok(await A.ev(`(() => { const m = document.querySelector('#tool .jb-table-wrap').getBoundingClientRect(), s = document.querySelector('#tool .jf-side').getBoundingClientRect(); return s.left >= m.right - 1; })()`), 'a column on the right');
  ok(await A.ev(`!!document.querySelector('#tool .jf-side [data-act=new-flow]')`), 'with + New flow');
  ok(await A.ev(`[...document.querySelectorAll('#tool .jf-side [data-tpl]')].some((b) => b.dataset.tpl === 'hvac' && /HVAC/.test(b.textContent))`), 'the templates for your trade (HVAC first)');
  ok(await A.ev(`[...document.querySelectorAll('#tool .jf-side .jf-saved [data-flow]')].some((b) => b.dataset.flow === ${JSON.stringify(draft.id)})`), 'and your saved drafts, to finish and publish');
  await A.tap(`document.querySelector('#tool .jf-side [data-tpl=hvac]')`);
  ok(await A.until(`!!document.querySelector('#tool [data-act=use-template]')`, 8000), 'a trade template opens its preview, with Use this template');
  await A.tap(`document.querySelector('#tool .jb-back')`);
  ok(await A.until(`!!document.querySelector('#tool .jf-side')`, 5000), 'and back goes to Job Flows');
  await A.tap(`document.querySelector('#tool .jf-side [data-act=new-flow]')`);
  ok(await A.until(`!document.querySelector('#tool .jf-side')`, 5000), '+ New flow opens the template gallery');
  await A.tap(`document.querySelector('#tool .jb-back')`);
  await A.until(`!!document.querySelector('#tool .jf-side')`, 5000);
  await A.tap(`document.querySelector('#tool tr[data-flow="${live.id}"] .jb-main')`);
  ok(await A.until(`!document.querySelector('#tool tr[data-flow]')`, 5000), 'a row opens the flow');
  ok(!A.errors.length, 'no page errors' + (A.errors.length ? ': ' + A.errors.join(' / ') : ''));
} catch (e) { ok(false, 'threw: ' + e.stack); }
srv.kill(); chrome.kill();
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
