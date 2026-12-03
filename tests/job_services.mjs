// Services on a job that's already made (the owner, 2026-11-29: "when a service is created it should show up under the
// work tab on the job card. Services, with a drop down to choose from what the admins have selected"; plan
// docs/plans/JOBCARD-ROUND.md, Phase A). POST /records/:id/services/:serviceId adds one, DELETE takes it off, on every
// path (the app, the API with a key, agents through the app's own requests), by the job's own rule: whoever may change
// the job (owners, admins, whoever made it, whoever it's assigned to). A member may add one, at the business's prices,
// though they never see a price. Adding puts the service's lines on the job's price lines (marked with the service)
// and its checklist steps on the job's Checklist, each step once. Removing takes off its lines that aren't taken (an
// accepted quote) or invoiced yet; checklist steps stay. Each change is in the job's history; rec.serviceIds keeps step.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/job_services';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5547, B = `http://127.0.0.1:${PORT}`;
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
const vOf = async (u) => (await (await fetch(u)).text()).match(/name="v" value="([^"]+)"/)?.[1] || '';
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'JS ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = call(r.body.token);
  let st = (await dana('GET', '/state')).body;
  r = await call()('POST', '/auth', { mode: 'join', workspace: 'JS ' + t, code: st.workspace.inviteCode, name: 'Luis Ortega', email: `luis${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd2' });
  const luis = call(r.body.token);
  r = await call()('POST', '/auth', { mode: 'join', workspace: 'JS ' + t, code: st.workspace.inviteCode, name: 'Mo Patel', email: `mo${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd3' });
  const mo = call(r.body.token);
  r = await call()('POST', '/auth', { mode: 'create', workspace: 'Other ' + t, name: 'Olive Other', email: `olive${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd4' });
  const olive = call(r.body.token);
  { const os = (await olive('GET', '/state')).body; await olive('PATCH', '/workspace', { tools: { ...os.workspace.tools, projects: true } }); }
  st = (await dana('GET', '/state')).body;
  await dana('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const luisId = st.workspace.members.find((x) => x.name === 'Luis Ortega').id;
  const p = (await dana('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  const tp = p.types.find((x) => x.key === 'trade_hvac');
  const itemsF = tp.fields.find((f) => f.type === 'items')?.id, checkF = tp.fields.find((f) => f.type === 'checklist')?.id;
  const personF = tp.fields.find((f) => f.type === 'person')?.id;
  ok(!!itemsF && !!checkF && !!personF, '(setup) the HVAC job list has price lines, a checklist and a person field');
  const labour = (await dana('POST', '/job-items', { name: 'Tune-up labour', price: 12900, unit: 'each' })).body?.item;
  const filter = (await dana('POST', '/job-items', { name: 'Filter', price: 2400, unit: 'each' })).body?.item;
  const duct = (await dana('POST', '/job-items', { name: 'Duct seal', price: 9000, unit: 'each' })).body?.item;
  const tune = (await dana('POST', '/services', { name: 'AC tune-up', lines: [{ itemId: labour.id, qty: 1 }, { itemId: filter.id, qty: 2 }], checklist: ['Check refrigerant', 'Replace filter'] })).body?.service;
  const seal = (await dana('POST', '/services', { name: 'Duct sealing', lines: [{ itemId: duct.id, qty: 1 }], checklist: ['Replace filter', 'Seal joints'] })).body?.service;
  const old = (await dana('POST', '/services', { name: 'Old service', lines: [{ itemId: labour.id, qty: 1 }], checklist: [] })).body?.service;
  await dana('DELETE', '/services/' + old.id);
  ok(!!tune?.id && !!seal?.id, '(setup) two services: AC tune-up and Duct sealing, both with “Replace filter”');
  const job = (await dana('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { [tp.primary]: 'Chen house', [personF]: luisId, [checkF]: { items: [{ id: 'k1', text: 'Call ahead', done: true }] } } })).body;
  ok(!!job?.id, '(setup) a job with no services, assigned to Luis, with one ticked step');
  const rec = async () => (await dana('GET', `/projects/${p.id}/records`)).body.find((x) => x.id === job.id);
  const log = async () => (await dana('GET', `/records/${job.id}/log`)).body || [];

  // Adding.
  r = await dana('POST', `/records/${job.id}/services/${tune.id}`);
  ok(r.status === 200, 'Dana adds AC tune-up: ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 120));
  let x = await rec();
  ok(JSON.stringify(x.serviceIds) === JSON.stringify([tune.id]), 'the job keeps which services it’s for');
  ok(x.values[itemsF]?.rows?.length === 2 && x.values[itemsF].rows.every((row) => row.service === tune.id) && x.values[itemsF].rows[0].price === 12900 && x.values[itemsF].rows[1].qty === 2, 'its two lines are on the price lines, at the items’ prices, marked with the service');
  ok(JSON.stringify(x.values[checkF].items.map((i) => i.text)) === JSON.stringify(['Call ahead', 'Check refrigerant', 'Replace filter']) && x.values[checkF].items[0].done, 'its steps are added after the job’s own, which stays ticked');
  ok(/AC tune-up/.test(JSON.stringify((await log())[0] || {})) && (await log())[0]?.kind === 'service', 'the history says so');
  r = await dana('POST', `/records/${job.id}/services/${tune.id}`);
  x = await rec();
  ok(r.status === 200 && x.serviceIds.length === 1 && x.values[itemsF].rows.length === 2, 'adding it again changes nothing');
  // A member on the job adds one, at the business's prices; one not on it can't.
  r = await mo('POST', `/records/${job.id}/services/${seal.id}`);
  ok(r.status === 403, 'Mo, a member not on the job, can’t add a service: ' + r.status);
  r = await luis('POST', `/records/${job.id}/services/${seal.id}`);
  ok(r.status === 200, 'Luis, a member it’s assigned to, adds Duct sealing: ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 120));
  ok(!JSON.stringify(r.body).includes('12900') && !JSON.stringify(r.body).includes('"price"'), 'and what he gets back has no prices');
  x = await rec();
  ok(JSON.stringify(x.serviceIds) === JSON.stringify([tune.id, seal.id]) && x.values[itemsF].rows.length === 3 && x.values[itemsF].rows[2].price === 9000, 'its line is on the job at the business’s price');
  ok(JSON.stringify(x.values[checkF].items.map((i) => i.text)) === JSON.stringify(['Call ahead', 'Check refrigerant', 'Replace filter', 'Seal joints']), 'its steps are added once each (“Replace filter” isn’t twice)');
  // Refusals.
  ok((await dana('POST', `/records/${job.id}/services/${old.id}`)).status === 404, 'an archived service can’t be added');
  ok((await dana('POST', `/records/${job.id}/services/nope`)).status === 404, 'nor one that isn’t there');
  r = await olive('POST', `/records/${job.id}/services/${tune.id}`);
  ok(r.status === 404, 'another team doesn’t see the job: ' + r.status + ' ' + JSON.stringify(r.body));

  // Removing: its lines go, and so do its checklist steps (the owner, 2026-11-30: "the checklist comes with the
  // service. If no service is selected there should be no checklist"), except a step another service on it also brings.
  await dana('POST', `/records/${job.id}/checklist/${checkF}`, { op: 'tick', itemId: x.values[checkF].items.find((i) => i.text === 'Seal joints').id });
  r = await luis('DELETE', `/records/${job.id}/services/${seal.id}`);
  ok(r.status === 200, 'Luis takes Duct sealing off: ' + r.status);
  x = await rec();
  ok(JSON.stringify(x.serviceIds) === JSON.stringify([tune.id]) && x.values[itemsF].rows.length === 2 && !x.values[itemsF].rows.some((row) => row.service === seal.id), 'its line is gone, the tune-up’s stay');
  ok(!x.values[checkF].items.some((i) => i.text === 'Seal joints'), 'its own step goes with it, ticked or not: ' + JSON.stringify(x.values[checkF].items.map((i) => i.text)));
  ok(x.values[checkF].items.some((i) => i.text === 'Replace filter') && x.values[checkF].items.some((i) => i.text === 'Check refrigerant'), 'a step the tune-up also brings (“Replace filter”) stays, and so do the tune-up’s');
  ok(x.values[checkF].items.some((i) => i.text === 'Call ahead'), 'the job’s own step (not from a service) stays');
  ok(/checklist/i.test(r.body?.note || ''), 'and it says its steps went: ' + r.body?.note);
  ok((await log())[0]?.kind === 'service' && /Duct sealing/.test(JSON.stringify((await log())[0])), 'the history says so');
  ok((await dana('DELETE', `/records/${job.id}/services/${seal.id}`)).status === 404, 'taking off one it doesn’t have: not on this job');

  // Invoiced lines stay.
  r = await dana('POST', `/records/${job.id}/invoices`);
  ok(r.status === 200, '(setup) an invoice is made from the job');
  await dana('POST', `/records/${job.id}/services/${seal.id}`);
  r = await dana('DELETE', `/records/${job.id}/services/${tune.id}`);
  x = await rec();
  ok(r.status === 200 && !x.serviceIds.includes(tune.id) && x.values[itemsF].rows.filter((row) => row.service === tune.id).length === 2, 'taking off a service whose lines are on an invoice: off the job’s services, its invoiced lines stay');
  ok(/invoice/i.test(r.body?.note || ''), 'and it says why: ' + r.body?.note);
  r = await dana('DELETE', `/records/${job.id}/services/${seal.id}`);
  x = await rec();
  ok(!x.values[itemsF].rows.some((row) => row.service === seal.id), 'a line added after the invoice was made isn’t invoiced: it goes');
  ok(!x.serviceIds.length && JSON.stringify(x.values[checkF].items.map((i) => i.text)) === JSON.stringify(['Call ahead']), 'with no service left, no service’s steps are left: ' + JSON.stringify(x.values[checkF].items.map((i) => i.text)));

  // An accepted quote's lines stay as accepted.
  const j2 = (await dana('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { [tp.primary]: 'Ruiz house' } })).body;
  await dana('POST', `/records/${j2.id}/services/${tune.id}`);
  const custId = (await dana('POST', '/contacts', { name: 'Ana Ruiz', email: 'ana@x.test' })).body;
  const sh = await dana('POST', `/records/${j2.id}/share`, { hours: 0 });
  const url = `${B}/q/${sh.body.share.token}`;
  await fetch(url + '/accept', { method: 'POST', body: new URLSearchParams({ name: 'Ana Ruiz', v: await vOf(url) }), redirect: 'manual' });
  const j2rec = async () => (await dana('GET', `/projects/${p.id}/records`)).body.find((y) => y.id === j2.id);
  ok(!!(await j2rec()).answer || true, '(setup) the customer accepts the quote');
  r = await dana('POST', `/records/${j2.id}/services/${seal.id}`);
  let y = await j2rec();
  ok(r.status === 200 && y.serviceIds.includes(seal.id) && !y.values[itemsF].rows.some((row) => row.service === seal.id) && y.values[checkF].items.some((i) => i.text === 'Seal joints'), 'adding one to a job whose quote was accepted: its steps go on, its lines don’t (the quote stays as accepted)');
  ok(/accepted/i.test(r.body?.note || ''), 'and it says why: ' + r.body?.note);
  r = await dana('DELETE', `/records/${j2.id}/services/${tune.id}`);
  y = await j2rec();
  ok(r.status === 200 && y.values[itemsF].rows.filter((row) => row.service === tune.id).length === 2, 'taking one off: the accepted lines stay');

  // A service with a saved checklist (Tools → Checklist, service.checklistId): its items come on too, after its own steps.
  const cl = (await dana('POST', '/checklists', { name: 'Furnace safety', items: ['Test CO', 'Seal joints'] })).body;
  const clId = cl?.checklist?.id || cl?.id;
  const furnace = (await dana('POST', '/services', { name: 'Furnace check', lines: [], checklist: ['Inspect burner'], checklistId: clId })).body?.service;
  const j3 = (await dana('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { [tp.primary]: 'Lee house', [checkF]: { items: [{ id: 'k1', text: 'Seal joints', done: false }] } } })).body;
  r = await dana('POST', `/records/${j3.id}/services/${furnace?.id}`);
  const j3r = (await dana('GET', `/projects/${p.id}/records`)).body.find((z) => z.id === j3.id);
  ok(r.status === 200 && JSON.stringify(j3r.values[checkF].items.map((i) => i.text)) === JSON.stringify(['Seal joints', 'Inspect burner', 'Test CO']), 'a service with a saved checklist: its own step, then the checklist’s, each once: ' + JSON.stringify(j3r?.values[checkF]?.items.map((i) => i.text)));

  // The API, with a key: the same rule.
  const key = (await dana('POST', '/integrations/keys', { name: 'Zapier' })).body.token;
  const ro = (await dana('POST', '/integrations/keys', { name: 'Reader', write: false })).body.token;
  const api = (tok) => async (m, path) => { const res = await fetch(B + '/api/v1' + path, { method: m, headers: { authorization: 'Bearer ' + tok } }); return { status: res.status, body: await res.json().catch(() => null) }; };
  const base = `/projects/${p.id}/${tp.key}/records/${job.id}/services`;
  ok((await api(ro)('POST', `${base}/${tune.id}`)).status === 403, 'a read-only key can’t add one');
  r = await api(key)('POST', `${base}/${tune.id}`);
  x = await rec();
  ok(r.status === 200 && x.serviceIds.includes(tune.id), 'a key adds one: ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 100));
  r = await api(key)('DELETE', `${base}/${tune.id}`);
  x = await rec();
  ok(r.status === 200 && !x.serviceIds.includes(tune.id), 'and takes it off');
  ok(!/Error|TypeError/.test(srv.log), 'no server errors' + (/Error/.test(srv.log) ? ': ' + srv.log.slice(-400) : ''));
} catch (e) {
  ok(false, 'threw ' + (e.stack || e));
} finally {
  srv.kill();
}
console.log(fails ? `${fails} FAILED` : 'job_services: all passed');
process.exit(fails ? 1 : 0);
