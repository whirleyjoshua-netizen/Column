// Job time (the owner, 2026-12-09: "job time recording tool … for users to record time on a job, separate from a clock in
// to a timeclock"). Its own record, apart from the time clock's punches: a timer on a job (one running per person;
// starting another job's stops it) that doesn't touch the clock, and time logged by hand for a day, each with a note
// and billable or not. Anyone who can see the job records their own time on it; owners and admins log and fix
// anyone's. GET /job-time?recordId lists a job's time with totals per person; GET /job-time/sheet a report (and CSV).
// A job's costing counts each person's job time on it in place of their clocked time.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/job_time';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5579, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1', NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
for (let i = 0; i < 100; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(150); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-time-zone': 'America/Los_Angeles', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let b = null; try { b = JSON.parse(text); } catch { b = text; }
  return { status: r.status, body: b, type: r.headers.get('content-type') || '' };
};
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'JT ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = call(r.body.token);
  let st = (await dana('GET', '/state')).body;
  const join = async (name, n) => call((await call()('POST', '/auth', { mode: 'join', workspace: 'JT ' + t, code: st.workspace.inviteCode, name, email: `${name.split(' ')[0].toLowerCase()}${t}@t.test`, password: 'longenough' + n, device: 'Mac', deviceId: 'd' + n })).body.token);
  const luis = await join('Luis Ortega', 2), jamie = await join('Jamie Park', 3);
  st = (await dana('GET', '/state')).body;
  const idOf = (n) => st.workspace.members.find((m) => m.name === n).id;
  const LUIS = idOf('Luis Ortega'), JAMIE = idOf('Jamie Park');
  await dana('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true }, visibility: 'own', laborRates: { [LUIS]: 40 } });
  const p = (await dana('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  const tp = p.types.find((x) => x.key === 'trade_hvac');
  const mk = async (name, crew) => (await dana('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { job: name, ...(crew ? { crew } : {}) } })).body;
  const j1 = await mk('Chen no-cool', LUIS), j2 = await mk('Whitfield tune-up', LUIS), office = await mk('Office job');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
  const yday = new Date(Date.now() - 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });

  // 1. A timer, apart from the clock.
  ok((await luis('GET', '/job-time')).body?.running === null, 'no timer running to start with');
  ok((await luis('POST', '/job-time/start', { recordId: office.id })).status === 404, 'not on a job you can’t see');
  await luis('POST', '/clock/in', { recordId: j2.id });
  r = await luis('POST', '/job-time/start', { recordId: j1.id, note: 'Diagnosing the compressor' });
  ok(r.status === 200 && r.body.running?.recordId === j1.id && r.body.running.note === 'Diagnosing the compressor' && !r.body.running.end, 'Luis starts a timer on the Chen job, with a note');
  ok((await luis('GET', '/clock')).body.open?.recordId === j2.id, 'his clock stays as it was (on the Whitfield job): job time is its own');
  ok((await luis('POST', '/job-time/start', { recordId: j1.id })).body.running.id === r.body.running.id, 'starting again on the same job keeps the one timer');
  const firstId = r.body.running.id;
  r = await luis('POST', '/job-time/start', { recordId: j2.id });
  const list1 = (await dana('GET', `/job-time?recordId=${j1.id}`)).body;
  ok(r.body.running?.recordId === j2.id && list1.entries.find((x) => x.id === firstId)?.end, 'starting on another job stops the first');
  r = await luis('POST', '/job-time/stop', { note: 'Filters swapped' });
  ok(r.status === 200 && r.body.running === null && r.body.stopped?.note === 'Filters swapped', 'Stop ends it, with a note');
  ok((await luis('POST', '/job-time/stop')).status === 409, 'stopping with nothing running says so');
  ok((await luis('GET', '/clock')).body.open?.recordId === j2.id, 'and the clock still runs');

  // 2. Logged by hand.
  r = await luis('POST', '/job-time', { recordId: j1.id, day: yday, minutes: 150, note: 'Install', billable: true });
  const logged = r.body?.entry;
  ok(r.status === 200 && logged?.minutes === 150 && logged.day === yday && logged.billable === true && logged.memberId === LUIS, 'Luis logs 2h 30m on the Chen job for yesterday, billable');
  r = await luis('POST', '/job-time', { recordId: j1.id, day: today, hours: '1.25', note: 'Callback, our fault', billable: false });
  ok(r.status === 200 && r.body.entry.minutes === 75 && r.body.entry.billable === false, 'and 1.25 hours today, not billable');
  for (const [body, why] of [
    [{ recordId: j1.id, day: today, minutes: 0 }, 'no time'],
    [{ recordId: j1.id, day: today, minutes: 1500 }, 'more than a day'],
    [{ recordId: j1.id, day: 'someday', minutes: 30 }, 'a day that isn’t a date'],
    [{ recordId: j1.id, day: new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10), minutes: 30 }, 'a day in the future'],
  ]) ok((await luis('POST', '/job-time', body)).status === 400, 'refused: ' + why);
  ok((await luis('POST', '/job-time', { recordId: j1.id, day: today, minutes: 30, memberId: JAMIE })).status === 403, 'a member can’t log time for someone else');
  r = await dana('POST', '/job-time', { recordId: j1.id, day: today, minutes: 60, memberId: JAMIE, note: 'Helper' });
  ok(r.status === 200 && r.body.entry.memberId === JAMIE && r.body.entry.by === 'Dana Brooks', 'an owner logs an hour for Jamie, kept with who logged it');

  // 3. A job's time, with totals.
  r = await luis('GET', `/job-time?recordId=${j1.id}`);
  const byLuis = r.body?.people?.find((x) => x.memberId === LUIS);
  ok(r.status === 200 && r.body.entries.length >= 4 && byLuis?.minutes >= 225 && r.body.billable >= 150 + 60 && r.body.total >= 225 + 60, 'the job lists its time, with totals per person and billable: ' + JSON.stringify({ total: r.body?.total, billable: r.body?.billable, people: r.body?.people }));
  ok(r.body.entries.every((x) => x.name), 'each with who it was');
  ok((await jamie('GET', `/job-time?recordId=${office.id}`)).status === 404, 'not a job someone can’t see');

  // 4. Fixing.
  ok((await jamie('PATCH', `/job-time/${logged.id}`, { minutes: 10 })).status === 403, 'someone can’t change another’s time');
  r = await luis('PATCH', `/job-time/${logged.id}`, { minutes: 165, note: 'Install, two units' });
  ok(r.status === 200 && r.body.entry.minutes === 165 && r.body.entry.note === 'Install, two units' && r.body.entry.editedBy === 'Luis Ortega', 'Luis fixes his own entry, kept with who changed it');
  r = await dana('PATCH', `/job-time/${firstId}`, { start: Date.now() - 3 * 3600e3, end: Date.now() - 3600e3 });
  ok(r.status === 200 && r.body.entry.minutes === 120, 'an owner fixes a timer’s start and end: 2 hours');
  ok((await dana('PATCH', `/job-time/${firstId}`, { start: Date.now(), end: Date.now() - 1000 })).status === 400, 'refused: an end before its start');
  ok((await dana('PATCH', `/job-time/${firstId}`, { start: Date.now() - 30 * 3600e3, end: Date.now() })).status === 400, 'refused: longer than a day');
  const extra = (await luis('POST', '/job-time', { recordId: j2.id, day: today, minutes: 20 })).body.entry;
  ok((await jamie('DELETE', `/job-time/${extra.id}`)).status === 403 && (await luis('DELETE', `/job-time/${extra.id}`)).status === 200, 'only Luis (or an admin) deletes his entry');

  // 5. Costing counts it: Luis at $40/h on the Chen job.
  const cost = (await dana('GET', `/records/${j1.id}/costing`)).body;
  const lh = (165 + 75 + 120) / 60; // Luis's job time on it: 6 hours (his clock ran on the Whitfield job, not this one)
  ok(cost && cost.hours >= lh + 1 - 0.01 && cost.hoursFrom === 'job time' && cost.labor >= Math.round(lh * 40), 'the job’s costing counts job time (Luis 6h at $40, Jamie 1h unpriced): ' + JSON.stringify({ hours: cost?.hours, labor: cost?.labor, from: cost?.hoursFrom, unpriced: cost?.unpricedHours }));

  // 6. The report.
  r = await dana('GET', `/job-time/sheet?from=${yday}&to=${today}`);
  const rl = r.body?.people?.find((x) => x.memberId === LUIS);
  ok(r.status === 200 && rl?.jobs?.some((j) => j.recordId === j1.id && j.minutes >= 240) && rl.billable >= 165, 'owners see everyone’s job time, per job, with billable: ' + JSON.stringify(rl?.jobs));
  r = await luis('GET', `/job-time/sheet?from=${yday}&to=${today}`);
  ok(r.status === 200 && r.body.people.length === 1 && r.body.people[0].memberId === LUIS, 'members see their own');
  r = await dana('GET', `/job-time/sheet?from=${yday}&to=${today}&csv=1`);
  ok(r.status === 200 && /text\/csv/.test(r.type) && /Person,Date,Job,Hours,Billable,Note/.test(r.body) && r.body.includes('Chen no-cool'), 'and a CSV');
  ok((await dana('GET', `/job-time/sheet?from=${today}&to=${yday}`)).status === 400, 'refused: dates the wrong way round');
} catch (e) {
  ok(false, 'threw: ' + (e.stack || e));
} finally {
  srv.kill();
}
if (fails) console.log(srv.log.slice(-1500));
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
