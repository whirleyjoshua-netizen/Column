// On my way says "around 3:40 PM": the arrival time, rounded to 5 minutes, is in the message. The person sees a preview
// and confirms it with a ticket; the confirmed message has to be word for word what was shown. It was built again at
// send time, so when the rounded time ticked over between the preview and the confirm (CI, 2026-11-29: "On my way:
// with the ticket, it sends: 409 Look at it again before sending"), the send was refused. The confirmed message is now
// built from the moment the preview was shown (the ticket's time; a ticket lasts 10 minutes). TEST_OMW_CLOCK_STEP_MS
// (never in production) moves On my way's clock on by that much each time a message is built, so the tick-over always
// happens here.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/omw_clock';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const OUTBOX = DIR + '/outbox';
const PORT = 5524, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const hourIn = (z) => Number(new Intl.DateTimeFormat('en-US', { timeZone: z, hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
const tz = ['Pacific/Kiritimati', 'Asia/Tokyo', 'Asia/Kolkata', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Pacific/Honolulu', 'Pacific/Pago_Pago'].find((z) => hourIn(z) >= 10 && hourIn(z) <= 20);
const dayIn = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: tz });
const mails = (tag) => (fs.existsSync(OUTBOX) ? fs.readdirSync(OUTBOX).map((f) => JSON.parse(fs.readFileSync(OUTBOX + '/' + f, 'utf8'))) : []).filter((x) => x.tag === tag);
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', SKIP_SETUP: '1', NODE_ENV: 'test', RESEND_API_KEY: '', DATABASE_URL: '', TEST_OMW_CLOCK_STEP_MS: String(5 * 60_000) } });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
for (let i = 0; i < 100; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(150); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let b2 = null; try { b2 = JSON.parse(text); } catch { b2 = text; }
  return { status: r.status, body: b2 };
};
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'OMW ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = call(r.body.token);
  const st = (await rico('GET', '/state')).body;
  await rico('PATCH', '/workspace', { tz, tools: { ...st.workspace.tools, projects: true, contacts: true } });
  const p = (await rico('POST', '/projects', { template: 'trades', trades: ['cleaning'] })).body;
  const tp = p.types[0];
  const dee = (await rico('POST', '/contacts', { name: 'Dee Chen', email: `dee${t}@x.test` })).body;
  const job = (await rico('POST', '/jobs', { list: { projectId: p.id, typeId: tp.id }, contactId: dee.id || dee.contact?.id, values: { job: 'Chen clean' } })).body?.job;
  const v = (await rico('POST', `/records/${job?.id}/visits`, { kind: 'Service', date: dayIn(Date.now() + 864e5), start: 600, end: 660, memberIds: [st.me?.memberId || st.workspace.members[0].id] })).body;
  const vid = v?.id ?? v?.visit?.id;
  ok(!!vid, '(setup) a job with a visit, for a customer with an email');
  r = await rico('POST', `/visits/${vid}/on-my-way`, { minutes: 20 });
  ok(r.status === 428 && r.body?.confirm && /around/.test(r.body?.preview?.text || ''), 'On my way first shows the message and gives a ticket: ' + (r.body?.preview?.text || r.status));
  const shown = r.body?.preview?.text || '';
  r = await rico('POST', `/visits/${vid}/on-my-way`, { minutes: 20, confirm: r.body?.confirm });
  ok(r.status === 200, 'confirmed after the arrival time ticked over, it still sends: ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 120));
  await sleep(300);
  const sent = mails('on-my-way');
  ok(sent.length === 1, 'the email went, once');
  // The text says "3:40 PM", the email "3:40pm": the same arrival time.
  // On the hour it's "5pm", with no minutes (fmtMinutes), so the time is matched with or without them.
  const at = (x) => x.match(/around (\d{1,2}(?::\d{2})?\s?[ap]\.?m)/i)?.[1].toLowerCase().replace(/[\s.]/g, '');
  const hm = at(shown);
  const mailed = at(sent[0]?.text || '');
  ok(!!hm && hm === mailed, 'with the arrival time that was shown: ' + hm + ' / ' + mailed);
  ok(!/TypeError|ReferenceError/.test(srv.log), 'no server errors');
} catch (e) { ok(false, 'threw: ' + e.stack); }
srv.kill();
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
