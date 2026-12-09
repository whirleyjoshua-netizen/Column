// Trade services (the owner, 2026-12-09: "all of our trades … have services and pre-made checklists in those services.
// all this needs to connect with our services and checklist tabs … so when loaded the services page is already loaded
// with the preset services as well as the checklist tool page with checklists that belong to those services … along
// with being able to create their own of both custom from scratch"). server/trades.js TRADE_SERVICES: each trade's
// services, each with its checklist. Making a trade board (POST /projects template 'trades') loads them for an owner or
// admin; POST /services/load { trade } loads them on a team that picked its trades before (the owner: a "Load
// services" button, never automatic). No prices (the owner: "Add a price"). Loading twice adds nothing twice.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/trade_services';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5612, B = `http://127.0.0.1:${PORT}`;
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
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Trade ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = call(r.body.token);
  let st = (await dana('GET', '/state')).body;
  r = await call()('POST', '/auth', { mode: 'join', workspace: 'Trade ' + t, code: st.workspace.inviteCode, name: 'Luis Ortega', email: `luis${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd2' });
  const luis = call(r.body.token);
  r = await call()('POST', '/auth', { mode: 'create', workspace: 'Other ' + t, name: 'Olive Other', email: `olive${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd3' });
  const olive = call(r.body.token);
  st = (await dana('GET', '/state')).body;
  await dana('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });

  // what each trade sells
  r = await dana('GET', '/services/trades');
  ok(r.status === 200 && r.body.trades?.length === 40, 'every trade (40) has services to load: ' + r.body.trades?.length);
  const hv = r.body.trades?.find((x) => x.key === 'hvac');
  ok(hv && hv.name === 'HVAC' && hv.count === 4 && hv.loaded === 0 && !hv.onBoards, 'HVAC: 4 services, none loaded, not on a board yet');

  // making a trade board loads its services and their checklists
  const p = (await dana('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  ok(!!p?.id, '(setup) Dana makes an HVAC board');
  let svcs = (await dana('GET', '/services')).body.services;
  const names = svcs.map((s) => s.name).sort();
  ok(names.join('|') === 'HVAC estimate|HVAC install|HVAC maintenance|HVAC repair', 'the Services page has HVAC’s services: ' + names.join(', '));
  const maint = svcs.find((s) => s.name === 'HVAC maintenance');
  ok(maint.minutes === 90 && maint.lines.length === 0 && maint.icon === '❄️', 'each with its usual length, its icon, and no price (the business adds it)');
  ok(maint.checklistName === 'HVAC maintenance' && maint.checklistItems?.[0] === 'Check the thermostat', 'each linked to its checklist: ' + maint.checklistName);
  ok(svcs.find((s) => s.name === 'HVAC repair').checklistName === 'HVAC job', 'repair uses the trade’s own checklist');
  let cls = (await dana('GET', '/checklists')).body.checklists;
  ok(cls.map((c) => c.name).sort().join('|') === 'HVAC estimate|HVAC install|HVAC job|HVAC maintenance', 'the Checklist tool has their checklists, each once: ' + cls.map((c) => c.name).join(', '));
  ok(cls.every((c) => c.byId === st.me.memberId), 'made by whoever made the board');
  r = await dana('GET', '/services/trades');
  ok(r.body.trades.find((x) => x.key === 'hvac')?.loaded === 4 && r.body.trades.find((x) => x.key === 'hvac')?.onBoards, 'HVAC shows as loaded and on a board');

  // a job from a service brings that checklist
  r = await dana('POST', '/jobs', { list: { projectId: p.id, typeId: p.types.find((x) => x.key === 'trade_hvac').id }, serviceIds: [maint.id], values: { job: 'Chen tune-up' } });
  const tp = p.types.find((x) => x.key === 'trade_hvac'), checkF = tp.fields.find((f) => f.type === 'checklist').id;
  const steps = r.body.job?.values?.[checkF]?.items?.map((x) => x.text) || [];
  ok(r.status === 200 && steps[0] === 'Check the thermostat' && !steps.includes('Talk to the customer about the problem'), 'a job for HVAC maintenance starts with its steps, not the board’s: ' + (r.body.error || steps.slice(0, 2).join(', ')));

  // adding a service to a job that's already made: its steps replace the board's own list while nobody's ticked one
  r = await dana('POST', '/jobs', { list: { projectId: p.id, typeId: tp.id }, values: { job: 'Plain job' } });
  const plain = r.body.job;
  const inst = svcs.find((s) => s.name === 'HVAC install');
  r = await dana('POST', `/records/${plain.id}/services/${inst.id}`);
  let st2 = r.body.record?.values?.[checkF]?.items?.map((x) => x.text) || [];
  ok(r.status === 200 && st2[0] === 'Confirm sizing (load calculation)' && !st2.includes('Talk to the customer about the problem'), 'adding HVAC install to a job: its steps, not the board’s as well: ' + (r.body.error || st2.slice(0, 2).join(', ')));
  r = await dana('POST', '/jobs', { list: { projectId: p.id, typeId: tp.id }, values: { job: 'Started job' } });
  const started = r.body.job;
  const rec0 = (await dana('GET', `/records/${started.id}`)).body;
  const items0 = (rec0.record || rec0).values?.[checkF]?.items || (tp.fields.find((f) => f.id === checkF).list || []).map((text, i) => ({ id: 's' + i, text, done: false }));
  await dana('PATCH', `/records/${started.id}`, { values: { [checkF]: { items: items0.map((x, i) => ({ ...x, done: i === 0 })) } } });
  r = await dana('POST', `/records/${started.id}/services/${inst.id}`);
  st2 = r.body.record?.values?.[checkF]?.items?.map((x) => x.text) || [];
  ok(st2.includes(items0[0].text) && st2.includes('Confirm sizing (load calculation)'), 'once work is ticked, the job keeps its steps and the service’s are added');

  // loading again adds nothing twice; editing them is the team's own
  r = await dana('POST', '/services/load', { trade: 'hvac' });
  ok(r.status === 200 && r.body.added === 0 && r.body.checklists === 0, 'loading HVAC again adds nothing: ' + JSON.stringify(r.body));
  await dana('PATCH', '/services/' + maint.id, { name: 'AC tune-up' });
  r = await dana('POST', '/services/load', { trade: 'hvac' });
  ok(r.body.added === 0 && (await dana('GET', '/services')).body.services.length === 4, 'nor after one is renamed');
  await dana('DELETE', '/services/' + maint.id);
  r = await dana('POST', '/services/load', { trade: 'hvac' });
  ok(r.body.added === 0, 'nor after one is removed (it stays removed)');

  // a trade picked before: the button
  r = await dana('POST', '/services/load', { trade: 'roofing' });
  ok(r.status === 200 && r.body.added === 5 && r.body.checklists === 5, 'Load roofing services adds its 5 services and 5 checklists: ' + JSON.stringify(r.body));
  svcs = (await dana('GET', '/services')).body.services;
  ok(svcs.find((s) => s.name === 'Gutters')?.checklistItems?.[0] === 'Measure runs and downspouts', 'Gutters gets the gutter steps');
  ok((await dana('POST', '/services/load', { trade: 'nope' })).status === 400, 'a trade that isn’t one is refused');
  ok((await luis('POST', '/services/load', { trade: 'lawn' })).status === 403, 'members don’t load services (owners and admins make services)');
  ok(!(await olive('GET', '/services')).body.services?.length && !(await olive('GET', '/checklists')).body.checklists?.length, 'another team sees none of it');

  // a member making a trade board doesn't load services
  await dana('PATCH', '/workspace', { tools: { ...(await dana('GET', '/state')).body.workspace.tools, projects: true } });
  const before = (await dana('GET', '/services')).body.services.length;
  r = await luis('POST', '/projects', { template: 'trades', trades: ['lawn'] });
  if (r.status === 200) ok((await dana('GET', '/services')).body.services.length === before, 'a member’s trade board loads no services');

  // custom from scratch still works beside them
  r = await dana('POST', '/services', { name: 'Duct cleaning', minutes: 120, checklist: ['Seal the vents', 'Clean the ducts'] });
  ok(r.status === 200, 'a custom service is made as before');
  r = await dana('POST', '/checklists', { name: 'Truck check', items: ['Tires', 'Oil'] });
  ok(r.status === 200, 'and a custom checklist');
} catch (e) {
  ok(false, 'threw: ' + e.stack);
} finally {
  srv.kill();
}
if (fails) console.log(srv.log.slice(-2000));
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
