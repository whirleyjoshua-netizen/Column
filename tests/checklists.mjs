// The Checklist tool (JOBCARD-ROUND.md Phase A; the owner, 2026-11-29: "Campaigns need to be split. One half is called
// Checklist: a list of tasks. The checklist should be a tool: basic building, can be saved, and when building out a
// service you should be able to add a checklist as the task of work for that service"). A saved checklist
// (server/checklists.js) is a name and items in order; anyone on the team makes one, its maker or an admin changes or
// removes it. Start makes a running checklist: a c.type 'checklist' campaign with one Tasks step and a task per item,
// as checklist campaigns are made today, in one request. Apply puts its items on a job's Checklist field (each once), by
// the job's own rule (whoever runs it, owners and admins). A service carries one (service.checklistId): a job from the
// service gets its items after the service's own steps.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/checklists';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5526, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', SKIP_SETUP: '1' } });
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
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'CL ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = call(r.body.token);
  let st = (await dana('GET', '/state')).body;
  const join = async (name, n) => call((await call()('POST', '/auth', { mode: 'join', workspace: 'CL ' + t, code: st.workspace.inviteCode, name, email: `${name.split(' ')[0].toLowerCase()}${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd' + n })).body.token);
  const luis = await join('Luis Ortega', 2), jamie = await join('Jamie Park', 3);
  r = await call()('POST', '/auth', { mode: 'create', workspace: 'Other ' + t, name: 'Olive Other', email: `olive${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd4' });
  const olive = call(r.body.token);
  st = (await dana('GET', '/state')).body;
  const idOf = (n) => st.workspace.members.find((m) => m.name === n).id;
  await dana('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });

  // Saved checklists.
  ok((await luis('POST', '/checklists', { name: ' ', items: ['Tires'] })).status === 400, 'a checklist needs a name');
  ok((await luis('POST', '/checklists', { name: 'Empty', items: [] })).status === 400, 'and at least one item');
  ok((await luis('POST', '/checklists', { name: 'Huge', items: Array.from({ length: 101 }, (_, i) => 'Step ' + i) })).status === 400, 'up to 100 items');
  r = await luis('POST', '/checklists', { name: 'Truck check', items: ['Tires', '  ', 'Oil', 'Lights'] });
  const cl = r.body?.checklist;
  ok(r.status === 200 && cl?.items.map((x) => x.text).join() === 'Tires,Oil,Lights' && cl.items.every((x) => x.id), 'a member saves “Truck check”: Tires, Oil, Lights (blank lines dropped)');
  ok(((await jamie('GET', '/checklists')).body?.checklists || []).some((x) => x.id === cl.id), 'the team sees it');
  ok(!((await olive('GET', '/checklists')).body?.checklists || []).some((x) => x.id === cl.id), 'another team doesn’t');
  ok((await olive('PATCH', `/checklists/${cl.id}`, { name: 'x' })).status === 404, 'or change it');
  ok((await jamie('PATCH', `/checklists/${cl.id}`, { name: 'Jamie’s' })).status === 403, 'another member can’t change it (its maker or an admin)');
  const [tires, oil, lights] = cl.items;
  r = await dana('PATCH', `/checklists/${cl.id}`, { name: 'Morning truck check', items: [{ id: lights.id, text: 'Lights' }, { id: oil.id, text: 'Oil level' }, { text: 'Fuel' }] });
  const cl2 = r.body?.checklist;
  ok(r.status === 200 && cl2.name === 'Morning truck check' && cl2.items.map((x) => x.text).join() === 'Lights,Oil level,Fuel', 'an admin rewords, reorders, adds and removes (Tires gone)');
  ok(cl2?.items[0].id === lights.id && cl2.items[1].id === oil.id && cl2.items[2].id && cl2.items[2].id !== tires.id, 'kept items keep their ids');
  ok((await luis('PATCH', `/checklists/${cl.id}`, { items: [{ id: lights.id, text: 'Headlights' }, { id: oil.id, text: 'Oil level' }, { id: cl2.items[2].id, text: 'Fuel' }] })).status === 200, 'its maker changes it too');

  // Start: a running checklist.
  r = await jamie('POST', `/checklists/${cl.id}/start`, { assigneeId: idOf('Luis Ortega') });
  const run = r.body;
  ok(r.status === 200 && run.campaign?.type === 'checklist' && run.campaign.name === 'Morning truck check', 'Start makes a running checklist (a checklist campaign) named after it: ' + (r.body?.error || ''));
  ok(run.tasks?.map((x) => x.text).join() === 'Headlights,Oil level,Fuel' && run.tasks.every((x) => x.goalId === run.goal?.id && x.assigneeId === idOf('Luis Ortega')), 'a task for each item, in order, for Luis');
  st = (await luis('GET', '/state')).body;
  ok(st.tasks.filter((x) => x.goalId === run.goal?.id).length === 3 && st.campaigns.some((c) => c.id === run.campaign?.id), 'Luis has the checklist and its tasks');
  ok((await jamie('POST', `/checklists/${cl.id}/start`, { assigneeId: 'nobody' })).status === 400, 'it can only be for someone on the team');
  ok((await olive('POST', `/checklists/${cl.id}/start`, {})).status === 404, 'another team can’t start it');

  // Apply to a job's Checklist field.
  const p = (await dana('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  const tp = p.types.find((x) => x.key === 'trade_hvac');
  const checkF = tp.fields.find((f) => f.type === 'checklist')?.id;
  const job = (await dana('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { job: 'Chen tune-up' } })).body;
  const before = (job.values[checkF]?.items || []).map((x) => x.text);
  r = await dana('POST', `/checklists/${cl.id}/apply`, { recordId: job.id });
  const after = (r.body?.record?.values?.[checkF]?.items || []).map((x) => x.text);
  ok(r.status === 200 && after.join('|') === [...before, 'Headlights', 'Oil level', 'Fuel'].join('|'), 'Apply adds its items to the job’s Checklist, after what’s there: ' + (r.body?.error || after.join('|')));
  r = await dana('POST', `/checklists/${cl.id}/apply`, { recordId: job.id });
  ok((r.body?.record?.values?.[checkF]?.items || []).length === after.length, 'applying again adds nothing twice');
  ok((await jamie('POST', `/checklists/${cl.id}/apply`, { recordId: job.id })).status === 403, 'a member not running the job can’t change its steps');
  ok((await olive('POST', `/checklists/${cl.id}/apply`, { recordId: job.id })).status === 404, 'another team can’t');

  // A service's checklist.
  const item = (await dana('POST', '/job-items', { name: 'Tune-up', price: 12900 })).body?.item;
  const oCl = (await olive('POST', '/checklists', { name: 'Theirs', items: ['x'] })).body?.checklist;
  ok((await dana('POST', '/services', { name: 'Bad', lines: [{ itemId: item.id, qty: 1 }], checklistId: oCl?.id })).status === 400, 'a service can’t use another team’s checklist');
  r = await dana('POST', '/services', { name: 'AC tune-up', lines: [{ itemId: item.id, qty: 1 }], checklist: ['Check refrigerant', 'Fuel'], checklistId: cl.id });
  const svc = r.body?.service;
  ok(r.status === 200 && svc.checklistId === cl.id && svc.checklistName === 'Morning truck check' && svc.checklistItems?.join() === 'Headlights,Oil level,Fuel', 'a service carries a saved checklist (its name and items read from it)');
  r = await dana('POST', '/jobs', { list: { projectId: p.id, typeId: tp.id }, serviceIds: [svc.id], values: { job: 'From service' } });
  ok((r.body?.job?.values?.[checkF]?.items || []).map((x) => x.text).join('|') === 'Check refrigerant|Fuel|Headlights|Oil level', 'a job from it gets the service’s steps, then the checklist’s, each once');
  await luis('PATCH', `/checklists/${cl.id}`, { items: [{ text: 'Brakes' }] });
  ok(((await dana('GET', '/services')).body.services.find((x) => x.id === svc.id)?.checklistItems || []).join() === 'Brakes', 'changing the checklist changes what the service brings');

  // Removing.
  ok((await jamie('DELETE', `/checklists/${cl.id}`)).status === 403, 'another member can’t remove it');
  ok((await luis('DELETE', `/checklists/${cl.id}`)).status === 200, 'its maker removes it');
  ok(!((await dana('GET', '/checklists')).body.checklists || []).some((x) => x.id === cl.id), 'it’s gone from the list');
  ok(((await luis('GET', '/state')).body.tasks || []).filter((x) => x.goalId === run.goal?.id).length === 3, 'the checklist already running keeps its tasks');
  r = await dana('POST', '/jobs', { list: { projectId: p.id, typeId: tp.id }, serviceIds: [svc.id], values: { job: 'After' } });
  ok(r.status === 400 && /checklist/i.test(r.body?.error || ''), 'a service whose checklist was removed says so when a job starts from it: ' + (r.body?.error || r.status));
  ok(!/TypeError|ReferenceError/.test(srv.log), 'no server errors' + (/Error/.test(srv.log) ? ': ' + srv.log.slice(-300) : ''));
} catch (e) { ok(false, 'threw: ' + e.stack); }
srv.kill();
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
