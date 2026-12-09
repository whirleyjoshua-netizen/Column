// Job time on the job card (the owner, 2026-12-09: "job time recording tool … separate from a clockin to a timeclock …
// incorporate it into new job card"). The card's head has Start timer; it runs (ticking, green) and Stop ends it. Work →
// Time: the timer with a note, Log time by hand (hours, day, billable), the totals per person, and each entry, which
// its owner changes or deletes. The time clock isn't touched. Mac only (Chrome), in run.sh.
import * as FS from 'node:fs';
import WebSocket from '../server/node_modules/ws/index.js';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/job_time_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5580, CDP = 9980, APP = `http://127.0.0.1:${PORT}/`;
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
  const a = await post('/auth', { mode: 'create', workspace: 'JobTime ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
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

  await openCard();
  const SHOT = process.env.SHOT_DIR;
  const shot = async (n) => { if (!SHOT) return; const r = await A.cmd('Page.captureScreenshot', { format: 'png' }); FS.writeFileSync(`${SHOT}/${n}.png`, Buffer.from(r.result.data, 'base64')); };
  // The head's timer.
  ok(await A.until(`!!${card}.querySelector('.jc-head [data-act=jt-chip-start]')`, 8000), 'the job card’s head has Start timer');
  await A.tap(`${card}.querySelector('.jc-head [data-act=jt-chip-start]')`);
  ok(await A.until(`!!${card}.querySelector('.jc-head .jt-chip.on [data-jt-start]')`, 8000), 'Start: the chip turns green and shows the time running');
  const t1 = await A.ev(`${card}.querySelector('.jc-head .jt-chip.on b').textContent`);
  await sleep(2200);
  ok(await A.ev(`${card}.querySelector('.jc-head .jt-chip.on b').textContent`) !== t1, 'and it ticks: ' + t1);
  ok((await api('GET', '/clock')).open === null, 'the time clock isn’t touched');
  // Work → Time.
  await A.tap(`${card}.querySelector('.jcw-seg [data-sub=time]')`);
  ok(await A.until(`!!${card}.querySelector('.jt-timer.on [data-jt=elapsed]') && !!${card}.querySelector('[data-act=jt-stop]')`, 8000), 'Work → Time shows the timer running, with Stop');
  await A.fill(`${card}.querySelector('[data-jt=note]')`, 'Swapped the breaker');
  await A.tap(`${card}.querySelector('[data-act=jt-stop]')`);
  ok(await A.until(`!${card}.querySelector('.jt-chip.on') && !!${card}.querySelector('[data-act=jt-start]') && [...${card}.querySelectorAll('.jt-row')].some((r) => r.textContent.includes('Swapped the breaker') && r.textContent.includes('timer'))`, 8000), 'Stop ends it, and it’s listed with its note');
  // Log time by hand.
  await A.fill(`${card}.querySelector('[data-jt=hours]')`, '1:30');
  await A.fill(`${card}.querySelector('[data-jt=log-note]')`, 'Pulled the permit');
  await A.tap(`${card}.querySelector('[data-act=jt-log]')`);
  ok(await A.until(`[...${card}.querySelectorAll('.jt-row')].some((r) => r.textContent.includes('Pulled the permit') && r.textContent.includes('1h 30m'))`, 8000), 'Log time: 1:30 is added as 1h 30m, with its note');
  ok(await A.until(`/1h 3\\dm/.test(${card}.querySelector('[data-jt=total]').textContent) && ${card}.querySelector('[data-jt-person]')?.textContent.includes('Rico')`, 8000), 'the totals add up, per person: ' + await A.ev(`${card}.querySelector('[data-jt=total]')?.textContent`));
  // Not billable, then the billable total drops.
  await A.fill(`${card}.querySelector('[data-jt=hours]')`, '0.5');
  await A.fill(`${card}.querySelector('[data-jt=log-note]')`, 'Our callback');
  await A.ev(`${card}.querySelector('[data-jt=billable]').click(); true`);
  await A.tap(`${card}.querySelector('[data-act=jt-log]')`);
  ok(await A.until(`[...${card}.querySelectorAll('.jt-row')].some((r) => r.textContent.includes('Our callback') && r.textContent.includes('Not billable'))`, 8000), 'time logged as not billable says so');
  const sum = await api('GET', `/job-time?recordId=${job.id}`);
  ok(sum.total >= 120 && sum.billable === sum.total - 30, 'the server has it: billable leaves out the half hour: ' + JSON.stringify({ total: sum.total, billable: sum.billable }));
  await shot('job_time');
  // Change and delete.
  await A.tap(`[...${card}.querySelectorAll('.jt-row')].find((r) => r.textContent.includes('Pulled the permit')).querySelector('[data-act=jt-more]')`);
  await A.tap(`[...document.querySelectorAll('#menu button')].find((b) => b.textContent === 'Change')`);
  await A.until(`!!document.querySelector('#sheet:not(.hidden) input')`, 6000);
  await A.ev(`(() => { const s = document.querySelector('#sheet'); s.querySelector('input').value = '2'; [...s.querySelectorAll('.btns button')].find((b) => b.textContent === 'Save').click(); return true; })()`);
  ok(await A.until(`[...${card}.querySelectorAll('.jt-row')].some((r) => r.textContent.includes('Pulled the permit') && r.textContent.includes('2h'))`, 8000), 'Change: 2 hours');
  await A.tap(`[...${card}.querySelectorAll('.jt-row')].find((r) => r.textContent.includes('Our callback')).querySelector('[data-act=jt-more]')`);
  await A.tap(`[...document.querySelectorAll('#menu button')].find((b) => b.textContent === 'Delete')`);
  ok(await A.ev(`[...${card}.querySelectorAll('.jt-row')].some((r) => r.textContent.includes('Our callback'))`), 'Delete asks first (one tap doesn’t delete)');
  await A.tap(`document.querySelector('#menu button.danger')`);
  ok(await A.until(`![...${card}.querySelectorAll('.jt-row')].some((r) => r.textContent.includes('Our callback'))`, 8000), 'the second tap takes it off');
  // A phone.
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await A.ev(`location.href = '/?go=rec:${job.id}'; true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden')`, 20000);
  await A.until(`!!document.querySelector('#projects .pj-panel.jc')`, 10000);
  await A.ev(`document.querySelector('#projects .pj-panel.jc .jc-tabs .pj-tab[data-tab=work]')?.click(); true`).catch(() => {});
  await sleep(700);
  ok(await A.until(`!!document.querySelector('#projects .pj-panel.jc .jt-wrap')`, 8000), 'on a phone too, Work → Time is there');
  const segOk = await A.ev(`(() => { const s = document.querySelector('#projects .pj-panel.jc .jcw-seg'); const b = s?.querySelector('[data-sub=time]'); if (!s || !b) return false; const sr = s.getBoundingClientRect(), br = b.getBoundingClientRect(); return br.right <= sr.right + 1 || s.scrollWidth > s.clientWidth; })()`);
  ok(segOk, 'the Time switch is on screen, or the switches scroll');
  await shot('job_time_phone');
  ok(A.errors.length === 0, 'no script errors' + (A.errors.length ? ': ' + A.errors.join(' | ').slice(0, 300) : ''));
} catch (e) {
  ok(false, 'threw: ' + (e.stack || e));
} finally {
  try { chrome.kill('SIGKILL'); } catch {}
  srv.kill();
  console.log(fails ? `${fails} failed` : 'all passed');
  process.exit(fails ? 1 : 0);
}
