// Forms in chat, in a real browser (docs/forms/PLAN.md): the owner finds Settings → Forms (a member doesn't), starts
// a new form from "Equipment checkout", names its command /gearout and makes it. Mo types /gear in chat: the list has
// /gearout; it opens filled in with what he typed, he picks the job and sends. The card in the chat shows the answers
// and what happened, the washer is really out, and Bring it back from the card returns it. /forms for a member lists
// the team's forms; Answers shows what was sent, with a CSV.
import * as FS from 'node:fs';
import WebSocket from '../server/node_modules/ws/index.js';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/forms_ui';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5561, CDP = 9770, APP = `http://127.0.0.1:${PORT}/`;
const t = Date.now();
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: APP.slice(0, -1), DATA_DIR: DIR + '/data', MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1' }, stdio: 'ignore' });
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${DIR}/chrome`, '--no-first-run', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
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
  const a = await post('/auth', { mode: 'create', workspace: 'Gear ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const api = async (m, p, b, tok = a.token) => (await fetch(APP + 'api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined })).json();
  let st = await api('GET', '/state');
  const mo = await post('/auth', { mode: 'join', workspace: 'Gear ' + t, code: st.workspace.inviteCode, name: 'Mo Lane', email: `mo${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  await api('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true, inventory: true } });
  const pw = await api('POST', '/inventory/items', { name: 'Pressure washer', track: 'units', onHand: 2 });
  const [u1] = (await api('GET', '/inventory/items/' + pw.id)).units;
  const p = await api('POST', '/projects', { template: 'trades', trades: ['hvac'] });
  const job = await api('POST', `/projects/${p.id}/records`, { typeId: p.types[0].id, values: { job: 'Deck wash' } });

  const A = await tab(APP);
  await A.until(`location.href.startsWith(${JSON.stringify(APP)}) && document.readyState === 'complete'`, 15000);
  const signIn = async (tok) => { await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(tok)})); location.reload(); true`); await A.until(`!document.querySelector('#app')?.classList.contains('hidden') && !!document.querySelector('#settingsBtn')`, 20000); await sleep(600); };
  const openSettingsPage = async () => { await A.ev(`document.querySelector('#settingsBtn').click(); true`); await A.until(`!document.querySelector('#settings').classList.contains('hidden')`); };
  const sheetOpen = (title) => `(document.querySelector('#sheet:not(.hidden) h2')?.textContent || '').includes(${JSON.stringify(title)})`;

  // A member has no Forms page.
  await signIn(mo.token);
  await openSettingsPage();
  ok(await A.until(`!!document.querySelector('#settings .setx-item[data-page=members]')`) && !(await A.ev(`!!document.querySelector('#settings .setx-item[data-page=forms]')`)), 'a member has no Forms page in Settings');

  // The owner makes one from the Equipment checkout start.
  await signIn(a.token);
  await openSettingsPage();
  await A.tap(`document.querySelector('#settings .setx-item[data-page=forms]')`);
  ok(await A.until(`!!document.querySelector('#settings .fm-sec .fm-new')`), 'Settings → Forms, with New form');
  await A.tap(`document.querySelector('#settings .fm-new')`);
  await A.tap(`[...document.querySelectorAll('#menu button')].find((b) => /Equipment checkout/.test(b.textContent))`);
  ok(await A.until(sheetOpen('New form')) && await A.ev(`document.querySelector('.fm-name').value === 'Equipment checkout' && document.querySelectorAll('.fm-frow').length === 6 && document.querySelector('.fm-does-sel').value === 'checkout'`), 'the start fills in six fields and Check out equipment');
  await A.fill(`document.querySelector('.fm-cmd')`, 'task');
  await A.tap(`[...document.querySelectorAll('#sheet .btns .btn')].find((b) => b.textContent === 'Make the form')`);
  ok(await A.until(`/Kloomie’s own commands/.test(document.querySelector('#sheet .err')?.textContent || '')`), '/task is refused: it’s one of Kloomie’s own');
  await A.fill(`document.querySelector('.fm-cmd')`, 'gearout');
  await A.tap(`document.querySelector('.fm-addf')`);
  await A.fill(`[...document.querySelectorAll('.fm-flabel')].at(-1)`, 'Hours');
  await A.fill(`[...document.querySelectorAll('.fm-ftype')].at(-1)`, 'number');
  await A.tap(`[...document.querySelectorAll('#sheet .btns .btn')].find((b) => b.textContent === 'Make the form')`);
  ok(await A.until(`document.querySelector('#sheet').classList.contains('hidden') && /\\/gearout · 7 fields · Check out equipment/.test(document.querySelector('#settings .fm-row')?.textContent || '')`), 'made: /gearout with 7 fields, in the list');
  const fm = (await api('GET', '/forms')).forms[0];
  ok(fm?.cmd === 'gearout' && fm.fields.at(-1).label === 'Hours' && fm.fields.at(-1).type === 'number', 'saved as built');

  // Mo sends it in chat.
  await signIn(mo.token);
  await A.tap(`document.querySelector('#tabs [data-tab=chat]')`);
  const box = `[...document.querySelectorAll('.composer textarea')].find((x) => x.offsetParent)`;
  await A.until(`!!${box}`);
  await A.ev(`(() => { const ta = ${box}; ta.focus(); ta.value = ''; return true; })()`);
  await A.type('/gear');
  ok(await A.until(`/\\/gearout/.test(document.querySelector('.slash-pop')?.textContent || '') && /Equipment checkout/.test(document.querySelector('.slash-pop').textContent)`), '“/gear” lists /gearout, Equipment checkout');
  await A.type('out washer 1');
  await A.ev(`document.querySelector('.slash-pop')?.remove(); true`);
  await A.key('Enter');
  ok(await A.until(sheetOpen('Equipment checkout')), '/gearout washer 1 opens the form');
  ok(await A.until(`document.querySelector('.fm-field[data-type=equipment] select').value === ${JSON.stringify(u1.id)}`), 'with Pressure washer 1 picked from the words typed');
  await A.fill(`document.querySelector('.fm-field[data-type=job] input')`, 'deck');
  ok(await A.until(`document.querySelector('.fm-field[data-type=job] select').value === ${JSON.stringify(job.id)}`), 'searching “deck” picks Deck wash');
  await A.fill(`document.querySelector('.fm-field[data-type=choice] select')`, 'Worn');
  await A.fill(`document.querySelector('.fm-field[data-type=number] input')`, '4');
  await A.fill(`document.querySelector('.fm-field[data-type=long] textarea')`, 'Hose kinked');
  await A.tap(`[...document.querySelectorAll('#sheet .btns .btn')].find((b) => b.textContent === 'Send')`);
  ok(await A.until(`document.querySelector('#sheet').classList.contains('hidden') && !!document.querySelector('.msg .fm-card')`), 'sent: a form card in the chat');
  ok(await A.ev(`(() => { const c = document.querySelector('.msg .fm-card').textContent; return /Equipment checkout/.test(c) && /Pressure washer 1/.test(c) && /Deck wash/.test(c) && /Worn/.test(c) && /Hose kinked/.test(c) && /Pressure washer 1 is out with Mo Lane, for Deck wash/.test(c); })()`), 'the card shows the answers and what happened');
  ok(await A.ev(`!document.querySelector('.msg .fm-card').closest('.msg').querySelector('[title=Edit]')`), 'it has no Edit');
  let unit = (await api('GET', '/inventory/units/' + u1.id)).unit;
  ok(unit.status === 'out' && unit.jobId === job.id, 'the washer is really out, for Deck wash');

  // Bring it back from the card.
  const vis = (sel) => `[...document.querySelectorAll('${sel}')].find((x) => x.offsetParent)`;
  await A.tap(vis('.fm-back'));
  await A.tap(`[...document.querySelectorAll('#menu button')].find((b) => /Main/.test(b.textContent))`);
  ok(await A.until(`/Brought back to Main/.test(${vis('.fm-card')}?.textContent || '') && !${vis('.fm-back')}`), 'Bring it back: the card says so, and the button is gone');
  unit = (await api('GET', '/inventory/units/' + u1.id)).unit;
  ok(unit.status === 'available', 'the washer is really back');

  // /forms for a member: the list, and the answers.
  await A.ev(`(() => { const ta = ${box}; ta.focus(); ta.value = ''; return true; })()`);
  await A.type('/forms');
  await A.ev(`document.querySelector('.slash-pop')?.remove(); true`);
  await A.key('Enter');
  ok(await A.until(sheetOpen('The team’s forms') + ` && /gearout/.test(document.querySelector('#sheet').textContent)`), '/forms lists the team’s forms');
  await A.tap(`[...document.querySelectorAll('#sheet button')].find((b) => b.textContent === 'Answers')`);
  ok(await A.until(sheetOpen('answers') + ` && document.querySelectorAll('.fm-resp tbody tr').length === 1 && /Hose kinked/.test(document.querySelector('.fm-resp').textContent) && !!document.querySelector('.fm-csv')`), 'Answers: the one sent, with Download CSV');
  ok(A.errors.length === 0, 'no errors on the page' + (A.errors.length ? ': ' + A.errors.join(' | ').slice(0, 300) : ''));
} catch (e) {
  ok(false, 'threw ' + e.stack);
} finally {
  srv.kill(); chrome.kill();
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
