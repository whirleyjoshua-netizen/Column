// Jobs → Map (the owner, 2026-11-29: "add maps as a full sub tab under Jobs … today's jobs or by date jobs, and the
// details and who is assigned"). GET /api/jobs/map takes the same from/to/undated as /api/map/jobs and gives the same
// points, with Jobs (not the Map tool) as its switch. Each job point now also carries its client's name, who's on it
// (person fields plus everyone on its visits in the range) and its visits in the range; a job is in the range by its
// Scheduled day or by any visit in it. Nothing about prices, and members still see only the jobs they may.
//
// Shape: points[]: { kind: 'job', id, projectId, name, address, lat, lng, client, stage, flow, next, scheduled, day,
//   people: [{ id, name }], visits: [{ id, kind, date, start, end, done, memberIds, people }] }
import fs from 'node:fs';
import http from 'node:http';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/jobs_map';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5494, M_PORT = 5493, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };

// A stand-in Mapbox: an address's longitude is its first number.
const fake = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  res.setHeader('content-type', 'application/json');
  const n = Number((String(u.searchParams.get('q') || '').match(/\d+/) || [])[0]);
  res.end(JSON.stringify({ features: n ? [{ geometry: { coordinates: [-(n % 180), 33.4] } }] : [] }));
});
await new Promise((r) => fake.listen(M_PORT, '127.0.0.1', r));

const env = { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', STRIPE_PRICE: '', SKIP_SETUP: '1', NODE_ENV: 'test', MAPBOX_API: `http://127.0.0.1:${M_PORT}`, MAPBOX_TOKEN: 'tok' };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env, stdio: ['ignore', 'pipe', 'pipe'] });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
let up = false;
for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(B + '/api/health')).ok; } catch {} if (!up) await sleep(150); }
if (!up) { console.log('FAIL the server didn’t start\n' + srv.log.slice(-2000)); process.exit(1); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Map ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = call(r.body.token);
  let st = (await rico('GET', '/state')).body;
  const join = async (name, n) => (await call()('POST', '/auth', { mode: 'join', workspace: 'Map ' + t, code: st.workspace.inviteCode, name, email: `${name.split(' ')[0].toLowerCase()}${t}@t.test`, password: 'longenough' + n, device: 'Mac', deviceId: 'd' + n })).body.token;
  const sam = call(await join('Sam Reed', 3)), mia = call(await join('Mia Cruz', 4));
  st = (await rico('GET', '/state')).body;
  const idOf = (name) => st.workspace.members.find((m) => m.name === name)?.id;
  const samId = idOf('Sam Reed'), miaId = idOf('Mia Cruz');
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true, map: true } });
  const tz = st.workspace.tz || 'UTC';
  const day = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(Date.now() + n * 86400000);

  const p = (await rico('POST', '/projects', { template: 'trades', trades: ['cleaning'] })).body;
  const tp = p.types[0];
  const fk = (pred) => tp.fields.find(pred)?.key;
  const custKey = fk((f) => f.type === 'contact'), crewKey = fk((f) => f.type === 'person' && f.key === 'crew') || fk((f) => f.type === 'person');
  ok(!!custKey && !!crewKey, '(setup) the job list has a client field and a person field: ' + custKey + ' ' + crewKey);
  const dana = (await rico('POST', '/contacts', { name: 'Dana Ruiz', email: 'dana@x.test', phone: '555-0100', address: '10 Client Way' })).body;
  const danaId = dana.id ?? dana.contact?.id;
  const job = async (name, values = {}) => (await rico('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { job: name, ...values } })).body;
  const visit = (j, date, memberIds, start = 540) => rico('POST', `/records/${j.id}/visits`, { kind: 'Service', date, start, end: start + 60, memberIds });

  const jToday = await job('Today job', { [custKey]: danaId });
  r = await visit(jToday, day(0), [samId], 540);
  ok(r.status === 200, '(setup) a visit today for Sam: ' + r.status + ' ' + (r.body?.error || ''));
  await rico('PATCH', `/records/${jToday.id}`, { values: { [crewKey]: miaId } }); // a lead who isn't on the visit
  const jTomorrow = await job('Tomorrow job', { address: '22 Next St', scheduled: day(1) });
  const jTwo = await job('Two-day job', { address: '23 Two St' });
  await visit(jTwo, day(2), [miaId], 600);
  await visit(jTwo, day(6), [samId, miaId], 480);
  const jUndated = await job('Undated job', { address: '24 Someday Ln' });

  const ids = (b) => (b?.points || []).filter((x) => x.kind === 'job').map((x) => x.id);
  const pt = (b, id) => (b?.points || []).find((x) => x.id === id);

  // 1. Today.
  r = await rico('GET', `/jobs/map?from=${day(0)}&to=${day(0)}`);
  ok(r.status === 200 && ids(r.body).includes(jToday.id) && !ids(r.body).includes(jTomorrow.id) && !ids(r.body).includes(jTwo.id), 'Jobs → Map for today: only today’s jobs: ' + r.status + ' ' + JSON.stringify(ids(r.body)));
  const a = pt(r.body, jToday.id);
  ok(a?.client === 'Dana Ruiz' && a.address === '10 Client Way' && a.projectId === p.id && a.day === day(0), 'a point has its client’s name, address, board and day: ' + JSON.stringify(a));
  ok((a?.people || []).map((x) => x.name).sort().join() === 'Mia Cruz,Sam Reed', 'who’s on it: the job’s person field (Mia) and the visit’s crew (Sam): ' + JSON.stringify(a?.people));
  ok(a?.visits?.length === 1 && a.visits[0].date === day(0) && a.visits[0].start === 540 && a.visits[0].kind === 'Service' && a.visits[0].people.join() === 'Sam Reed' && a.visits[0].done === false, 'and its visits in the range, with time and who: ' + JSON.stringify(a?.visits));
  ok(!/dana@x\.test|555-0100|total|price/.test(JSON.stringify(r.body?.points?.filter((x) => x.kind === 'job'))), 'no client email or phone and no prices on a job point');

  // 2. By date: a visit in the range brings the job in even when its Scheduled day is another.
  r = await rico('GET', `/jobs/map?from=${day(6)}&to=${day(6)}`);
  const b = pt(r.body, jTwo.id);
  ok(!!b && b.scheduled !== day(6), 'a job with a visit on the day shows, though its Scheduled day is another (' + b?.scheduled + ')');
  ok(b?.visits?.length === 1 && b.visits[0].date === day(6) && b.visits[0].people.slice().sort().join() === 'Mia Cruz,Sam Reed' && b.day === day(6), 'only that day’s visit is listed, with both people: ' + JSON.stringify(b?.visits));
  r = await rico('GET', `/jobs/map?from=${day(0)}&to=${day(7)}`);
  ok(pt(r.body, jTwo.id)?.visits?.length === 2 && ids(r.body).includes(jTomorrow.id) && !ids(r.body).includes(jUndated.id), 'a week: both visits, the scheduled job, no undated one');
  const days = ids(r.body).map((id) => pt(r.body, id).day);
  ok(days.every((d, i) => !i || days[i - 1] <= d), 'in day order: ' + JSON.stringify(days));
  ok(ids((await rico('GET', `/jobs/map?from=${day(0)}&to=${day(7)}&undated=1`)).body).includes(jUndated.id), 'undated=1 adds jobs with no day');
  ok((await rico('GET', '/jobs/map?from=2026-13-40')).status === 400, 'a bad day is refused');
  await rico('POST', '/contacts', { name: 'Lone Client', email: 'lone@x.test', address: '11 Lonely Rd' });
  r = await rico('GET', `/jobs/map?from=${day(0)}&to=${day(7)}`);
  ok((r.body?.points || []).some((x) => x.kind === 'client'), '(control) owners get clients with no job among the points');
  r = await rico('GET', `/jobs/map?from=${day(0)}&to=${day(7)}&clients=0`);
  ok(!(r.body?.points || []).some((x) => x.kind === 'client') && ids(r.body).includes(jTwo.id), 'clients=0 leaves them out (and doesn’t look them up)');

  // 3. The same points as Map → Jobs.
  const m1 = (await rico('GET', `/map/jobs?from=${day(0)}&to=${day(7)}`)).body, m2 = (await rico('GET', `/jobs/map?from=${day(0)}&to=${day(7)}`)).body;
  ok(JSON.stringify(ids(m1)) === JSON.stringify(ids(m2)), 'Map → Jobs gives the same jobs');

  // 4. Members: Jobs is the switch, not the Map tool; and only jobs they may see.
  await rico('PATCH', '/workspace', { memberAccess: { map: false } });
  ok((await sam('GET', '/map/jobs')).status === 403, '(control) with the Map off for members, Map → Jobs is refused');
  r = await sam('GET', `/jobs/map?from=${day(0)}&to=${day(0)}`);
  ok(r.status === 200 && ids(r.body).includes(jToday.id), 'but Jobs → Map works for Sam: ' + r.status + ' ' + (r.body?.error || ''));
  ok(!(r.body?.points || []).some((x) => x.kind === 'client'), 'members get no client points');
  await rico('PATCH', '/workspace', { memberAccess: { map: true, projects: false } });
  ok((await mia('GET', '/jobs/map')).status === 403, 'with Boards off for members, no Jobs → Map');
  await rico('PATCH', '/workspace', { memberAccess: { projects: true } });
  await rico('PATCH', '/workspace', { tools: { projects: false } });
  ok((await rico('GET', '/jobs/map')).status === 403, 'with Boards off for the team, no Jobs → Map');
} catch (e) {
  ok(false, 'threw: ' + (e.stack || e));
} finally {
  srv.kill();
  fake.close();
}
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
