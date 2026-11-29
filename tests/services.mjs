// Services (the owner, 2026-11-29: "you should be able to create and edit a service and link it to a cost or item in the
// money invoice quote flow, so when the user is creating a job it chooses what service and that already links to what the
// client should get billed"). A service (server/services.js, owners and admins make them) is a name, price lines that
// point at Money → Items (an item and a quantity: its price stays the item's, so changing the item changes the service),
// a checklist, a usual length in minutes and, optionally, the flow its jobs start on. GET /services: everyone who works
// jobs sees them, prices only if they see prices. POST /jobs takes serviceIds: the job gets the services' lines (they win
// over a flow's default items) and their checklist, and keeps which services it is for. POST /jobs with a list and no
// flow starts a job that isn't on a flow, with the same checks as adding a record to that list.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/services';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5521, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '' } });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
for (let i = 0; i < 100; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(150); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let b2 = null; try { b2 = JSON.parse(text); } catch { b2 = text; }
  return { status: r.status, body: b2 };
};
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Svc ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = call(r.body.token);
  let st = (await dana('GET', '/state')).body;
  r = await call()('POST', '/auth', { mode: 'join', workspace: 'Svc ' + t, code: st.workspace.inviteCode, name: 'Luis Ortega', email: `luis${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd2' });
  const luis = call(r.body.token);
  r = await call()('POST', '/auth', { mode: 'create', workspace: 'Other ' + t, name: 'Olive Other', email: `olive${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd3' });
  const olive = call(r.body.token);
  st = (await dana('GET', '/state')).body;
  await dana('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const p = (await dana('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  const tp = p.types.find((x) => x.key === 'trade_hvac');
  const list = { projectId: p.id, typeId: tp.id };
  const fid = (k) => tp.fields.find((f) => f.key === k || f.type === k)?.id;
  const itemsF = tp.fields.find((f) => f.type === 'items')?.id, checkF = tp.fields.find((f) => f.type === 'checklist')?.id;
  ok(!!itemsF && !!checkF, '(setup) the HVAC job list has price lines and a checklist');
  const labour = (await dana('POST', '/job-items', { name: 'Tune-up labour', price: 12900, unit: 'each' })).body?.item;
  const filter = (await dana('POST', '/job-items', { name: 'Filter', price: 2400, unit: 'each' })).body?.item;
  const permit = (await dana('POST', '/job-items', { name: 'Permit', price: 7500, taxable: false })).body?.item;
  ok(!!labour?.id && !!filter?.id && !!permit?.id, '(setup) three items in Money → Items');
  const dee = (await dana('POST', '/contacts', { name: 'Dee Chen', address: '1 Elm St' })).body;
  const deeId = dee.id || dee.contact?.id;

  // Making services.
  const tune = { name: 'AC tune-up', lines: [{ itemId: labour.id, qty: 1 }, { itemId: filter.id, qty: 2 }], checklist: ['Check refrigerant', 'Replace filter', 'Clean coils'], minutes: 90 };
  ok((await luis('POST', '/services', tune)).status === 403, 'a member can’t make a service');
  ok((await dana('POST', '/services', { ...tune, name: '  ' })).status === 400, 'a service needs a name');
  ok((await dana('POST', '/services', { ...tune, lines: [{ itemId: 'nope', qty: 1 }] })).status === 400, 'a line must be one of the team’s items');
  ok((await dana('POST', '/services', { ...tune, lines: [{ itemId: labour.id, qty: 0 }] })).status === 400, 'a line’s quantity is more than 0');
  ok((await dana('POST', '/services', { ...tune, minutes: 5000 })).status === 400, 'a usual length is up to a day');
  ok((await dana('POST', '/services', { ...tune, flowId: 'nope' })).status === 400, 'its flow must be one of the team’s');
  const ost = (await olive('GET', '/state')).body;
  await olive('PATCH', '/workspace', { tools: { ...ost.workspace.tools, projects: true } });
  const oItem = (await olive('POST', '/job-items', { name: 'Theirs', price: 100 })).body?.item;
  ok((await dana('POST', '/services', { ...tune, lines: [{ itemId: oItem.id, qty: 1 }] })).status === 400, 'another team’s item is refused');
  r = await dana('POST', '/services', tune);
  const s1 = r.body?.service;
  ok(r.status === 200 && s1?.id && s1.minutes === 90 && s1.checklist.length === 3, 'Dana makes “AC tune-up”: 90 minutes, a 3-step checklist');
  ok(s1?.total === 12900 + 2 * 2400 && s1.lines[1]?.name === 'Filter' && s1.lines[1]?.price === 2400, 'its lines read from Items: $129 + 2 × $24 = $177');
  const s2 = (await dana('POST', '/services', { name: 'Permit pull', lines: [{ itemId: permit.id, qty: 1 }], checklist: ['File permit', 'Replace filter'], minutes: 30 })).body?.service;
  ok(!!s2?.id, 'and “Permit pull”');

  // Reading them.
  r = await luis('GET', '/services');
  const ls1 = r.body?.services?.find((x) => x.id === s1.id);
  ok(r.status === 200 && ls1 && ls1.lines.length === 2 && ls1.lines[0].name === 'Tune-up labour', 'a member sees the services and what’s in them');
  ok(ls1 && ls1.total === undefined && ls1.lines.every((x) => x.price === undefined), 'but not their prices (members don’t see prices)');
  ok(!((await olive('GET', '/services')).body?.services || []).some((x) => x.id === s1.id), 'another team doesn’t see them');
  ok((await olive('PATCH', `/services/${s1.id}`, { name: 'Mine' })).status === 404, 'or change them');

  // The price follows the item.
  await dana('PATCH', `/job-items/${filter.id}`, { price: 3000 });
  r = await dana('GET', '/services');
  ok(r.body?.services?.find((x) => x.id === s1.id)?.total === 12900 + 2 * 3000, 'changing the filter’s price in Items changes the service: $189');
  r = await dana('PATCH', `/services/${s1.id}`, { minutes: 120, checklist: ['Check refrigerant', 'Replace filter'] });
  ok(r.status === 200 && r.body.service.minutes === 120 && r.body.service.checklist.length === 2, 'Dana changes its length and checklist');

  // A job from services, on no flow.
  r = await dana('POST', '/jobs', { list, serviceIds: [s1.id, s2.id], contactId: deeId, values: { job: 'Chen tune-up' } });
  const j1 = r.body?.job;
  ok(r.status === 200 && j1?.id && !r.body.run, 'a job starts from two services, on no flow: ' + (r.body?.error || ''));
  const rows = j1?.values?.[itemsF]?.rows || [];
  ok(rows.length === 3 && rows.map((x) => x.desc).join() === 'Tune-up labour,Filter,Permit' && rows[1].qty === 2 && rows[1].price === 3000, 'its price lines are the services’ lines, at today’s prices');
  ok(rows[2]?.taxable === false && rows.every((x) => x.from?.startsWith('item:')), 'an untaxed item stays untaxed, and each line says which item it came from');
  ok((j1?.values?.[checkF]?.items || []).map((x) => x.text).join('|') === 'Check refrigerant|Replace filter|File permit', 'its checklist is the services’ steps, each once');
  ok(j1?.serviceIds?.join() === [s1.id, s2.id].join(), 'and it keeps which services it is for');

  // A member starts one (services are the business's prices, not the member's): allowed, prices hidden from them.
  r = await luis('POST', '/jobs', { list, serviceIds: [s1.id], values: { job: 'Luis job' } });
  ok(r.status === 200 && r.body.job?.id, 'a member starts a job from a service: ' + (r.body?.error || ''));
  const lj = (await dana('GET', '/jobs')).body.jobs.find((x) => x.id === r.body.job?.id);
  ok(lj && lj.total === 12900 + 2 * 3000, 'it’s priced (the owner sees $189)');
  ok(JSON.stringify(r.body.job?.values?.[itemsF] || {}).indexOf('12900') < 0, 'the member isn’t sent the prices');
  ok((await luis('POST', '/jobs', { list, values: { job: 'Priced', [itemsF]: { rows: [{ desc: 'x', qty: 1, price: 5 }] } } })).status === 403, 'but a member still can’t type prices in themselves');

  // On a flow with default items: the services' lines win; without services, the flow's.
  const fl = (await dana('POST', '/job-flows', { name: 'Tune', list, items: [{ itemId: permit.id, qty: 3 }], steps: [{ kind: 'client', name: 'Client' }, { kind: 'book', name: 'Book' }] })).body;
  ok((await dana('POST', `/job-flows/${fl.id}/publish`)).status === 200, '(setup) a flow with a default item');
  r = await dana('POST', '/jobs', { flowId: fl.id, serviceIds: [s1.id], values: { job: 'On flow' } });
  ok(r.status === 200 && r.body.run && (r.body.job.values[itemsF]?.rows || []).map((x) => x.desc).join() === 'Tune-up labour,Filter', 'on a flow, the service’s lines win over the flow’s default items');
  r = await dana('POST', '/jobs', { flowId: fl.id, values: { job: 'Flow only' } });
  ok((r.body.job?.values?.[itemsF]?.rows || []).map((x) => `${x.desc}×${x.qty}`).join() === 'Permit×3', 'without a service, the flow’s default items as before');
  r = await dana('PATCH', `/services/${s1.id}`, { flowId: fl.id });
  ok(r.status === 200 && r.body.service.flowId === fl.id && r.body.service.list?.typeId === tp.id, 'a service can name the flow its jobs start on (and says which list that is)');

  // Refusals.
  ok((await dana('POST', '/jobs', { list, serviceIds: ['nope'], values: { job: 'x' } })).status === 400, 'an unknown service is refused');
  ok((await olive('POST', '/jobs', { list, values: { job: 'x' } })).status === 404, 'another team can’t start a job on our list');
  await dana('POST', `/job-items/${permit.id}/archive`);
  r = await dana('POST', '/jobs', { list, serviceIds: [s2.id], values: { job: 'x' } });
  ok(r.status === 400 && /Permit/.test(r.body?.error || ''), 'a service using an archived item says which: ' + (r.body?.error || ''));
  await dana('POST', `/job-items/${permit.id}/restore`);
  ok((await luis('DELETE', `/services/${s2.id}`)).status === 403, 'a member can’t remove a service');
  ok((await dana('DELETE', `/services/${s2.id}`)).status === 200, 'Dana removes “Permit pull”');
  ok(!(await dana('GET', '/services')).body.services.some((x) => x.id === s2.id), 'it’s gone from the list');
  ok((await dana('POST', '/jobs', { list, serviceIds: [s2.id], values: { job: 'x' } })).status === 400, 'and new jobs can’t use it');
  ok(!/Error|TypeError/.test(srv.log), 'no server errors' + (/Error/.test(srv.log) ? ': ' + srv.log.slice(-400) : ''));
} catch (e) { ok(false, 'threw: ' + e.stack); }
srv.kill();
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
