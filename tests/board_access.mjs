// Board access (the flow editor rework, step 3; docs/jobflows/BOARD-ACCESS.md): owners and admins preset the boards in
// a person's workspace, for the person or a role: every board, or only these; and the board their Boards opens on.
// A person's own setting wins; else their roles' together. Owners and admins see every board.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/board_access';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5516, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1', NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
for (let i = 0; i < 100; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(150); }
if (!(await fetch(B + '/api/health').then((x) => x.ok, () => false))) { console.log('FAIL the server didn’t start\n' + srv.log.slice(-2000)); process.exit(1); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Access ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = call(r.body.token);
  let st = (await rico('GET', '/state')).body;
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const join = async (name, n) => call((await call()('POST', '/auth', { mode: 'join', workspace: 'Access ' + t, code: st.workspace.inviteCode, name, email: `${name.toLowerCase()}${t}@t.test`, password: 'longenough' + n, device: 'Mac', deviceId: 'd' + n })).body.token);
  const sam = await join('Sam', 2), ana = await join('Ana', 3);
  const idOf = async (who) => (await who('GET', '/state')).body.me.memberId;
  const samId = await idOf(sam), anaId = await idOf(ana);
  const hvac = (await rico('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  const roof = (await rico('POST', '/projects', { template: 'trades', trades: ['roofing'] })).body;
  const ops = (await rico('POST', '/projects', { template: 'team' })).body;
  const mine = async (who) => (await who('GET', '/state')).body.workspace.myBoards;
  const set = (who, body) => who('PATCH', '/workspace', { boardAccess: body });

  ok(JSON.stringify(await mine(sam)) === JSON.stringify({ mode: 'all', boards: [], start: null, via: null }), 'with nothing set, a member has every board');
  ok((await sam('GET', '/state')).body.workspace.boardAccess === undefined, 'a member isn’t sent the team’s board access');

  // ---- a person ----
  r = await set(rico, { who: 'person', id: samId, rule: { mode: 'only', boards: [hvac.id], start: hvac.id } });
  ok(r.status === 200 && r.body?.boardAccess?.people?.[samId]?.mode === 'only', `an owner sets Sam to only HVAC (${r.status} ${r.body?.error || ''})`);
  ok(JSON.stringify(await mine(sam)) === JSON.stringify({ mode: 'only', boards: [hvac.id], start: hvac.id, via: 'person' }), 'Sam’s workspace has only HVAC, and opens on it');
  r = await set(sam, { who: 'person', id: samId, rule: { mode: 'all' } });
  ok(r.status === 403, `a member doesn’t change board access (${r.status})`);
  r = await set(rico, { who: 'person', id: samId, rule: { mode: 'only', boards: [] } });
  ok(r.status === 400, `only these with no board is refused (${r.status} ${r.body?.error || ''})`);
  r = await set(rico, { who: 'person', id: 'nobody', rule: { mode: 'all' } });
  ok(r.status === 400, `someone not on the team is refused (${r.status})`);
  r = await set(rico, { who: 'person', id: samId, rule: { mode: 'only', boards: [hvac.id, 'nope'], start: roof.id } });
  ok(JSON.stringify(r.body?.boardAccess?.people?.[samId]) === JSON.stringify({ mode: 'only', boards: [hvac.id], start: null }), 'unknown boards are dropped, and a start board not among them is too');

  // ---- a role ----
  const crew = (await rico('POST', '/roles', { name: 'Crew', memberIds: [samId, anaId] })).body.roles.find((x) => x.name === 'Crew');
  const roofers = (await rico('POST', '/roles', { name: 'Roofers', memberIds: [anaId] })).body.roles.find((x) => x.name === 'Roofers');
  r = await set(rico, { who: 'role', id: crew.id, rule: { mode: 'only', boards: [hvac.id], start: hvac.id } });
  ok(r.status === 200, `an owner sets the Crew role to only HVAC (${r.status} ${r.body?.error || ''})`);
  await set(rico, { who: 'role', id: roofers.id, rule: { mode: 'only', boards: [roof.id] } });
  const a = await mine(ana);
  ok(a.mode === 'only' && a.boards.length === 2 && a.boards.includes(hvac.id) && a.boards.includes(roof.id) && a.start === hvac.id && a.via === 'role', `Ana’s two roles give her both their boards (${JSON.stringify(a)})`);
  ok((await mine(sam)).via === 'person', 'Sam’s own setting wins over his role’s');
  await set(rico, { who: 'person', id: samId, rule: null });
  ok(JSON.stringify(await mine(sam)) === JSON.stringify({ mode: 'only', boards: [hvac.id], start: hvac.id, via: 'role' }), 'cleared, Sam follows the Crew role');
  await set(rico, { who: 'role', id: roofers.id, rule: { mode: 'all', start: ops.id } });
  ok((await mine(ana)).mode === 'all', 'a role giving every board wins over one giving only some');
  r = await set(rico, { who: 'role', id: 'nope', rule: { mode: 'all', start: ops.id } });
  ok(r.status === 400, `a role not on the team is refused (${r.status})`);

  // ---- owners and admins, and a board deleted ----
  await set(rico, { who: 'person', id: await idOf(rico), rule: { mode: 'only', boards: [roof.id], start: roof.id } });
  const rb = await mine(rico);
  ok(rb.mode === 'all' && rb.start === roof.id, `an owner keeps every board, and still opens on the one picked (${JSON.stringify(rb)})`);
  await set(rico, { who: 'role', id: roofers.id, rule: null });
  r = await rico('DELETE', '/projects/' + hvac.id);
  const sNow = await mine(sam);
  ok(r.status === 200 && sNow.mode === 'only' && !sNow.boards.length && sNow.start === null, `a deleted board leaves their list, and only stays only (${r.status} ${JSON.stringify(sNow)})`);
} catch (e) {
  console.log('FAIL ' + (e.stack || e));
  fails++;
} finally {
  srv.kill();
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
