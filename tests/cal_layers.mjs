// Your own calendar layers (Calendar step 3, the owner 2026-11-28: "maybe option to show other things on the calendar
// … or do we allow users to create new blank calendars"): each person keeps up to 12 named, coloured layers
// (Time off, Truck service…), theirs alone, and any entry on their calendar can go on one. A layer that's deleted
// leaves its entries on My plans.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/cal_layers';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5531, B = `http://127.0.0.1:${PORT}`;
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
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Layers ' + t, name: 'Jo', email: `jo${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const jo = call(r.body.token);
  const code = (await jo('GET', '/state')).body.workspace.inviteCode;
  r = await call()('POST', '/auth', { mode: 'join', workspace: 'Layers ' + t, code, name: 'Sam', email: `sam${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  const sam = call(r.body.token);
  ok(Array.isArray((await jo('GET', '/state')).body.me.calLayers) && (await jo('GET', '/state')).body.me.calLayers.length === 0, 'no layers to start with');
  r = await jo('PUT', '/account/cal-layers', { layers: [{ id: 'off', name: '  Time off  ', color: 'green' }, { id: 'truck', name: 'Truck service', color: 'nope' }] });
  ok(r.status === 200 && JSON.stringify(r.body.layers) === JSON.stringify([{ id: 'off', name: 'Time off', color: 'green' }, { id: 'truck', name: 'Truck service', color: 'violet' }]), 'Jo saves two layers (names trimmed, an unknown colour is violet): ' + JSON.stringify(r.body));
  ok(JSON.stringify((await jo('GET', '/state')).body.me.calLayers) === JSON.stringify(r.body.layers), 'they come back with Jo’s account');
  ok((await sam('GET', '/state')).body.me.calLayers.length === 0, 'Sam’s are his own (none)');
  ok((await jo('PUT', '/account/cal-layers', { layers: 'x' })).status === 400, 'not a list: refused');
  ok((await jo('PUT', '/account/cal-layers', { layers: [{ id: 'a', name: '' }] })).status === 400, 'a layer needs a name');
  ok((await jo('PUT', '/account/cal-layers', { layers: [{ id: 'bad id!', name: 'X' }] })).status === 400, 'and a plain id');
  ok((await jo('PUT', '/account/cal-layers', { layers: Array.from({ length: 13 }, (_, i) => ({ id: 'l' + i, name: 'L' + i })) })).status === 400, 'at most 12');
  ok((await jo('PUT', '/account/cal-layers', { layers: [{ id: 'a', name: 'A' }, { id: 'a', name: 'B' }] })).status === 400, 'ids are different');
  ok((await jo('PUT', '/account/cal-layers', { layers: [{ id: 'n', name: 'x'.repeat(31) }] })).status === 400, 'names are short (30 at most)');
  // Entries on a layer.
  r = await jo('POST', '/entries', { text: 'Dentist', date: '2026-12-03', start: 600, end: 660, layer: 'off' });
  ok(r.status === 200 && (r.body.entry || r.body).layer === 'off', 'an entry goes on a layer: ' + JSON.stringify(r.body).slice(0, 120));
  const id = (r.body.entry || r.body).id;
  r = await jo('PATCH', '/entries/' + id, { layer: 'truck' });
  ok((r.body.entry || r.body).layer === 'truck', 'and moves to another');
  r = await jo('PATCH', '/entries/' + id, { layer: 'nope' });
  ok((r.body.entry || r.body).layer === null, 'a layer Jo doesn’t have is none (My plans)');
  r = await jo('PATCH', '/entries/' + id, { layer: 'off' });
  r = await jo('PATCH', '/entries/' + id, { layer: null });
  ok((r.body.entry || r.body).layer === null, 'and off a layer again');
  r = await sam('POST', '/entries', { text: 'Sam thing', date: '2026-12-03', layer: 'off' });
  ok((r.body.entry || r.body).layer === null, 'Sam can’t use Jo’s layer');
  // Deleting a layer leaves its entries on My plans.
  await jo('PATCH', '/entries/' + id, { layer: 'off' });
  r = await jo('PUT', '/account/cal-layers', { layers: [{ id: 'truck', name: 'Truck service', color: 'violet' }] });
  const e = (await jo('GET', '/state')).body.entries.find((x) => x.id === id);
  ok(r.status === 200 && e && !e.layer, 'Time off deleted: the dentist is back on My plans');
} catch (e) { ok(false, 'threw ' + (e.stack || e)); }
finally { srv.kill(); }
if (fails) console.log(srv.log.slice(-1500));
console.log(fails ? `cal_layers: ${fails} failed` : 'cal_layers: all passed');
process.exit(fails ? 1 : 0);
