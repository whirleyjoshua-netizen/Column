// Speed to lead and the instant reply (the owner, 2026-11-29: "build speed to lead and auto reply"), and lists anyone
// may make ("yes to own list"). A contact keeps when they first heard back from the team (firstTouch: an email or a
// text sent to them, their stage moved on, or Reached marked after a call); Leads' Lead gen measures it. The instant
// reply (owners and admins switch it on) goes to a new lead from the website's forms, the lead webhook, the business
// card or a booking, never to someone added by hand, at once by email (and by text when texting is connected), with
// their name filled in; it isn't counted as the team's first reply. Members make lists and rename or delete their own.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/lead_speed';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5538, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const t = Date.now();
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, SKIP_SETUP: '1', PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
for (let i = 0; i < 100; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(150); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const outbox = () => { try { return fs.readdirSync(DIR + '/outbox').map((f) => JSON.parse(fs.readFileSync(DIR + '/outbox/' + f, 'utf8'))); } catch { return []; } };
const until = async (f, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await sleep(100); } return false; };
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Speedy ' + t, name: 'Jo', email: `jo${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const jo = call(r.body.token);
  let st = (await jo('GET', '/state')).body;
  await jo('PATCH', '/workspace', { memberAccess: { contacts: true } });
  r = await call()('POST', '/auth', { mode: 'join', workspace: 'Speedy ' + t, code: st.workspace.inviteCode, name: 'Sam', email: `sam${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  const sam = call(r.body.token);
  // The instant reply: off to start, with words ready.
  r = await jo('GET', '/lead-reply');
  ok(r.status === 200 && r.body.on === false && /\{first_name\}/.test(r.body.body) && r.body.subject, 'the instant reply is off, with a message ready: ' + JSON.stringify(r.body).slice(0, 120));
  ok((await sam('GET', '/lead-reply')).status === 403, 'members can’t see or change it');
  ok((await jo('PATCH', '/lead-reply', { on: true, subject: '', body: 'x' })).status === 400, 'it needs a subject and a message');
  r = await jo('PATCH', '/lead-reply', { on: true, subject: 'Thanks, {first_name}!', body: 'Hi {first_name}, thanks for reaching out to {business}. We’ll call you within the hour.' });
  ok(r.status === 200 && r.body.on === true, 'Jo turns it on, in her words');
  // A lead from the webhook gets it at once; someone added by hand doesn't.
  r = await jo('PUT', '/lead-capture', { on: true, stage: 'New' });
  const hookUrl = r.body.webhookUrl;
  await fetch(hookUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Dana Ruiz', email: 'dana@x.test', phone: '702-555-0142' }) });
  ok(await until(() => outbox().some((m) => m.to === 'dana@x.test' && /Thanks, Dana!/.test(m.subject || JSON.stringify(m)))), 'a new lead from the webhook gets the instant reply, with her name: ' + JSON.stringify(outbox().map((m) => [m.to, m.subject])).slice(0, 200));
  const mail = outbox().find((m) => m.to === 'dana@x.test');
  ok(/Speedy/.test(JSON.stringify(mail)) && /within the hour/.test(JSON.stringify(mail)), 'with the team’s name and her message');
  let dana = (await jo('GET', '/contacts')).body.contacts.find((x) => x.email === 'dana@x.test');
  ok(dana?.autoReply?.at > 0 && !dana.firstTouch, 'Dana is marked “instant reply sent”, not yet heard back from the team');
  await jo('POST', '/contacts', { name: 'Hand Added', email: 'hand@x.test', stage: 'New' });
  await sleep(600);
  ok(!outbox().some((m) => m.to === 'hand@x.test'), 'someone added by hand gets no instant reply');
  // Off: no more.
  await jo('PATCH', '/lead-reply', { on: false });
  await fetch(hookUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Ed Off', email: 'ed@x.test' }) });
  await sleep(800);
  ok(!outbox().some((m) => m.to === 'ed@x.test'), 'off: no instant reply');
  // Speed to lead: the first reply from the team.
  const sendMail = async (subject, body) => { const a1 = await jo('POST', `/contacts/${dana.id}/email`, { subject, body }); return jo('POST', `/contacts/${dana.id}/email`, { subject, body, confirm: a1.body.confirm }); };
  r = await sendMail('Your quote', 'Hi Dana, here are some times.');
  ok(r.status === 200, 'Jo emails Dana: ' + JSON.stringify(r.body).slice(0, 120));
  dana = (await jo('GET', '/contacts')).body.contacts.find((x) => x.email === 'dana@x.test');
  ok(dana.firstTouch?.how === 'email' && dana.firstTouch.at >= dana.createdAt && dana.firstTouch.by === 'Jo', 'her first reply from the team is kept: by email, by Jo, when');
  const at1 = dana.firstTouch.at;
  await sendMail('Again', 'Following up.');
  dana = (await jo('GET', '/contacts')).body.contacts.find((x) => x.email === 'dana@x.test');
  ok(dana.firstTouch.at === at1, 'only the first counts');
  const ed = (await jo('GET', '/contacts')).body.contacts.find((x) => x.email === 'ed@x.test');
  r = await sam('POST', `/contacts/${ed.id}/reached`, {});
  ok(r.status === 200 && r.body.firstTouch?.how === 'call' && r.body.firstTouch.by === 'Sam', 'Sam (a member) marks Ed reached after calling him');
  const hand = (await jo('GET', '/contacts')).body.contacts.find((x) => x.email === 'hand@x.test');
  r = await jo('PATCH', `/contacts/${hand.id}`, { stage: 'Contacted' });
  ok(r.body?.firstTouch?.how === 'stage' || (await jo('GET', '/contacts')).body.contacts.find((x) => x.id === hand.id).firstTouch?.how === 'stage', 'moving a lead’s stage on counts as reaching them');
  // Lists: members make their own.
  r = await sam('POST', '/contact-groups', { name: 'Sam’s callbacks' });
  ok(r.status === 200 && r.body.name === 'Sam’s callbacks', 'Sam makes a list');
  const sl = r.body;
  r = await sam('POST', `/contact-groups/${sl.id}/add`, { ids: [ed.id] });
  ok(r.status === 200 && (await jo('GET', '/contacts')).body.contacts.find((x) => x.id === ed.id).groups.includes(sl.id), 'and puts Ed in it');
  ok((await sam('PATCH', `/contact-groups/${sl.id}`, { name: 'Callbacks' })).status === 200, 'renames his own list');
  const jl = (await jo('POST', '/contact-groups', { name: 'Vendors' })).body;
  ok((await sam('PATCH', `/contact-groups/${jl.id}`, { name: 'Mine now' })).status === 403, 'but not someone else’s');
  ok((await sam('DELETE', `/contact-groups/${jl.id}`)).status === 403, 'nor deletes it');
  ok((await sam('DELETE', `/contact-groups/${sl.id}`)).status === 200, 'deletes his own');
  ok((await sam('PATCH', `/contacts/${ed.id}`, { name: 'Edward' })).status === 403, '(members still can’t change a contact’s details)');
} catch (e) { ok(false, 'threw ' + (e.stack || e)); }
finally { srv.kill(); }
if (fails) console.log(srv.log.slice(-1500));
console.log(fails ? `lead_speed: ${fails} failed` : 'lead_speed: all passed');
process.exit(fails ? 1 : 0);
