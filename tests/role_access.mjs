// Permissions by role (the team audit, 2026-11-28, step 2): the member switches were team-wide, all or nothing.
// A role can now turn a switch on or off for the people who have it (`access` on PATCH /roles/:id, `null` = the team's
// setting), plus two only roles give: `prices` (see job prices and money, send quotes) and `allJobs` (see and change
// every job, in a team set to "members see only theirs" too). If any of someone's roles turns a switch on, it's on;
// else if one turns it off, it's off; else the team's setting. Owners and admins have everything. The app gets each
// person's own (`myAccess`); what's sent live follows it (a contact reaches a dispatcher whose role has Contacts).
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from '../server/node_modules/ws/index.js';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/role_access';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5499, B = `http://127.0.0.1:${PORT}`;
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
const sockets = [];
const listen = (tok) => {
  const heard = [];
  const s = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { authorization: 'Bearer ' + tok } });
  s.on('message', (d) => { try { heard.push(JSON.parse(d)); } catch {} });
  sockets.push(s);
  return { heard, ready: new Promise((r) => s.once('open', r)) };
};
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Crew ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = call(r.body.token);
  let st = (await dana('GET', '/state')).body;
  const toks = {};
  const join = async (name, n) => { toks[name] = (await call()('POST', '/auth', { mode: 'join', workspace: 'Crew ' + t, code: st.workspace.inviteCode, name, email: `${name.split(' ')[0].toLowerCase()}${t}@t.test`, password: 'longenough' + n, device: 'Mac', deviceId: 'd' + n })).body.token; return call(toks[name]); };
  const marcus = await join('Marcus Lee', 2), luis = await join('Luis Ortega', 3), rosa = await join('Rosa Diaz', 4), jamie = await join('Jamie Park', 5);
  st = (await dana('GET', '/state')).body;
  const idOf = (name) => st.workspace.members.find((m) => m.name === name)?.id;
  // Members see only their jobs; Contacts off for members (the default).
  await dana('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true }, visibility: 'own' });
  const role = async (name, memberIds, access) => {
    const w = (await dana('POST', '/roles', { name, memberIds: memberIds.map(idOf) })).body;
    const id = w.roles.find((x) => x.name === name).id;
    return { id, r: access ? await dana('PATCH', '/roles/' + id, { access }) : null };
  };
  const disp = await role('Dispatcher', ['Marcus Lee'], { contacts: true, allJobs: true, teamSchedule: true });
  ok(disp.r.status === 200 && disp.r.body.roles.find((x) => x.id === disp.id)?.access?.contacts === true, 'an owner gives the Dispatcher role Contacts, every job and the team’s schedule');
  const est = await role('Estimator', ['Rosa Diaz'], { prices: true });
  const appr = await role('Apprentice', ['Jamie Park'], { vault: false, prices: true });
  await dana('PATCH', '/roles/' + appr.id, { access: { prices: null } });
  ok((await dana('GET', '/state')).body.workspace.roles.find((x) => x.id === appr.id).access?.prices === undefined, 'null puts a switch back to the team’s setting');
  ok((await dana('PATCH', '/roles/' + appr.id, { access: { nonsense: true } })).status === 400, 'a switch that isn’t one is refused');
  ok((await marcus('PATCH', '/roles/' + disp.id, { access: { prices: true } })).status === 403, 'a member can’t change what a role gives');

  // What each person gets.
  const mine = async (C) => (await C('GET', '/state')).body.workspace.myAccess;
  let a = await mine(marcus);
  ok(a?.contacts === true && a.allJobs === true && a.teamSchedule === true && a.prices === false, 'Marcus’s app is told his own access: Contacts, every job, the schedule, no prices');
  a = await mine(luis);
  ok(a?.contacts === false && a.allJobs === false && a.prices === false && a.vault === true, 'Luis, with no role, has the team’s settings');
  ok((await mine(jamie))?.vault === false, 'the Apprentice role turns Vault off for Jamie');
  ok((await mine(dana))?.prices === true && (await mine(dana)).contacts === true, 'an owner has everything');

  // Contacts.
  const c = (await dana('POST', '/contacts', { name: 'Mei Chen', phone: '555-0101' })).body;
  ok((await marcus('GET', '/contacts')).status === 200, 'Marcus opens Contacts');
  ok((await luis('GET', '/contacts')).status === 403, 'Luis still can’t');
  ok((await jamie('GET', '/vault')).status === 403, 'Jamie can’t open the Vault');
  const lm = listen(toks['Marcus Lee']), ll = listen(toks['Luis Ortega']);
  await Promise.all([lm.ready, ll.ready]);
  await dana('PATCH', '/contacts/' + (c.id ?? c.contact?.id), { phone: '555-0199' });
  await sleep(500);
  const heardContact = (L) => L.heard.some((x) => x.type === 'contact' && JSON.stringify(x).includes('555-0199'));
  ok(heardContact(lm), 'a contact changed reaches Marcus live');
  ok(!heardContact(ll), 'and not Luis');

  // Jobs: every job for the Dispatcher, prices for the Estimator.
  const p = (await dana('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  const tp = p.types.find((x) => x.key === 'trade_hvac');
  const valF = tp.fields.find((f) => f.key === 'value');
  const crewF = tp.fields.find((f) => f.type === 'person');
  const job = (await dana('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { [tp.primary]: 'Chen no-cool', [valF.id]: 740, [crewF.id]: idOf('Luis Ortega') } })).body;
  const other = (await dana('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { [tp.primary]: 'Office job', [valF.id]: 120 } })).body;
  const seen = async (C) => { const y = await C('GET', `/projects/${p.id}/records`); return (y.body?.records || y.body || []); };
  let list = await seen(marcus);
  ok(list.some((x) => x.id === other.id) && list.some((x) => x.id === job.id), 'Marcus sees every job, though the team is set to members see only theirs');
  ok(!(await seen(luis)).some((x) => x.id === other.id), 'Luis still sees only his');
  r = await marcus('PATCH', `/records/${other.id}`, { values: { [tp.primary]: 'Office job, reschedule' } });
  ok(r.status === 200, 'Marcus can change a job that isn’t his');
  // The job's Checklist follows (column-50: who sees it is seesJob, who ticks it is mayEditJob).
  r = await marcus('GET', `/records/${other.id}/steps`);
  const step0 = r.body?.tasks?.[0];
  ok(r.status === 200 && !!step0, 'Marcus opens the Checklist of a job he isn’t on');
  ok((await luis('GET', `/records/${other.id}/steps`)).status === 404, 'Luis can’t');
  r = await marcus('PATCH', '/tasks/' + step0?.id, { done: true });
  ok(r.status === 200 && r.body?.done === true, 'and Marcus ticks a step on it');
  // Prices: a Price list item's price is hidden from members unless a role gives prices.
  const pp = (await dana('POST', `/projects/${p.id}/schema`, { op: 'addTypeFrom', key: 'price_list' })).body.project;
  const pl = pp.types.find((x) => x.key === 'price_list');
  const priceF = pl.fields.find((f) => f.type === 'money');
  const item = (await dana('POST', `/projects/${p.id}/records`, { typeId: pl.id, values: { [pl.primary]: 'Capacitor 45/5', [priceF.id]: 85 } })).body;
  const priceFor = async (C) => (await seen(C)).find((x) => x.id === item.id)?.values[priceF.id];
  ok((await priceFor(rosa)) != null, 'Rosa, the Estimator, sees the price list’s prices');
  ok((await priceFor(marcus)) == null && (await priceFor(luis)) == null, 'Marcus and Luis don’t (their roles don’t give prices)');
  // A job's Value and its parts' costs are prices too (the team audit, step 6).
  const jobAs = async (C) => (await seen(C)).find((x) => x.id === job.id);
  const val0 = (await jobAs(dana))?.values[valF.id];
  ok(val0 != null && (await jobAs(luis))?.values[valF.id] == null, 'Luis doesn’t see his job’s Value; Dana does: ' + val0);
  ok((await luis('PATCH', `/records/${job.id}`, { values: { [valF.id]: 1 } })).status === 403, 'and Luis can’t change it');
  const partsF = tp.fields.find((f) => f.type === 'materials');
  await dana('PATCH', `/records/${job.id}`, { values: { [partsF.id]: { rows: [{ id: 'cap1', item: 'Capacitor 45/5', qty: 1, unit: 'each', cost_cents: 2800 }] } } });
  const lp = (await jobAs(luis))?.values[partsF.id];
  ok(lp?.rows?.[0]?.item === 'Capacitor 45/5' && lp.rows[0].cost == null, 'Luis sees the parts used, without their cost');
  r = await luis('PATCH', `/records/${job.id}`, { values: { [partsF.id]: { rows: [{ ...lp.rows[0], qty: 2 }, { id: 'tape1', item: 'Foil tape', qty: 1, unit: 'roll', cost_cents: 1 }] } } });
  const dp = (await jobAs(dana))?.values[partsF.id]?.rows || [];
  ok(r.status === 200 && dp.find((x) => x.id === 'cap1')?.qty === 2 && dp.find((x) => x.id === 'cap1')?.cost === 2800, 'he records 2 capacitors: the line keeps its $28 cost');
  ok(dp.find((x) => x.id === 'tape1') && dp.find((x) => x.id === 'tape1').cost == null, 'and a line he adds has no cost (what he sends isn’t taken as one)');
  // A role taken away takes its access with it.
  await dana('DELETE', '/roles/' + disp.id);
  ok((await marcus('GET', '/contacts')).status === 403, 'deleting the Dispatcher role takes Contacts away from Marcus');
  ok(!(await seen(marcus)).some((x) => x.id === other.id), 'and every job');
  // Two roles: on wins.
  await role('Office', ['Luis Ortega'], { contacts: false });
  await role('Sales', ['Luis Ortega'], { contacts: true });
  ok((await luis('GET', '/contacts')).status === 200, 'with one role turning Contacts off and another on, it’s on');
} catch (e) {
  ok(false, 'threw: ' + e.stack);
} finally {
  for (const s of sockets) s.close();
  srv.kill();
  if (fails) console.log(srv.log.slice(-1500));
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
}
