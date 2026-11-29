// Clients in Contacts (the owner, 2026-11-29: "the clients sub tab in Jobs can be merged with contacts … distinguish
// the difference between client and contact … in the contacts page neatly and simply … organize by lead source …
// pull from lead source to make it into a contact or client including pulling from phone contacts … the clients tab
// should be removed from the sub tabs under the Jobs tab"). Contacts has All · Clients · Leads: a client has a job or is
// marked Client (with their jobs and, for owners and admins, what they owe); a lead has a stage and isn't a client or
// lost. Make client turns a lead into one. A Source filter shows where people came from. Import brings in a
// spreadsheet or phone contacts (picked on Android, a contact card file from an iPhone). Jobs has no Clients sub-tab.
import * as FS from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/ctclients';
FS.rmSync(DIR, { recursive: true, force: true });
FS.mkdirSync(DIR, { recursive: true });
const PORT = 5532, APP = `http://127.0.0.1:${PORT}/`, CDP = 9802;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
try { (await import('node:child_process')).execSync(`pkill -f remote-debugging-port=${CDP}`); await sleep(400); } catch {}
FS.rmSync(`${S}/dk/chrome-ctclients`, { recursive: true, force: true });
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${S}/dk/chrome-ctclients`, '--no-first-run', '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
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
  const a = await api()('POST', '/auth', { mode: 'create', workspace: 'Clientline ' + t, name: 'Ada Owner', email: `ada${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const ada = api(a.token);
  let st = await ada('GET', '/state');
  await ada('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true, contacts: true } });
  const mk = async (b) => { const r = await ada('POST', '/contacts', b); return r.contact || r; };
  const ann = await mk({ name: 'CT-Ann Client', email: `ann${t}@t.test` });
  const lee = await mk({ name: 'CT-Lee Lead', phone: '480-555-0102', stage: 'New', source: 'Website' });
  const vic = await mk({ name: 'CT-Vic Angi', phone: '480-555-0103', stage: 'New', source: 'Angi' });
  await mk({ name: 'CT-Val Vendor', email: `val${t}@t.test` });
  await mk({ name: 'CT-Lou Lost', stage: 'Lost', source: 'Angi' });
  const pj = await ada('POST', '/projects', { template: 'trades', trades: ['cleaning'] });
  await ada('POST', `/projects/${pj.id}/records`, { typeId: pj.types[0].id, values: { job: 'CT-JOB Ann deep clean', customer: ann.id } });

  let A = await tab(APP);
  await A.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await A.until(`location.origin === new URL(${JSON.stringify(APP)}).origin`, 20000);
  await A.ev(`localStorage.setItem('column.token', JSON.stringify(${JSON.stringify(a.token)})); location.reload(); true`).catch(() => {});
  await A.until(`!document.querySelector('#app').classList.contains('hidden') && !!document.querySelector('[data-tab=work]')`, 15000);
  // Jobs has no Clients sub-tab.
  await A.ev(`(document.querySelector('#side [data-tab=work]') || document.querySelector('[data-tab=work]')).click(); true`);
  await A.until(`!!document.querySelector('#workTabs [data-tab=jobs]')`);
  await A.ev(`document.querySelector('#workTabs [data-tab=jobs]').click(); true`);
  ok(await A.until(`!!document.querySelector('#tool [data-jb=overview]')`, 8000) && !(await A.ev(`!!document.querySelector('#tool [data-jb=clients]')`)), 'Jobs has no Clients sub-tab');
  // Contacts: All · Clients · Leads.
  await A.ev(`document.querySelector('#workTabs [data-tab=contacts]').click(); true`);
  const names = `[...document.querySelectorAll('#tool .contact-row .contact-name')].map((b) => b.textContent.trim()).filter((x) => /^CT-/.test(x)).sort().join('|')`;
  ok(await A.until(`[...document.querySelectorAll('#tool .ct-kinds button')].map((b) => b.dataset.kind + ':' + b.textContent.replace(/\\s*\\d+$/, '').trim()).join('|') === 'all:All|clients:Clients|leads:Leads'`, 8000), 'Contacts has All · Clients · Leads: ' + await A.ev(`[...document.querySelectorAll('#tool .ct-kinds button')].map((b) => b.textContent).join('|')`));
  ok(await A.until(`(${names}) === 'CT-Ann Client|CT-Lee Lead|CT-Lou Lost|CT-Val Vendor|CT-Vic Angi'`), 'All: everyone');
  await A.ev(`document.querySelector('#tool .ct-kinds [data-kind=clients]').click(); true`);
  ok(await A.until(`(${names}) === 'CT-Ann Client'`, 8000), 'Clients: Ann (she has a job): ' + await A.ev(names));
  ok(await A.until(`/1 job/.test(document.querySelector('#tool .contact-row')?.textContent || '')`), 'with her jobs');
  ok(await A.ev(`!!document.querySelector('#tool [data-act=clients-map]')`), 'Clients has On the map (from the old Clients tab)');
  await A.ev(`document.querySelector('#tool .ct-kinds [data-kind=leads]').click(); true`);
  await sleep(400); await A.shot('ct-desk-leads');
  ok(await A.until(`(${names}) === 'CT-Lee Lead|CT-Vic Angi'`), 'Leads: the two new ones (not the client, the vendor or the lost one): ' + await A.ev(names));
  // Source.
  ok(await A.ev(`[...document.querySelectorAll('#tool select.ct-source option')].map((o) => o.textContent).join('|') === 'All sources|Angi · 1|Website · 1'`), 'Source lists where the leads came from: ' + await A.ev(`[...document.querySelectorAll('#tool select.ct-source option')].map((o) => o.textContent).join('|')`));
  await A.ev(`(() => { const s = document.querySelector('#tool select.ct-source'); s.value = 'Angi'; s.dispatchEvent(new Event('change')); return true; })()`);
  ok(await A.until(`(${names}) === 'CT-Vic Angi'`), 'Angi: just Vic');
  // Make client.
  await A.ev(`[...document.querySelectorAll('#tool .contact-row')].find((r) => /CT-Vic/.test(r.textContent)).querySelector('.ct-make-client').click(); true`);
  ok(await A.until(`!/CT-Vic/.test(document.querySelector('#tool .contacts').textContent)`, 8000), 'Make client: Vic leaves Leads');
  ok(((await ada('GET', '/contacts')).contacts || []).find((x) => x.id === vic.id)?.stage === 'Client', 'and is a Client');
  await A.ev(`(() => { const s = document.querySelector('#tool select.ct-source'); s.value = ''; s.dispatchEvent(new Event('change')); document.querySelector('#tool .ct-kinds [data-kind=clients]').click(); return true; })()`);
  ok(await A.until(`(${names}) === 'CT-Ann Client|CT-Vic Angi'`, 8000), 'Clients: Ann and Vic');
  await A.ev(`document.querySelector('#tool .ct-kinds [data-kind=all]').click(); true`);
  // Import from a phone: a contact card file, and Android's contact picker.
  await A.ev(`document.querySelector('#tool .ct-import').click(); true`);
  ok(await A.until(`!!document.querySelector('#sheet [data-imp=sheet]') && !!document.querySelector('#sheet [data-imp=phone]')`), 'Import offers a spreadsheet or phone contacts');
  await A.ev(`document.querySelector('#sheet [data-imp=phone]').click(); true`);
  ok(await A.until(`/iPhone/.test(document.querySelector('#sheet').textContent) && !!document.querySelector('#sheet [data-imp=vcf]')`), 'without a contact picker: how to share contacts from an iPhone, and a card file to pick');
  FS.writeFileSync(DIR + '/phone.vcf', 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:CT-Pat Phone\r\nN:Phone;Pat;;;\r\nTEL;TYPE=CELL:480-555-0199\r\nEMAIL:pat@x.test\r\nEND:VCARD\r\nBEGIN:VCARD\r\nVERSION:3.0\r\nFN:CT-Kim Card\r\nTEL:480-555-0198\r\nEND:VCARD\r\n');
  await A.ev(`document.querySelector('#sheet [data-imp=vcf]').click(); true`);
  await A.until(`!!document.querySelector('#contactsFile')`);
  const doc = await A.cmd('DOM.getDocument', {});
  const node = await A.cmd('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#contactsFile' });
  await A.cmd('DOM.setFileInputFiles', { nodeId: node.result.nodeId, files: [DIR + '/phone.vcf'] });
  ok(await A.until(`!!document.querySelector('#sheet') && /2 people|2 rows|CT-Pat/.test(document.querySelector('#sheet').textContent)`, 8000), 'the card file opens the import, with its people');
  await A.ev(`document.querySelector('#sheet .btns .primary-btn').click(); true`);
  const got = async (n) => { for (let i = 0; i < 40; i++) { const x = ((await ada('GET', '/contacts')).contacts || []).find((c) => c.name === n); if (x) return x; await sleep(200); } return null; };
  const pat = await got('CT-Pat Phone');
  ok(pat?.phone === '480-555-0199' && pat.email === 'pat@x.test' && pat.source === 'Phone', 'Pat is in, from the phone: ' + JSON.stringify(pat && { phone: pat.phone, email: pat.email, source: pat.source }));
  ok(!!(await got('CT-Kim Card')), 'and Kim');
  await sleep(600);
  await A.ev(`navigator.contacts = { select: async () => [{ name: ['CT-Gail Picked'], tel: ['480-555-0197'], email: ['gail@x.test'] }] }; window.ContactsManager = function () {}; true`);
  await A.ev(`document.querySelector('#tool .ct-import').click(); true`);
  await A.until(`!!document.querySelector('#sheet [data-imp=phone]')`);
  await A.ev(`document.querySelector('#sheet [data-imp=phone]').click(); true`);
  ok(await A.until(`/CT-Gail/.test(document.querySelector('#sheet')?.textContent || '')`, 8000), 'with a contact picker (Android): the people picked go to the import');
  await A.ev(`document.querySelector('#sheet .btns .primary-btn').click(); true`);
  const gail = await got('CT-Gail Picked');
  ok(gail?.source === 'Phone' && gail.phone === '480-555-0197', 'Gail is in, from the phone');
  ok(A.errors.length === 0, 'no errors: ' + A.errors.slice(0, 3).join(' | '));
  // A phone: the same switch.
  A = await tab(APP);
  await signIn(A, a.token, 'phone');
  await tapGo(A, 'go:more');
  await A.until(`!!document.querySelector('#menuPage [data-go="tab:contacts"]')`);
  await A.ev(`document.querySelector('#menuPage [data-go="tab:contacts"]').click(); true`);
  ok(await A.until(`!!document.querySelector('#tool .ct-kinds [data-kind=clients]')`, 8000), 'on a phone too');
  await A.ev(`document.querySelector('#tool .ct-kinds [data-kind=clients]').click(); true`);
  ok(await A.until(`(${names}) === 'CT-Ann Client|CT-Vic Angi'`, 8000), 'Clients on a phone');
  await sleep(400); await A.shot('ct-phone-clients');
  ok(await A.ev(`document.querySelector('#tool').scrollWidth <= document.querySelector('#tool').clientWidth + 1`), 'nothing runs off the side');
  ok(A.errors.length === 0, 'no errors: ' + A.errors.slice(0, 3).join(' | '));
} catch (e) { console.log('FAIL threw', e.stack || e); fails++; }
finally { srv.kill(); chrome.kill(); }
if (fails) console.log(srv.log.slice(-1500));
console.log(fails ? `contacts_clients_ui: ${fails} failed` : 'contacts_clients_ui: all passed');
process.exit(fails ? 1 : 0);
