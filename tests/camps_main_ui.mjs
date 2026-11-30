// Campaigns in the main menu (the owner, 2026-11-29: "campaigns need to be split, one half called checklist … the other
// half to stay being called campaigns and moved to main menu and out of workspaces"; docs/plans/JOBCARD-ROUND.md,
// Phase A). Campaigns is a sidebar item (after Chat), not one of Workspace's tabs; it's lit on its own. Its list leaves
// out checklists (they're the Checklist tool's, column-fe), and + New makes a campaign straight away (no Checklist or
// Campaign choice). On a phone it's in More.
import * as FS from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/campsmain';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5539, APP = `http://127.0.0.1:${PORT}/`, CDP = 9809;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
try { (await import('node:child_process')).execSync(`pkill -f remote-debugging-port=${CDP}`); await sleep(400); } catch {}
FS.rmSync(`${S}/dk/chrome-campsmain`, { recursive: true, force: true });
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${S}/dk/chrome-campsmain`, '--no-first-run', '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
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
  const a = await api()('POST', '/auth', { mode: 'create', workspace: 'Campline ' + t, name: 'Ada Owner', email: `ada${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const ada = api(a.token);
  const st = await ada('GET', '/state');
  await ada('PATCH', '/workspace', { tools: { ...st.workspace.tools, camps: true } });
  await ada('POST', '/campaigns', { name: 'CM Spring push' });
  await ada('POST', '/campaigns', { name: 'CM Truck checklist', type: 'checklist' });
  let A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(a.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && document.querySelectorAll('#tabs > button[data-tab]').length > 2`, 15000);
  const side = `[...document.querySelectorAll('#tabs > button[data-tab]:not(.tab-sub)')].map((b) => b.dataset.tab).join()`;
  ok(await A.until(`(${side}) === 'home,chat,camps,agents,work,apps'`), 'Campaigns is in the main menu, after Chat: ' + await A.ev(side));
  ok(await A.ev(`document.querySelector('#tabs [data-tab=camps]').title === 'Campaigns'`), 'named Campaigns');
  await A.ev(`document.querySelector('#tabs [data-tab=work]').click(); true`);
  ok(await A.until(`!!document.querySelector('#workTabs [data-tab=day]')`) && !(await A.ev(`!!document.querySelector('#workTabs [data-tab=camps]')`)), 'and not one of Workspace’s tabs');
  await A.ev(`document.querySelector('#tabs [data-tab=camps]').click(); true`);
  ok(await A.until(`!document.querySelector('#camps').classList.contains('hidden') && document.querySelector('#tabs [data-tab=camps]').classList.contains('on') && !document.querySelector('#tabs [data-tab=work]').classList.contains('on')`), 'it opens from the menu and is lit there (Workspace isn’t)');
  ok(await A.ev(`getComputedStyle(document.querySelector('#workTabs')).display === 'none' || document.querySelector('#workTabs').hidden`), 'Workspace’s strip isn’t across the top of it');
  const cards = `[...document.querySelectorAll('#camps .camp-card b')].map((b) => b.textContent).join('|')`;
  ok(await A.until(`/CM Spring push/.test(${cards})`, 8000) && !(await A.ev(`/CM Truck checklist/.test(${cards})`)), 'Campaigns lists campaigns, not checklists: ' + await A.ev(cards));
  await A.ev(`[...document.querySelectorAll('#camps .btn')].find((b) => b.textContent.trim() === '+ New').click(); true`);
  ok(await A.until(`!!document.querySelector('#sheet') && /New campaign/.test(document.querySelector('#sheet h2')?.textContent || '')`), '+ New opens New campaign');
  ok(await A.ev(`!document.querySelector('#sheet .cb-kinds') && !!document.querySelector('#sheet .cb-main input')`), 'straight to the campaign (no Checklist or Campaign choice)');
  ok(A.errors.length === 0, 'no errors: ' + A.errors.slice(0, 3).join(' | '));
  // A phone: in More.
  A = await tab(APP);
  await signIn(A, a.token, 'phone');
  await tapGo(A, 'go:more');
  ok(await A.until(`!!document.querySelector('#menuPage [data-go="tab:camps"]')`), 'on a phone it’s in More');
  await A.ev(`document.querySelector('#menuPage [data-go="tab:camps"]').click(); true`);
  ok(await A.until(`!document.querySelector('#camps').classList.contains('hidden') && /CM Spring push/.test(document.querySelector('#camps').textContent) && !/CM Truck checklist/.test(document.querySelector('#camps').textContent)`, 8000), 'and opens there, campaigns only');
  ok(A.errors.length === 0, 'no errors: ' + A.errors.slice(0, 3).join(' | '));
} catch (e) { console.log('FAIL threw', e.stack || e); fails++; }
finally { srv.kill(); chrome.kill(); }
if (fails) console.log(srv.log.slice(-1500));
console.log(fails ? `camps_main_ui: ${fails} failed` : 'camps_main_ui: all passed');
process.exit(fails ? 1 : 0);
