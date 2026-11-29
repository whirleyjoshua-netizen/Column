// Pausing someone instead of removing them (the team audit, 2026-11-28, step 2): a seasonal tech, someone on leave.
// PATCH /members/:id { paused: true|false } (owners; admins for members, the same as roles). Paused: signed out
// everywhere, can't sign in (name, email or join with their account) or use an API key, and the app says why; they
// stay on the team as themselves, with their roles, visits and jobs, and come back as the same person. You can't pause
// yourself, or the last owner. The People list says who's paused.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/member_pause';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5500, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1', NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
for (let i = 0; i < 100; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(150); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const t = Date.now();
try {
  const team = 'Pause ' + t;
  let r = await call()('POST', '/auth', { mode: 'create', workspace: team, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = call(r.body.token);
  let st = (await dana('GET', '/state')).body;
  const join = async (name, n) => (await call()('POST', '/auth', { mode: 'join', workspace: team, code: st.workspace.inviteCode, name, email: `${name.split(' ')[0].toLowerCase()}${t}@t.test`, password: 'longenough' + n, device: 'Mac', deviceId: 'd' + n })).body.token;
  const benTok = await join('Ben Carter', 2), priyaTok = await join('Priya Shah', 3);
  const ben = call(benTok), priya = call(priyaTok);
  st = (await dana('GET', '/state')).body;
  const idOf = (name) => st.workspace.members.find((m) => m.name === name)?.id;
  const benId = idOf('Ben Carter');
  await dana('PATCH', '/members/' + idOf('Priya Shah'), { role: 'admin' });
  await dana('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const roleW = (await dana('POST', '/roles', { name: 'Concrete crew', memberIds: [benId] })).body;
  const p = (await dana('POST', '/projects', { template: 'trades', trades: ['concrete'] })).body;
  const tp = p.types[0];
  const crewF = tp.fields.find((f) => f.type === 'person');
  const job = (await dana('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { [tp.primary]: 'Lot 12 slab', ...(crewF ? { [crewF.id]: benId } : {}) } })).body;
  const day = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
  await dana('POST', `/records/${job.id}/visits`, { kind: 'Pour', date: day, start: 420, end: 720, memberIds: [benId] });

  ok((await ben('PATCH', '/members/' + idOf('Priya Shah'), { paused: true })).status === 403, 'a member can’t pause anyone');
  ok((await dana('PATCH', '/members/' + idOf('Dana Brooks'), { paused: true })).status === 400, 'you can’t pause yourself');
  ok((await priya('PATCH', '/members/' + idOf('Dana Brooks'), { paused: true })).status === 403, 'an admin can’t pause an owner');
  r = await priya('PATCH', '/members/' + benId, { paused: true });
  ok(r.status === 200 && r.body.members.find((m) => m.id === benId)?.paused === true, 'Priya pauses Ben, and the People list says so');
  ok((await ben('GET', '/state')).status === 401, 'Ben is signed out');
  r = await call()('POST', '/auth', { mode: 'signin', workspace: team, name: 'Ben Carter', password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  ok(r.status === 403 && /paused/i.test(r.body?.error || ''), 'Ben can’t sign in with his name, and is told he’s paused');
  r = await call()('POST', '/auth', { mode: 'email', email: `ben${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  ok(r.status === 403 && /paused/i.test(r.body?.error || ''), 'or with his email');
  r = await call()('POST', '/auth', { mode: 'join', workspace: team, code: st.workspace.inviteCode, name: 'Ben Carter', email: `ben${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  ok(r.status === 403, 'or by joining again with his account');
  st = (await dana('GET', '/state')).body;
  ok(st.workspace.members.some((m) => m.id === benId) && st.workspace.members.find((m) => m.id === benId).roleIds.includes(roleW.roles[0].id), 'Ben is still on the team, with his role');
  const visits = (await dana('GET', `/records/${job.id}/visits`)).body;
  ok(visits.some((v) => (v.memberIds || []).includes(benId)), 'and his visit is still his');

  r = await priya('PATCH', '/members/' + benId, { paused: false });
  ok(r.status === 200 && !r.body.members.find((m) => m.id === benId)?.paused, 'Priya unpauses him');
  r = await call()('POST', '/auth', { mode: 'signin', workspace: team, name: 'Ben Carter', password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  ok(r.status === 200 && r.body.workspace.members.find((m) => m.name === 'Ben Carter')?.id === benId, 'Ben signs in again as the same person');
  ok((await dana('PATCH', '/members/' + benId, { paused: 'yes' })).status === 400, 'paused is true or false');
  // An admin's API key: it stops while they're paused (only owners pause admins).
  const keyTok = (await priya('POST', '/integrations/keys', { name: 'Priya’s sheet' })).body?.token;
  const v1 = () => fetch(B + '/api/v1/projects', { headers: { authorization: 'Bearer ' + keyTok } }).then((y) => y.status);
  ok(!!keyTok && (await v1()) === 200, '(setup) Priya’s API key works');
  ok((await dana('PATCH', '/members/' + idOf('Priya Shah'), { paused: true })).status === 200, 'Dana, an owner, pauses Priya, an admin');
  ok((await v1()) === 401, 'her API key stops working');
  await dana('PATCH', '/members/' + idOf('Priya Shah'), { paused: false });
  ok((await v1()) === 200, 'and works again when she’s back');

} catch (e) {
  ok(false, 'threw: ' + e.stack);
} finally {
  srv.kill();
  if (fails) console.log(srv.log.slice(-1500));
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
}
