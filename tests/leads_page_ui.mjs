// Leads (the owner, 2026-11-29: Contacts "rename it to leads … condense the left groups column … slimmer … the title at
// the top of the page can go. all the titles on all the pages can go … a slim side bar within … a tab for leads, a tab
// for clients, a + for users to add any custom contact list … and a page, admin or privilege only, called Lead gen").
// Workspace's Contacts tab is Leads. Its own slim column: Leads, Clients, Everyone, then the team's lists with +, and
// Lead gen at the foot for owners and admins (where leads come from, how many became clients, and where they come in).
// Full-size pages have no title across the top (the ✕ stays; the name is still there for screen readers).
import * as FS from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/leadspage';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5537, APP = `http://127.0.0.1:${PORT}/`, CDP = 9807;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
try { (await import('node:child_process')).execSync(`pkill -f remote-debugging-port=${CDP}`); await sleep(400); } catch {}
FS.rmSync(`${S}/dk/chrome-leadspage`, { recursive: true, force: true });
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${S}/dk/chrome-leadspage`, '--no-first-run', '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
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
  const a = await api()('POST', '/auth', { mode: 'create', workspace: 'Leadline ' + t, name: 'Ada Owner', email: `ada${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const ada = api(a.token);
  let st = await ada('GET', '/state');
  await ada('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true, contacts: true } });
  await ada('PATCH', '/workspace', { memberAccess: { contacts: true } }); // members may open Leads
  const samA = await api()('POST', '/auth', { mode: 'join', workspace: st.workspace.name, code: st.workspace.inviteCode, name: 'Sam Field', email: `sam${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  const mk = async (b) => { const r = await ada('POST', '/contacts', b); return r.contact || r; };
  const ann = await mk({ name: 'LD-Ann Client', email: `ann${t}@t.test`, source: 'Website' });
  await mk({ name: 'LD-Lee Lead', phone: '480-555-0102', stage: 'New', source: 'Website' });
  await mk({ name: 'LD-Vic Angi', phone: '480-555-0103', stage: 'New', source: 'Angi' });
  await mk({ name: 'LD-Val Vendor', email: `val${t}@t.test` });
  const pj = (await ada('POST', '/projects/defaults', {})).projects.find((p) => p.kind === 'job');
  await ada('POST', `/projects/${pj.id}/records`, { typeId: pj.types[0].id, values: { name: 'LD-JOB', customer: ann.id } });

  let A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(a.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 15000);
  await A.ev(`(document.querySelector('#side [data-tab=work]') || document.querySelector('[data-tab=work]')).click(); true`);
  ok(await A.until(`document.querySelector('#workTabs [data-tab=contacts]')?.textContent.trim() === 'Leads'`), 'Workspace’s Contacts tab is Leads');
  await A.ev(`document.querySelector('#workTabs [data-tab=contacts]').click(); true`);
  ok(await A.until(`!!document.querySelector('#tool .ld-rail')`, 8000), 'Leads has its own column');
  ok(await A.ev(`(() => { const t = document.querySelector('#tool > h2 .tool-title'); const r = t?.getBoundingClientRect(); return !!t && t.textContent === 'Leads' && (r.width <= 1 || r.height <= 1) && document.querySelector('#tool > h2 [aria-label=Close]').getBoundingClientRect().width > 0; })()`), 'no title across the top (its name is still there for screen readers; ✕ stays)');
  const rw = await A.ev(`Math.round(document.querySelector('#tool .ld-rail').getBoundingClientRect().width)`);
  ok(rw >= 130 && rw <= 160, 'a slim column: ' + rw + 'px');
  ok(await A.ev(`(() => { const r = document.querySelector('#tool .ld-rail').getBoundingClientRect(), t = document.querySelector('#tool').getBoundingClientRect(); return Math.abs(r.left - t.left) <= 1 && getComputedStyle(document.querySelector('#tool .ld-rail')).borderTopLeftRadius === '0px'; })()`), 'attached to the page’s left edge, not a floating card');
  ok(await A.ev(`document.querySelector('#tool .ct-main').getBoundingClientRect().width >= document.querySelector('#tool').getBoundingClientRect().width - 200`), 'the people use the rest of the page');
  const rail = `[...document.querySelectorAll('#tool .ld-rail [data-view]')].map((b) => b.dataset.view)`;
  ok(await A.ev(`(${rail}).join() === 'leads,clients,all,leadgen'`), 'Leads, Clients, Everyone, and Lead gen at the foot: ' + await A.ev(`(${rail}).join()`));
  ok(await A.ev(`!!document.querySelector('#tool .ld-rail .ld-add')`), 'a + for lists');
  const names = `[...document.querySelectorAll('#tool .contact-row .contact-name')].map((b) => b.textContent.trim()).filter((x) => /^LD-/.test(x)).sort().join('|')`;
  ok(await A.until(`document.querySelector('#tool .ld-rail [data-view=leads]').classList.contains('on') && (${names}) === 'LD-Lee Lead|LD-Vic Angi'`, 8000), 'it opens on Leads: ' + await A.ev(names));
  ok(await A.ev(`!document.querySelector('#tool .ct-kinds')`), 'no All · Clients · Leads switch any more (the column is it)');
  // Speed to lead: leads nobody has answered yet say how long they've waited, with Reached.
  const vicRow = `[...document.querySelectorAll('#tool .contact-row')].find((r) => /LD-Vic/.test(r.textContent))`;
  ok(await A.ev(`!!${vicRow}.querySelector('.ld-wait') && /waiting/i.test(${vicRow}.querySelector('.ld-wait').textContent) && !!${vicRow}.querySelector('.ld-reached')`), 'a lead nobody has answered says it’s waiting, with ✓ Reached');
  await A.ev(`${vicRow}.querySelector('.ld-reached').click(); true`);
  ok(await A.until(`!${vicRow}.querySelector('.ld-wait')`, 8000), 'Reached: no longer waiting');
  ok(((await ada('GET', '/contacts')).contacts || []).find((x) => x.name === 'LD-Vic Angi')?.firstTouch?.how === 'call', 'and kept as reached by a call');
  await A.ev(`document.querySelector('#tool .ld-rail [data-view=clients]').click(); true`);
  ok(await A.until(`(${names}) === 'LD-Ann Client'`, 8000), 'Clients: Ann');
  await A.ev(`document.querySelector('#tool .ld-rail [data-view=all]').click(); true`);
  ok(await A.until(`(${names}) === 'LD-Ann Client|LD-Lee Lead|LD-Val Vendor|LD-Vic Angi'`), 'Everyone');
  // + a list of your own.
  await A.ev(`document.querySelector('#tool .ld-rail .ld-add').click(); true`);
  await A.until(`!!document.querySelector('#sheet input')`);
  await A.ev(`(() => { const i = document.querySelector('#sheet input'); i.value = 'LD Vendors'; i.dispatchEvent(new Event('input')); document.querySelector('#sheet .btns .primary-btn').click(); return true; })()`);
  ok(await A.until(`[...document.querySelectorAll('#tool .ld-rail .ld-list')].some((b) => /LD Vendors/.test(b.textContent))`, 8000), '+ makes a list, in the column');
  ok(await A.until(`[...document.querySelectorAll('#tool .ld-rail .ld-list')].find((b) => /LD Vendors/.test(b.textContent)).classList.contains('on')`), 'and opens it');
  // Lead gen.
  await A.ev(`document.querySelector('#tool .ld-rail [data-view=leadgen]').click(); true`);
  ok(await A.until(`!!document.querySelector('#tool .ld-gen')`, 8000), 'Lead gen opens');
  const src = await A.ev(`[...document.querySelectorAll('#tool .ld-gen .ld-src-row[data-src]')].map((r) => r.dataset.src + ':' + r.querySelector('.ld-n').textContent + ':' + r.querySelector('.ld-won').textContent).join('|')`);
  ok(/Website:2:1/.test(src) && /Angi:1:0/.test(src), 'where leads came from: how many, and how many became clients: ' + src);
  ok(await A.ev(`document.querySelectorAll('#tool .ld-gen .ld-way').length >= 3`), 'and the ways leads come in, each with what to do');
  ok(await A.until(`!!document.querySelector('#tool .ld-speed') && /Speed to lead/i.test(document.querySelector('#tool .ld-speed').textContent) && document.querySelectorAll('#tool .ld-speed .ld-wait-row').length === 1 && /LD-Lee/.test(document.querySelector('#tool .ld-speed .ld-wait-row').textContent)`, 8000), 'Speed to lead: how fast leads hear back, and who’s still waiting (Lee)');
  ok(await A.until(`!!document.querySelector('#tool .ld-reply input[name=lr-on]')`, 8000), 'the instant reply, with a switch');
  await A.ev(`(() => { const s = document.querySelector('#tool .ld-reply input[name=lr-subject]'); s.value = 'LD thanks {first_name}'; s.dispatchEvent(new Event('input')); const o = document.querySelector('#tool .ld-reply input[name=lr-on]'); o.click(); return true; })()`);
  await A.ev(`document.querySelector('#tool .ld-reply .ld-reply-save').click(); true`);
  let lr = null; for (let i = 0; i < 30 && !lr?.on; i++) { lr = await ada('GET', '/lead-reply'); if (!lr?.on) await sleep(200); }
  ok(lr?.on === true && lr.subject === 'LD thanks {first_name}', 'switched on and saved, in your words: ' + JSON.stringify(lr).slice(0, 100));
  await sleep(400); await A.shot('leads-gen');
  ok(A.errors.length === 0, 'no errors: ' + A.errors.slice(0, 3).join(' | '));
  // Other pages have no title either.
  await A.ev(`document.querySelector('#workTabs [data-tab=jobs]')?.click(); true`);
  ok(await A.until(`!!document.querySelector('#tool > h2 .tool-title') && document.querySelector('#tool > h2 .tool-title').getBoundingClientRect().width <= 1`, 8000), 'Jobs: no title across the top either');
  // A member: no Lead gen.
  A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.clear(); localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(samA.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 15000);
  await A.ev(`(document.querySelector('#side [data-tab=work]') || document.querySelector('[data-tab=work]')).click(); true`);
  await A.until(`!!document.querySelector('#workTabs [data-tab=contacts]')`);
  await A.ev(`document.querySelector('#workTabs [data-tab=contacts]').click(); true`);
  ok(await A.until(`!!document.querySelector('#tool .ld-rail')`, 8000) && !(await A.ev(`!!document.querySelector('#tool .ld-rail [data-view=leadgen]')`)), 'a member has no Lead gen');
  ok(await A.ev(`!!document.querySelector('#tool .ld-rail .ld-add')`), 'but makes lists of their own (+)');
  // A phone: the column is a row.
  A = await tab(APP);
  await signIn(A, a.token, 'phone');
  await tapGo(A, 'go:more');
  await A.until(`!!document.querySelector('#menuPage [data-go="tab:contacts"]')`);
  ok(await A.ev(`/Leads/.test(document.querySelector('#menuPage [data-go="tab:contacts"]').textContent)`), 'More lists it as Leads');
  await A.ev(`document.querySelector('#menuPage [data-go="tab:contacts"]').click(); true`);
  ok(await A.until(`!!document.querySelector('#tool .ld-rail')`, 8000), 'on a phone too');
  ok(await A.ev(`getComputedStyle(document.querySelector('#tool .ld-rail')).overflowX === 'auto' && document.querySelector('#tool').scrollWidth <= document.querySelector('#tool').clientWidth + 1`), 'a row that scrolls; nothing runs off the side');
  await sleep(400); await A.shot('leads-phone');
  ok(A.errors.length === 0, 'no errors: ' + A.errors.slice(0, 3).join(' | '));
} catch (e) { console.log('FAIL threw', e.stack || e); fails++; }
finally { srv.kill(); chrome.kill(); }
if (fails) console.log(srv.log.slice(-1500));
console.log(fails ? `leads_page_ui: ${fails} failed` : 'leads_page_ui: all passed');
process.exit(fails ? 1 : 0);
