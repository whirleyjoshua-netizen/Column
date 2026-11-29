// The flow builder, simpler (the owner, 2026-11-29): every board template as a flow's board (creative, operations,
// software, blank, not only the trades), one step per phase for boards that aren't trades, a phase renamed on the board
// followed by its flows and running jobs, and billing from the steps plus the team's one Money setting.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/flow_builder2';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5523, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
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
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'FB2 ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = call(r.body.token);
  const st = (await rico('GET', '/state')).body;
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const sam = call((await call()('POST', '/auth', { mode: 'join', workspace: 'FB2 ' + t, code: st.workspace.inviteCode, name: 'Sam', email: `sam${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' })).body.token);

  // ---- every template ----
  r = await rico('GET', '/job-flows/templates');
  const fams = r.body?.families || [];
  const all = fams.flatMap((f) => f.trades);
  ok(['creative', 'ops', 'tech', 'start'].every((k) => fams.some((f) => f.key === k)) && fams.some((f) => f.trades.some((x) => x.key === 'hvac')), `the templates are the trades and the rest: ${fams.map((f) => f.name).join(', ')}`);
  ok(all.find((x) => x.key === 'creative.projects')?.stages?.[0] === 'Brief' && all.every((x) => x.stages?.length), 'each with its phases to show');
  r = await rico('GET', '/job-flows/templates/creative.projects');
  const pv = r.body;
  ok(r.status === 200 && pv.start === 'phases' && pv.stages.map((s) => s.label).join('|') === 'Brief|In progress|Client review|Approved|Delivered|On hold', `Agency client work previews its phases (${pv?.stages?.map((s) => s.label).join('|')})`);
  ok(pv.steps.length === 4 && !pv.steps.some((x) => x.stage === 'On hold') && pv.steps[0].name === 'Brief' && pv.steps[0].stage === 'In progress' && pv.steps.every((s) => s.kind === 'custom'), `one step per phase, each moving the job on (${pv.steps.map((s) => `${s.name}>${s.stage}`).join('|')})`);
  ok(JSON.stringify(pv.make) === JSON.stringify({ template: 'creative', flowList: 'projects' }), 'and says how to make its board');
  ok(!pv.fields.some((f) => f.type === 'link'), 'its fields leave out links to lists it won’t have');

  // ---- its board: that one list, a job list ----
  const p = (await rico('POST', '/projects', { ...pv.make, name: 'Client work' })).body;
  ok(p.types.length === 1 && p.types[0].key === 'jobs' && p.types[0].fields.some((f) => f.type === 'contact') && p.kind === 'job', `the board is one job list with a customer (${p.types.map((x) => x.key)} ${p.kind})`);
  const tp = p.types[0];
  const list = { projectId: p.id, typeId: tp.id };
  r = await rico('POST', '/job-flows', { name: 'Client job', list, steps: pv.steps, billing: 'steps' });
  const flow = r.body;
  ok(r.status === 200 && flow.draft.steps.length === 4, `the flow goes on it (${r.status} ${r.body?.error || ''})`);
  r = await rico('POST', `/job-flows/${flow.id}/publish`, {});
  ok(r.status === 200, `and publishes, billed by hand (${r.status} ${r.body?.error || ''})`);
  r = await rico('POST', '/jobs', { flowId: flow.id, values: { [tp.primary]: 'Logo refresh' } });
  const job = r.body?.job;
  ok(!!job, `a job starts on it (${r.status} ${r.body?.error || ''})`);

  // ---- a phase renamed ----
  const sf = tp.fields.find((f) => f.key === 'status' || f.key === 'stage');
  const choices = sf.choices.map((c) => ({ id: c.id, label: c.label === 'Client review' ? 'With the client' : c.label, color: c.color }));
  r = await rico('POST', `/projects/${p.id}/schema`, { op: 'updateField', typeId: tp.id, fieldId: sf.id, choices });
  ok(r.status === 200, `renaming Client review to With the client (${r.status} ${r.body?.error || ''})`);
  const f2 = (await rico('GET', `/job-flows/${flow.id}`)).body;
  ok(f2.draft.steps.some((s) => s.stage === 'With the client') && !f2.draft.steps.some((s) => s.stage === 'Client review'), 'the flow’s draft follows');
  ok(f2.version.body.steps.some((s) => s.stage === 'With the client') && !f2.version.body.steps.some((s) => s.stage === 'Client review'), 'and its published version');
  const run = (await rico('GET', `/jobs/${job.id}/run`)).body?.run;
  const runTxt = JSON.stringify(run);
  ok(runTxt.includes('With the client') && !runTxt.includes('Client review'), 'and the job running on it: ' + (runTxt.match(/.{60}Client review.{40}/)?.[0] || ''));

  // ---- billing: from the steps and the team's setting ----
  ok((await sam('PATCH', '/workspace', { jobBilling: { auto: true } })).status === 403, 'a member doesn’t change how jobs are billed');
  ok((await rico('PATCH', '/workspace', { jobBilling: { dueDays: 500 } })).status === 400, 'due days are 0 to 120');
  r = await rico('PATCH', '/workspace', { jobBilling: { auto: true, dueDays: 7 } });
  ok(r.status === 200 && r.body.jobBilling?.auto === true && r.body.jobBilling.dueDays === 7, 'an owner sets: invoices go by themselves, due in 7 days');
  ok((await sam('GET', '/state')).body.workspace.jobBilling === undefined, 'members aren’t sent it');
  const hv = (await rico('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  const hl = { projectId: hv.id, typeId: hv.types[0].id };
  const st2 = (await rico('GET', `/job-flows/starts?projectId=${hv.id}&typeId=${hv.types[0].id}`)).body.starts.find((x) => x.key === 'service').steps;
  r = await rico('POST', '/job-flows', { name: 'Service', list: hl, steps: st2, billing: 'steps' });
  const sv = r.body;
  r = await rico('POST', `/job-flows/${sv.id}/publish`, {});
  ok(r.status === 200 && (await rico('GET', `/job-flows/${sv.id}`)).body.version.body.steps.find((s) => s.kind === 'invoice')?.how === 'auto', `with no quote step and the team on automatic, its invoice goes by itself (${r.status} ${r.body?.error || ''})`);
  const qsteps = [...st2.slice(0, 3), { kind: 'quote', name: 'Send the quote', who: { type: 'admins' }, canSkip: false, settings: {} }, ...st2.slice(3)];
  r = await rico('POST', '/job-flows', { name: 'Quoted', list: hl, steps: qsteps, billing: 'steps' });
  r = await rico('POST', `/job-flows/${r.body.id}/publish`, {});
  ok(r.status === 200, `a Send the quote step makes it quote first, no billing to pick (${r.status} ${r.body?.error || ''})`);
} catch (e) {
  console.log('FAIL ' + (e.stack || e));
  fails++;
} finally {
  srv.kill();
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
