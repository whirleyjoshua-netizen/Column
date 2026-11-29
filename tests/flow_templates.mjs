// Board templates in the flow editor (the flow editor rework, step 4; docs/jobflows/FLOW-TEMPLATES.md): Job Flows lists
// the job board templates, previews one (its phases, fields and a start's steps) before anything is made, and a flow
// copies onto another board's job list.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/flow_templates';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5518, B = `http://127.0.0.1:${PORT}`;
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
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Tpl ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = call(r.body.token);
  const st = (await rico('GET', '/state')).body;
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const sam = call((await call()('POST', '/auth', { mode: 'join', workspace: 'Tpl ' + t, code: st.workspace.inviteCode, name: 'Sam', email: `sam${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' })).body.token);

  // ---- the templates ----
  r = await rico('GET', '/job-flows/templates');
  const all = (r.body?.families || []).flatMap((f) => f.trades);
  ok(r.status === 200 && all.some((x) => x.key === 'hvac') && all.some((x) => x.key === 'roofing'), `Job Flows lists the job board templates by family (${r.status} ${all.length})`);
  ok((await sam('GET', '/job-flows/templates')).status === 403, 'a member doesn’t');
  r = await rico('GET', '/job-flows/templates/hvac?start=install');
  const pv = r.body;
  ok(r.status === 200 && pv.stages?.[0]?.label === 'New' && pv.stages.every((s) => s.label && s.color), `HVAC’s preview has its phases in order (${pv?.stages?.map((s) => s.label).join('|')})`);
  ok(pv.fields?.some((f) => f.key === 'address') && !pv.fields.some((f) => f.key === 'status'), 'and its fields, without the stage field itself');
  ok(pv.start === 'install' && pv.steps?.some((s) => s.stage === 'Scheduled') && pv.steps.every((s) => !s.stage || pv.stages.some((c) => c.label === s.stage)), `and the start’s steps, on its phases (${pv.steps?.map((s) => `${s.name}>${s.stage || ''}`).join('|')})`);
  ok(pv.starts?.length >= 3 && pv.suggested, 'and the starts to pick from, with the suggested one');
  ok((await rico('GET', '/job-flows/templates/nope')).status === 404, 'an unknown template is 404');
  ok((await rico('GET', '/job-flows/templates/hvac?start=nope')).body?.start === pv.suggested, 'an unknown start falls back to the suggested one');
  ok(Object.keys(await rico('GET', '/projects').then((x) => x.body || [])).length === 0 || !(await rico('GET', '/state')).body.projects?.length, 'previewing makes nothing');

  // ---- made from it: the board and the flow ----
  const hvac = (await rico('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  const roof = (await rico('POST', '/projects', { template: 'trades', trades: ['roofing'] })).body;
  const ht = hvac.types[0], rt = roof.types[0];
  const flow = (await rico('POST', '/job-flows', { name: 'Install', list: { projectId: hvac.id, typeId: ht.id }, steps: pv.steps, phases: { New: [{ key: 'address', req: true }], Scheduled: [{ key: 'access' }] } })).body;
  ok(flow?.draft?.steps?.length === pv.steps.length && flow.draft.phases?.New?.length === 1 && flow.draft.phases?.Scheduled?.length === 1, 'the preview’s steps make the flow’s draft');

  // ---- a copy onto another board ----
  r = await rico('POST', `/job-flows/${flow.id}/copy`, { list: { projectId: roof.id, typeId: rt.id } });
  const cp = r.body;
  ok(r.status === 200 && cp.draft?.list?.projectId === roof.id && cp.draft.list.typeId === rt.id, `the copy goes on Roofing’s jobs (${r.status} ${r.body?.error || ''})`);
  const roofStages = rt.fields.find((f) => f.key === 'status').choices.map((c) => c.label);
  ok(cp.draft.steps.length === flow.draft.steps.length && cp.draft.steps.every((s) => !s.stage || roofStages.includes(s.stage)), `its steps keep only Roofing’s phases (${cp.draft.steps.map((s) => s.stage || '').join('|')})`);
  ok(JSON.stringify(cp.draft.phases) === JSON.stringify({ Scheduled: [{ key: 'access', req: false }] }), `and the phase fields of phases Roofing has (Scheduled, not New) (${JSON.stringify(cp.draft.phases)})`);
  r = await rico('POST', `/job-flows/${flow.id}/copy`, {});
  ok(r.status === 200 && r.body?.draft?.list?.projectId === hvac.id, 'with no list, the copy stays on the same board');
  r = await rico('POST', `/job-flows/${flow.id}/copy`, { list: { projectId: roof.id, typeId: 'nope' } });
  ok(r.status === 400 || r.status === 404, `a list that isn’t a job list is refused (${r.status})`);
  r = await sam('POST', `/job-flows/${flow.id}/copy`, { list: { projectId: roof.id, typeId: rt.id } });
  ok(r.status === 403 || r.status === 404, `a member doesn’t copy flows (${r.status})`);
} catch (e) {
  console.log('FAIL ' + (e.stack || e));
  fails++;
} finally {
  srv.kill();
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
