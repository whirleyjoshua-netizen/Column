// Fields per phase (docs/jobflows/PHASE-FIELDS.md): what a worker fills in at each phase of a board. Board fields count
// on every flow (and on jobs on no flow); a flow adds its own. A required one is filled before the job moves on from
// that phase, whether a person, the API or the flow's run moves it. Moving back is always fine, and an owner or admin
// can move on anyway with a reason.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/phase_fields';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5509, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const until = async (f, ms = 6000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await sleep(100); } return false; };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1', NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
for (let i = 0; i < 100; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(150); }
if (!(await fetch(B + '/api/health').then((x) => x.ok, () => false))) { console.log('FAIL the server didn’t start\n' + srv.log.slice(-2000)); process.exit(1); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Phases ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = call(r.body.token);
  let st = (await rico('GET', '/state')).body;
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const sam = call((await call()('POST', '/auth', { mode: 'join', workspace: 'Phases ' + t, code: st.workspace.inviteCode, name: 'Sam', email: `sam${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' })).body.token);
  const p = (await rico('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  let tp = p.types[0];
  const statusF = tp.fields.find((f) => f.key === 'status');
  const choice = (l) => statusF.choices.find((c) => c.label === l).id;
  const label = (rec) => statusF.choices.find((c) => c.id === rec?.values[statusF.id])?.label;
  const recs = async () => (await rico('GET', `/projects/${p.id}/records`)).body;
  const stageOf = async (id) => label((await recs()).find((x) => x.id === id));
  const schema = (who, body) => who('POST', `/projects/${p.id}/schema`, { typeId: tp.id, ...body });
  const addField = async (name, type, extra = {}) => (await schema(rico, { op: 'addField', name, type, ...extra })).body?.made;
  const year = await addField('Year built', 'number');
  const ins = await addField('Insurance', 'text');

  // ---- board fields for a phase ----
  r = await schema(rico, { op: 'setPhaseFields', stage: choice('New'), fields: [{ id: year.id, req: true }, { id: ins.id }] });
  tp = r.body?.project?.types?.find((x) => x.id === tp.id) || tp;
  ok(r.status === 200 && JSON.stringify(tp?.phaseFields?.[choice('New')]) === JSON.stringify([{ id: year.id, req: true }, { id: ins.id, req: false }]), `New asks for Year built (required) and Insurance (${r.status} ${r.body?.error || ''})`);
  r = await schema(rico, { op: 'setPhaseFields', stage: choice('New'), fields: [{ id: 'nope' }] });
  ok(r.status === 400, `a field this list doesn’t have is refused (${r.status})`);
  r = await schema(rico, { op: 'setPhaseFields', stage: 'nope', fields: [{ id: year.id }] });
  ok(r.status === 400, `a stage this list doesn’t have is refused (${r.status})`);
  r = await schema(sam, { op: 'setPhaseFields', stage: choice('Scheduled'), fields: [{ id: ins.id }] });
  ok(r.status === 403, `a member doesn’t set what a phase asks for (${r.status})`);

  // ---- a job on no flow: required before it moves on ----
  const mk = async (name, values = {}) => (await rico('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { [tp.primary]: name, [statusF.id]: choice('New'), ...values } })).body;
  const samId = (await sam('GET', '/state')).body.me.memberId;
  const crewF = tp.fields.find((f) => f.key === 'crew');
  const j1 = await mk('Bill · AC', { [crewF.id]: crewF.many ? [samId] : samId });
  r = await sam('PATCH', '/records/' + j1.id, { values: { [statusF.id]: choice('Scheduled') } });
  ok(r.status === 409 && /Year built/.test(r.body?.error) && r.body?.missing?.some((x) => x.id === year.id && x.stage === 'New'), `moving on from New with Year built empty is held, naming it (${r.status} ${r.body?.error || ''})`);
  ok(!/Insurance/.test(r.body?.error || ''), 'a field that isn’t required doesn’t hold it');
  r = await rico('PATCH', '/records/' + j1.id, { values: { [statusF.id]: choice('Done') } });
  ok(r.status === 409, `jumping past several phases is held too (${r.status})`);
  r = await sam('PATCH', '/records/' + j1.id, { values: { [statusF.id]: choice('Scheduled') }, override: 'customer is in a rush' });
  ok(r.status === 403, `a member can’t move on anyway (${r.status})`);
  r = await rico('PATCH', '/records/' + j1.id, { values: { [statusF.id]: choice('Scheduled') }, override: 'customer is in a rush' });
  ok(r.status === 200 && (await stageOf(j1.id)) === 'Scheduled', `an owner moves it on anyway with a reason (${r.status} ${r.body?.error || ''})`);
  r = await rico('PATCH', '/records/' + j1.id, { values: { [statusF.id]: choice('New') } });
  ok(r.status === 200, `moving back is always fine (${r.status})`);
  r = await sam('PATCH', '/records/' + j1.id, { values: { [year.id]: 1987, [statusF.id]: choice('Scheduled') } });
  ok(r.status === 200 && (await stageOf(j1.id)) === 'Scheduled', `filled in on the way, it moves on (${r.status} ${r.body?.error || ''})`);

  // ---- a flow's own fields, and a field for that flow only ----
  const steps = [
    { kind: 'custom', name: 'Measure', stage: 'Scheduled', settings: { text: 'Go measure.' } },
    { kind: 'custom', name: 'Quote it', stage: 'In progress', settings: { text: 'Price it.' } },
  ];
  const flow = (await rico('POST', '/job-flows', { name: 'Install', list: { projectId: p.id, typeId: tp.id }, steps })).body;
  const units = await addField('Units', 'number', { onlyFlow: flow.id });
  ok(JSON.stringify(units?.flows) === JSON.stringify([flow.id]), 'a field made for one flow says so');
  r = await schema(rico, { op: 'addField', name: 'Bad', type: 'text', onlyFlow: 'nope' });
  ok(r.status === 400, `a field for a flow that isn’t there is refused (${r.status})`);
  r = await rico('PATCH', `/job-flows/${flow.id}`, { phases: { Scheduled: [{ key: units.key, req: true }, { key: 'nope' }], 'in progress': [{ key: ins.key }] } });
  ok(r.status === 200 && JSON.stringify(r.body?.draft?.phases) === JSON.stringify({ Scheduled: [{ key: units.key, req: true }], 'In progress': [{ key: ins.key, req: false }] }), `the flow asks for Units in Scheduled; unknown fields drop, stages take the list’s spelling (${JSON.stringify(r.body?.draft?.phases)})`);
  r = await rico('PATCH', `/job-flows/${flow.id}`, { phases: { Nowhere: [{ key: units.key }] } });
  ok(r.status === 400, `a stage the list doesn’t have is refused (${r.status})`);
  for (const pr of ((await rico('GET', '/projects')).body || [])) if (pr.kind === 'job' && pr.flowId == null) await rico('PATCH', `/projects/${pr.id}`, { flowId: null }); // set to No flow first: its jobs from before stay off the flow (this test moves them by hand)
  r = await rico('POST', `/job-flows/${flow.id}/publish`);
  for (const pr of ((await rico('GET', '/projects')).body || [])) if (pr.flowId) await rico('PATCH', `/projects/${pr.id}`, { flowId: null }); // boards on no flow: this test puts jobs on flows by hand (flow_auto covers a board's own flow)
  ok(r.status === 200 && r.body?.version?.body?.phases?.Scheduled?.[0]?.key === units.key, `published, the version keeps them (${r.status} ${r.body?.error || ''})`);
  const sid = (n) => r.body.version.body.steps.find((s) => s.name === n).id;
  const sMeasure = sid('Measure'), sQuote = sid('Quote it');

  // ---- the run waits for them ----
  const job = (await rico('POST', '/jobs', { flowId: flow.id, values: { [tp.primary]: 'Ann · install', [statusF.id]: choice('New') } })).body?.job;
  ok(!!job?.id, '(setup) a job on the flow');
  r = await rico('POST', `/jobs/${job.id}/steps/${sMeasure}/done`);
  await sleep(400);
  let run = (await rico('GET', `/jobs/${job.id}/run`)).body?.run;
  ok((await stageOf(job.id)) === 'New' && run?.current?.name === 'Measure' && /Year built/.test(run?.current?.missing || ''), `the first step waits for New’s Year built (${await stageOf(job.id)}, ${run?.current?.missing})`);
  ok(run?.phases?.Scheduled?.[0]?.key === units.key && run?.flowId === flow.id, 'the run tells the app what the flow asks for in each phase');
  await rico('PATCH', '/records/' + job.id, { values: { [year.id]: 2001 } });
  ok(await until(async () => (await stageOf(job.id)) === 'Scheduled'), 'filled in, Measure is done and the job is Scheduled');
  await rico('POST', `/jobs/${job.id}/steps/${sQuote}/done`);
  await sleep(400);
  run = (await rico('GET', `/jobs/${job.id}/run`)).body?.run;
  ok((await stageOf(job.id)) === 'Scheduled' && run?.current?.name === 'Quote it' && /Units/.test(run?.current?.missing || ''), `Quote it waits for the flow’s Units (${run?.current?.missing})`);
  r = await sam('GET', `/jobs/${job.id}/run`);
  r = await rico('PATCH', '/records/' + job.id, { values: { [statusF.id]: choice('In progress') } });
  ok(r.status === 409 && /Units/.test(r.body?.error || ''), `moving it by hand is held by the flow’s field too (${r.status} ${r.body?.error || ''})`);
  await rico('PATCH', '/records/' + job.id, { values: { [units.id]: 4 } });
  ok(await until(async () => (await stageOf(job.id)) === 'In progress'), 'with Units in, the job moves on');
  ok(j1 && (await rico('PATCH', '/records/' + j1.id, { values: { [statusF.id]: choice('In progress') } })).status === 200, 'a job on no flow isn’t held by the flow’s fields');

  // ---- clean-up when a field or a stage goes ----
  r = await schema(rico, { op: 'removeField', fieldId: ins.id });
  tp = r.body?.project?.types?.find((x) => x.id === tp.id) || tp;
  ok(JSON.stringify(tp?.phaseFields?.[choice('New')]) === JSON.stringify([{ id: year.id, req: true }]), 'a removed field leaves its phases');
  r = await schema(rico, { op: 'updateField', fieldId: statusF.id, choices: statusF.choices.filter((c) => c.label !== 'New') });
  tp = r.body?.project?.types?.find((x) => x.id === tp.id) || tp;
  ok(r.status === 200 && !tp?.phaseFields?.[choice('New')], 'a removed stage takes its phase fields with it');
  r = await schema(rico, { op: 'setPhaseFields', stage: choice('Done'), fields: [] });
  tp = r.body?.project?.types?.find((x) => x.id === tp.id) || tp;
  ok(r.status === 200 && !(choice('Done') in (tp?.phaseFields || {})), 'an empty list clears a phase');

  // ---- a copy of the flow keeps its own fields ----
  r = await rico('POST', `/job-flows/${flow.id}/copy`);
  const cp = r.body;
  tp = (await schema(rico, { op: 'updateType' })).body?.project?.types?.find((x) => x.id === tp.id) || tp;
  const u2 = tp.fields.find((f) => f.id === units.id);
  ok(cp?.draft?.phases?.Scheduled?.[0]?.key === units.key && u2?.flows?.includes(cp.id) && u2.flows.includes(flow.id), `a copy asks for the same fields, and the flow-only field counts for it too (${JSON.stringify(u2?.flows)})`);
} catch (e) { ok(false, 'threw: ' + e.stack); console.log(srv.log.slice(-2000)); }
srv.kill();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
