// Invites with roles (the team audit, 2026-11-28, step 6: "Invite has no role choice: everyone joins as a member and has
// to be changed after"). POST /invites { emails, roleIds } (the team's roles only); the invite lists them; whoever joins
// with that invite has those roles, and so what they give (a Dispatcher's Contacts) from their first sign-in.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/invite_roles';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5504, B = `http://127.0.0.1:${PORT}`;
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
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Inv ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = call(r.body.token);
  const w = (await dana('POST', '/roles', { name: 'Dispatcher' })).body;
  const disp = w.roles.find((x) => x.name === 'Dispatcher').id;
  await dana('PATCH', '/roles/' + disp, { access: { contacts: true } });
  ok((await dana('POST', '/invites', { emails: `x${t}@t.test`, roleIds: ['nope'] })).status === 400, 'a role that isn’t the team’s is refused');
  r = await dana('POST', '/invites', { emails: `marcus${t}@t.test`, roleIds: [disp] });
  const inv = r.body.invites?.[0];
  ok(r.status === 200 && inv?.roleIds?.join() === disp, 'an owner invites Marcus as a Dispatcher');
  ok((await dana('GET', '/invites')).body.find((x) => x.email === `marcus${t}@t.test`)?.roleIds?.join() === disp, 'Waiting to join lists his role');
  r = await call()('POST', '/auth', { mode: 'invite', invite: inv.link.split('/join/')[1], name: 'Marcus Lee', email: `marcus${t}@t.test`, password: 'longenough2', device: 'Phone', deviceId: 'm1' });
  ok(r.status === 200, '(setup) Marcus joins with the invite');
  const marcus = call(r.body.token);
  const me = r.body.workspace.members.find((m) => m.name === 'Marcus Lee');
  ok(me?.roleIds?.includes(disp) && me.role === 'member', 'he joins as a member with the Dispatcher role');
  ok((await marcus('GET', '/contacts')).status === 200, 'and has what it gives (Contacts) from his first sign-in');
  // An invite without roles is as before.
  r = await dana('POST', '/invites', { emails: `jamie${t}@t.test` });
  r = await call()('POST', '/auth', { mode: 'invite', invite: r.body.invites[0].link.split('/join/')[1], name: 'Jamie Park', email: `jamie${t}@t.test`, password: 'longenough3', device: 'Phone', deviceId: 'j1' });
  ok(!(r.body.workspace.members.find((m) => m.name === 'Jamie Park')?.roleIds || []).length, 'an invite without roles: no roles');
  ok((await call(r.body.token)('GET', '/contacts')).status === 403, 'and the team’s settings (no Contacts)');
} catch (e) {
  ok(false, 'threw: ' + e.stack);
} finally {
  srv.kill();
  if (fails) console.log(srv.log.slice(-1500));
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
}
