// A trades team's first day (the team audit, 2026-11-28, step 4). Running setup again (re-entering it, or pressing
// Set up my Jobs twice) made another Jobs board each time (four in the test): setup's Jobs project is kept, and a second
// run adds the trades newly picked to it. "Do you send quotes?" yes gives the Jobs project a Price list. A crew member
// on a trades team doesn't get "Add your AI key" or the agents step on their Get started list (they can't use either
// before an owner adds a key); their list starts with the calendar.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/setup_trades';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5503, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
for (let i = 0; i < 100; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(150); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Summit ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = call(r.body.token);
  await dana('PATCH', '/setup', { solo: false, kind: 'trades' });
  await dana('PATCH', '/workspace', { tools: { projects: true } });
  const jobsProjects = async () => ((await dana('GET', '/projects')).body || []).filter((p) => p.template === 'trades');
  const p1 = (await dana('POST', '/projects', { template: 'trades', trades: ['hvac'], name: 'Jobs', setup: true })).body;
  ok(!!p1?.id && p1.types.some((x) => x.key === 'trade_hvac'), 'setup makes the Jobs project');
  const p2 = (await dana('POST', '/projects', { template: 'trades', trades: ['hvac', 'roofing'], name: 'Jobs', setup: true })).body;
  const all = await jobsProjects();
  ok(all.length === 1 && p2.id === p1.id, 'running setup again makes no second Jobs project: ' + all.length);
  ok(p2.types.filter((x) => x.key === 'trade_hvac').length === 1 && p2.types.some((x) => x.key === 'trade_roofing'), 'it adds the trade newly picked (Roofing) to it, and HVAC once');
  ok(p2.types.find((x) => x.key === 'trade_roofing').name === 'Roofing and gutters' && p2.types.find((x) => x.key === 'trade_hvac').name === 'HVAC', 'lists are named like trades: HVAC, Roofing and gutters (not “Roofing jobs”)');
  // A Jobs project made outside setup (Boards → New) is its own.
  const p3 = (await dana('POST', '/projects', { template: 'trades', trades: ['concrete'], name: 'Concrete division' })).body;
  ok(p3.id !== p1.id && (await jobsProjects()).length === 2, 'a Jobs project made by hand is still a new one');
  // Setup's project gone: setup makes a new one.
  await dana('DELETE', '/projects/' + p1.id);
  const p4 = (await dana('POST', '/projects', { template: 'trades', trades: ['plumbing'], setup: true })).body;
  ok(p4.id !== p1.id && p4.types.some((x) => x.key === 'trade_plumbing'), 'if setup’s project was deleted, setup makes a new one');

  // Do you send quotes?
  r = await dana('PATCH', '/setup', { quotes: true });
  ok(r.status === 200 && r.body.setup.quotes === true, 'the answer is kept');
  const p4b = (await dana('GET', '/projects')).body.find((x) => x.id === p4.id);
  ok(p4b.types.filter((x) => x.key === 'price_list').length === 1, 'yes gives the Jobs project a Price list');
  await dana('PATCH', '/setup', { quotes: true });
  ok((await dana('GET', '/projects')).body.find((x) => x.id === p4.id).types.filter((x) => x.key === 'price_list').length === 1, 'once');
  ok((await dana('PATCH', '/setup', { quotes: 'maybe' })).status === 400, 'quotes is yes or no');
  // The price list speaks trades (the team audit, step 6): units and the project's trades as categories.
  const pl = p4b.types.find((x) => x.key === 'price_list');
  const units = pl.fields.find((f) => f.key === 'unit').choices.map((c) => c.label);
  ok(['lin ft', 'square', 'cu yd'].every((u) => units.includes(u)), 'its units have linear feet, squares and cubic yards: ' + units.join(', '));
  ok(pl.fields.find((f) => f.key === 'category').choices.map((c) => c.label).join() === 'Plumbing', 'and its categories are the project’s trades');

  // A crew member's Get started.
  let st = (await dana('GET', '/state')).body;
  const luis = call((await call()('POST', '/auth', { mode: 'join', workspace: 'Summit ' + t, code: st.workspace.inviteCode, name: 'Luis Ortega', email: `luis${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' })).body.token);
  const keys = ((await luis('GET', '/home/start')).body.start || []).map((x) => x.key);
  ok(keys[0] === 'calendar' && !keys.includes('ai') && !keys.includes('agents'), 'a crew member’s Get started has no AI key or agents step, and starts with the calendar: ' + keys.join(','));
} catch (e) {
  ok(false, 'threw: ' + e.stack);
} finally {
  srv.kill();
  if (fails) console.log(srv.log.slice(-1500));
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
}
