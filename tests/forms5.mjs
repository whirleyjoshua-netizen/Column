// Forms in chat, step 5 (docs/forms/PLAN.md): a public link for a form, for customers and subs who aren't on the team.
// Owners and admins turn it on, pick the chat its answers go to, and can turn it off or make a new link (the old one
// stops working). The page asks for the sender's name (and an email or phone, if they like) and the form's fields
// that make sense to someone outside: words, numbers, dates, yes/no, pick one. Teammate, job, equipment, place,
// contact, stock, photo and signature fields are left off, and a form that needs one of them can't be public.
// What's sent is a card in that chat, marked as from outside; it can save the answers or make a task (for whoever
// turned the link on), nothing that touches money or stock. Bots: a hidden field and a time check, and limits per
// address and per day. Everything they type goes into pages as text.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/forms5';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5567, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, TRUST_PROXY: '1', PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
for (let i = 0; i < 100; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(150); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
// A 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const upload = (tok) => async (name, q = {}, bytes = PNG) => {
  const r = await fetch(B + '/api/upload?' + new URLSearchParams({ name, ...q }), { method: 'PUT', headers: { authorization: 'Bearer ' + tok }, body: bytes });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const form = (o) => new URLSearchParams(o).toString();
const pub = async (key, body, ip) => fetch(B + '/f/' + key, { method: body ? 'POST' : 'GET', redirect: 'manual', headers: { ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}), ...(ip ? { 'x-forwarded-for': ip } : {}) }, body: body ? form(body) : undefined });
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Forms5 ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = call(r.body.token);
  let st = (await rico('GET', '/state')).body;
  r = await call()('POST', '/auth', { mode: 'join', workspace: 'Forms5 ' + t, code: st.workspace.inviteCode, name: 'Mo Lane', email: `mo${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  const mo = call(r.body.token);
  st = (await rico('GET', '/state')).body;
  const moId = st.workspace.members.find((m) => m.name === 'Mo Lane').id, ricoId = st.workspace.members.find((m) => m.name === 'Rico Vega').id;
  const office = (await rico('POST', '/channels', { name: 'office', memberIds: [ricoId] })).body.channels.find((x) => x.name === 'office');

  r = await rico('POST', '/forms', { name: 'Warranty <b>claim</b>', cmd: 'warranty', icon: '🛠', action: { kind: 'task', text: 'Warranty: {What happened}' }, fields: [
    { label: 'What happened', type: 'long', required: true }, { label: 'Install date', type: 'date' }, { label: 'Model', type: 'choice', options: ['A100', 'B200'] }, { label: 'Still working', type: 'yesno' }, { label: 'Who took it', type: 'member' }] });
  const wf = r.body;
  const W = Object.fromEntries(wf.fields.map((f) => [f.label, f.id]));
  ok((await mo('PATCH', `/forms/${wf.id}/public`, { on: true })).status === 403, 'a member can’t put a form on a public link');
  r = await rico('PATCH', `/forms/${wf.id}/public`, { on: true, channelId: office.id, thanks: 'Thanks, we’ll call you within a day.' });
  const key = r.body.public?.key;
  ok(r.status === 200 && r.body.public.on && /^[\w-]{20,}$/.test(key || '') && r.body.public.url?.endsWith('/f/' + key) && r.body.public.channelId === office.id, 'Rico turns its public link on, into #office');
  ok(!(await mo('GET', '/forms')).body.forms.find((x) => x.id === wf.id).public?.key, 'a member doesn’t get the link’s key');

  // The page.
  let res = await pub(key);
  let html = await res.text();
  ok(res.status === 200 && /Warranty &lt;b&gt;claim&lt;\/b&gt;/.test(html) && !/<b>claim<\/b>/.test(html), 'the page shows the form’s name as text');
  ok(/name="name"/.test(html) && new RegExp(`name="a_${W['What happened']}"`).test(html) && new RegExp(`name="a_${W['Install date']}"`).test(html) && /A100/.test(html), 'it asks for their name and the form’s own fields');
  ok(!new RegExp(`a_${W['Who took it']}`).test(html), 'not the teammate field');
  ok(/noindex/i.test(res.headers.get('x-robots-tag') || '') && /default-src 'none'/.test(res.headers.get('content-security-policy') || ''), 'not indexed, and a strict page policy');

  // Sending.
  const good = { name: 'Ana <img src=x> Burns', email: 'ana@x.test', [`a_${W['What happened']}`]: 'Leaks <script>alert(1)</script> at the seam', [`a_${W['Install date']}`]: '2026-03-02', [`a_${W.Model}`]: 'B200', [`a_${W['Still working']}`]: 'no', t: String(Date.now() - 10_000) };
  res = await pub(key, { ...good, [`a_${W['What happened']}`]: '' }, '10.0.0.1');
  ok(res.status === 400 && /is needed/.test(await res.text()), 'a needed answer left out: the page says so');
  res = await pub(key, { ...good, name: '' }, '10.0.0.1');
  ok(res.status === 400, 'their name is needed');
  res = await pub(key, good, '10.0.0.1');
  ok(res.status === 303 && /sent=1/.test(res.headers.get('location') || ''), 'sent: on to the thank-you page');
  html = await (await pub(key + '?sent=1')).text();
  ok(/we’ll call you within a day/.test(html), 'which says the team’s thanks');
  st = (await rico('GET', '/state')).body;
  const card = st.items.find((x) => x.form?.id === wf.id);
  ok(card && card.channelId === office.id && card.form.from?.name === 'Ana <img src=x> Burns' && card.form.from.email === 'ana@x.test', 'a card in #office, from Ana (outside the team)');
  ok(card.form.answers.find((a) => a.label === 'Model').show === 'B200' && card.form.answers.find((a) => a.label === 'Still working').show === 'No', 'with her answers');
  const task = Object.values(st.tasks).find((x) => /^Warranty: Leaks/.test(x.text));
  ok(task && task.assigneeId === ricoId && card.form.result.taskId === task.id, 'and a task for Rico, who turned the link on');
  ok(!(await mo('GET', '/state')).body.items.some((x) => x.id === card.id), 'Mo, not in #office, doesn’t see it');

  // Bots and floods.
  const before = (await rico('GET', '/state')).body.items.filter((x) => x.form?.id === wf.id).length;
  res = await pub(key, { ...good, website: 'spam.example' }, '10.0.0.2');
  ok(res.status === 303, 'the hidden field filled in: thanked');
  res = await pub(key, { ...good, t: String(Date.now()) }, '10.0.0.2');
  ok(res.status === 303, 'sent faster than a person types: thanked');
  ok((await rico('GET', '/state')).body.items.filter((x) => x.form?.id === wf.id).length === before, 'and nothing kept from either');
  let last;
  for (let i = 0; i < 11; i++) last = await pub(key, good, '10.0.0.3');
  ok(last.status === 429, 'eleven in an hour from one address: the last is refused');

  // A form that needs an inside field can't be public; one whose action touches stock or money neither.
  r = await rico('POST', '/forms', { name: 'Checkout', cmd: 'gearout', action: { kind: 'save' }, fields: [{ label: 'Job', type: 'job', required: true }] });
  r = await rico('PATCH', `/forms/${r.body.id}/public`, { on: true });
  ok(r.status === 400 && /Job/.test(r.body.error), 'a form that needs a job can’t be public (' + r.body?.error + ')');
  r = await rico('POST', '/forms', { name: 'Fuel', cmd: 'fuel', action: { kind: 'money' }, fields: [{ label: 'Amount', type: 'number', required: true }] });
  ok((await rico('PATCH', `/forms/${r.body.id}/public`, { on: true })).status === 400, 'nor one that logs money');

  // A new link: the old one stops working. Off: no page.
  r = await rico('PATCH', `/forms/${wf.id}/public`, { renew: true });
  const key2 = r.body.public.key;
  ok(key2 && key2 !== key && (await pub(key)).status === 404 && (await pub(key2)).status === 200, 'a new link: the old one is gone, the new one works');
  await rico('PATCH', `/forms/${wf.id}/public`, { on: false });
  ok((await pub(key2)).status === 404 && (await pub(key2, good, '10.0.0.4')).status === 404, 'turned off: no page, nothing taken');
  await rico('PATCH', `/forms/${wf.id}/public`, { on: true });
  await rico('DELETE', '/channels/' + office.id);
  ok((await pub(key2, good, '10.0.0.5')).status === 404, 'its chat deleted: it stops taking answers');
} catch (e) {
  console.log('FAIL threw: ' + e.stack);
  fails++;
} finally {
  srv.kill();
  if (fails) console.log(srv.log.split('\n').filter((l) => /error|Error/.test(l)).slice(-15).join('\n'));
}
console.log(fails ? `${fails} failed` : 'All passed.');
process.exit(fails ? 1 : 0);
