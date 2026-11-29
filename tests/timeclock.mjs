// The time clock (the team audit, 2026-11-28, step 7: "no clock in/out, job timer or payroll export; job costing counted
// 1.5 labor hours from the visit's booked time"). Each person has at most one running punch: POST /clock/in (on a job or
// visit they can see, or just on the clock), POST /clock/out; clocking in on another job closes the one running (switching
// jobs). GET /clock: your running punch and today's. GET /clock/sheet?from&to: owners and admins everyone's punches with
// totals per person and day (members their own), and ?csv=1 for payroll. Owners and admins fix a punch (a forgotten
// clock-out) with PATCH /clock/:id, kept with who fixed it. A job's costing counts clocked time when it has any (at each
// person's rate), else its visits' length as before; Hours shows what was clocked.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/timeclock';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5506, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1', NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
for (let i = 0; i < 100; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(150); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-time-zone': 'America/Los_Angeles', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let body2 = null; try { body2 = JSON.parse(text); } catch { body2 = text; }
  return { status: r.status, body: body2, type: r.headers.get('content-type') || '' };
};
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Clock ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = call(r.body.token);
  let st = (await dana('GET', '/state')).body;
  const join = async (name, n) => call((await call()('POST', '/auth', { mode: 'join', workspace: 'Clock ' + t, code: st.workspace.inviteCode, name, email: `${name.split(' ')[0].toLowerCase()}${t}@t.test`, password: 'longenough' + n, device: 'Mac', deviceId: 'd' + n })).body.token);
  const luis = await join('Luis Ortega', 2), jamie = await join('Jamie Park', 3);
  st = (await dana('GET', '/state')).body;
  const idOf = (n) => st.workspace.members.find((m) => m.name === n).id;
  await dana('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true }, visibility: 'own', laborRates: { [idOf('Luis Ortega')]: 40 } });
  const p = (await dana('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  const tp = p.types.find((x) => x.key === 'trade_hvac');
  const mk = async (name, crew) => (await dana('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { job: name, ...(crew ? { crew } : {}) } })).body;
  const j1 = await mk('Chen no-cool', idOf('Luis Ortega')), j2 = await mk('Whitfield tune-up', idOf('Luis Ortega')), office = await mk('Office job');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
  const v1 = (await dana('POST', `/records/${j1.id}/visits`, { kind: 'Repair', date: today, start: 480, end: 570, memberIds: [idOf('Luis Ortega')] })).body;

  // Clock in and out.
  ok((await luis('GET', '/clock')).body?.open === null, 'nobody’s on the clock to start with');
  ok((await luis('POST', '/clock/in', { recordId: office.id })).status === 404, 'you can’t clock in on a job you can’t see');
  r = await luis('POST', '/clock/in', { recordId: j1.id, visitId: v1.id ?? v1.visit?.id });
  ok(r.status === 200 && r.body.open?.recordId === j1.id && !r.body.open.out, 'Luis clocks in on the Chen job');
  ok((await luis('POST', '/clock/in', { recordId: j1.id })).body.today.length === 1, 'clocking in again on the same job keeps the one punch');
  r = await luis('POST', '/clock/in', { recordId: j2.id });
  ok(r.body.open?.recordId === j2.id && r.body.today.length === 2 && r.body.today.find((x) => x.recordId === j1.id)?.out, 'clocking in on another job closes the first (switching jobs)');
  r = await luis('POST', '/clock/out');
  ok(r.status === 200 && r.body.open === null && r.body.today.every((x) => x.out), 'he clocks out');
  ok((await luis('POST', '/clock/out')).status === 409, 'clocking out when not on the clock says so');
  r = await jamie('POST', '/clock/in', {});
  ok(r.status === 200 && r.body.open && !r.body.open.recordId, 'Jamie clocks in on no job (shop time)');

  // Fixing a punch: Luis's Chen punch was really 8:00–10:00 (2 hours).
  const chen = (await luis('GET', '/clock')).body.today.find((x) => x.recordId === j1.id);
  const inAt = chen.in, outAt = chen.in + 2 * 3600e3;
  ok((await luis('PATCH', '/clock/' + chen.id, { out: outAt })).status === 403, 'a member can’t change a punch');
  r = await dana('PATCH', '/clock/' + chen.id, { in: inAt, out: outAt, note: 'Forgot to clock out' });
  ok(r.status === 200 && r.body.punch?.out === outAt && r.body.punch.editedBy === 'Dana Brooks', 'an owner fixes it, and it says who did');
  ok((await dana('PATCH', '/clock/' + chen.id, { out: inAt - 1000 })).status === 400, 'a punch can’t end before it starts');

  // The timesheet.
  r = await dana('GET', `/clock/sheet?from=${today}&to=${today}`);
  const lp = r.body.people?.find((x) => x.id === idOf('Luis Ortega'));
  ok(r.status === 200 && lp && lp.minutes >= 120 && lp.minutes < 125, 'the owner’s timesheet: Luis 2 hours (and a moment on the other job): ' + lp?.minutes);
  ok(r.body.people.some((x) => x.id === idOf('Jamie Park') && x.running), 'Jamie is on the clock right now');
  ok((await luis('GET', `/clock/sheet?from=${today}&to=${today}`)).body.people.every((x) => x.id === idOf('Luis Ortega')), 'a member’s timesheet has only them');
  r = await dana('GET', `/clock/sheet?from=${today}&to=${today}&csv=1`);
  ok(r.status === 200 && /text\/csv/.test(r.type) && /Luis Ortega/.test(r.body) && /Chen no-cool/.test(r.body) && /^Person,Date,In,Out,Hours,Job/m.test(r.body), 'and a CSV for payroll');

  // Job costing uses the clock.
  r = await dana('GET', `/records/${j1.id}/costing`);
  ok(r.status === 200 && Math.abs((r.body.hours ?? r.body.costing?.hours) - 2) < 0.05 && (r.body.labor ?? r.body.costing?.labor) === 8000 && (r.body.hoursFrom ?? r.body.costing?.hoursFrom) === 'clock', 'the Chen job’s cost counts the 2 clocked hours at Luis’s $40: ' + JSON.stringify(r.body).slice(0, 200));

  // Hours.
  const sunday = (() => { const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - d.getUTCDay()); return d.toISOString().slice(0, 10); })();
  r = await dana('GET', '/hours?week=' + sunday);
  const lh = r.body.people.find((x) => x.id === idOf('Luis Ortega'));
  ok(lh && lh.clocked >= 120 && lh.days.find((d) => d.day === today)?.clocked >= 120, 'Hours shows what Luis clocked: ' + lh?.clocked);
} catch (e) {
  ok(false, 'threw: ' + e.stack);
} finally {
  srv.kill();
  if (fails) console.log(srv.log.slice(-1500));
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
}
