// A step's tools survive every path that rewrites a job's checklist (column-64's review, 2026-12-02): ticking the step's
// task (PATCH /tasks/:id → jcToField) used to rebuild the field without svc/hand/tools/docs, so a Hard stop was gone
// after the first tick; and an agent's update_record sent the list without ids, so the server couldn't carry the
// stored step's tools over and the hard stop rule never saw 'stop'.
import fs from 'node:fs';
import http from 'node:http';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/step_tools_keep';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5621, B = `http://127.0.0.1:${PORT}`;
// A stand-in AI: an agent's ask "RUN:[[tool, input], …]:END" becomes those tool calls.
const AI_PORT = 5622, F = `http://127.0.0.1:${AI_PORT}`;
const fake = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const out = (x) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(x)); };
    if (req.url.startsWith('/v1/models')) return out({ data: [{ id: 'claude-test', display_name: 'Test', type: 'model', created_at: '2026-01-01T00:00:00Z' }], has_more: false });
    const j = JSON.parse(b || '{}');
    const reply = (content, stop = 'end_turn') => out({ id: 'm', type: 'message', role: 'assistant', model: 'claude-test', content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });
    const last = [...(j.messages || [])].reverse().find((m) => m.role === 'user' && typeof m.content === 'string');
    const after = (j.messages || []).slice((j.messages || []).lastIndexOf(last) + 1);
    const script = last?.content.match(/RUN:(.*):END/)?.[1];
    if (after.length || !script) return reply([{ type: 'text', text: 'Done.' }]);
    reply(JSON.parse(script).map(([name, input], i) => ({ type: 'tool_use', id: 't' + i, name, input })), 'tool_use');
  });
});
await new Promise((r) => fake.listen(AI_PORT, '127.0.0.1', r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1', NODE_ENV: 'test', ANTHROPIC_BASE_URL: F } });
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
  const r0 = await call()('POST', '/auth', { mode: 'create', workspace: 'STK ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = call(r0.body.token);
  const st = (await dana('GET', '/state')).body;
  await dana('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const p = (await dana('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  const tp = p.types.find((x) => x.key === 'trade_hvac');
  const checkFld = tp.fields.find((f) => f.type === 'checklist');
  const checkF = checkFld?.id;
  ok(!!checkF, '(setup) the HVAC job list has a checklist');
  const cl = (await dana('POST', '/checklists', { name: 'Panel swap', items: [{ text: 'Kill power', tools: ['stop'] }, { text: 'Photo the panel', tools: ['camera'] }, 'Label circuits'] })).body?.checklist;
  const svc = (await dana('POST', '/services', { name: 'Panel upgrade', lines: [], checklistId: cl?.id })).body?.service;
  const newJob = async (name) => {
    const job = (await dana('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { [tp.primary]: name } })).body;
    await dana('POST', `/records/${job.id}/services/${svc.id}`);
    return job;
  };
  const items = async (id) => ((await dana('GET', `/projects/${p.id}/records`)).body.find((x) => x.id === id)?.values[checkF]?.items || []);
  const step = (its, txt) => its.find((i) => i.text === txt);

  // 1. Ticking a step's task (the job's Checklist, PATCH /tasks/:id): the field keeps every step's tools.
  const job = await newJob('Ruiz house');
  let its = await items(job.id);
  ok(step(its, 'Kill power')?.tools?.join() === 'stop' && step(its, 'Label circuits')?.svc?.length > 0, '(setup) the service brought its steps, with their tools: ' + JSON.stringify(its.map((i) => [i.text, i.tools, i.svc])));
  const ts = (await dana('GET', `/records/${job.id}/steps`)).body?.tasks || [];
  const label = ts.find((x) => x.text === 'Label circuits');
  let r = await dana('PATCH', '/tasks/' + label?.id, { text: 'Label circuits (all)' });
  ok(r.status === 200, 'renaming a step’s task works: ' + r.status + ' ' + JSON.stringify(r.body?.error || ''));
  its = await items(job.id);
  ok(step(its, 'Kill power')?.tools?.join() === 'stop' && step(its, 'Photo the panel')?.tools?.join() === 'camera', 'after a task edit, the job’s steps keep their tools (the hard stop too): ' + JSON.stringify(its.map((i) => [i.text, i.tools])));
  ok(['Kill power', 'Photo the panel', 'Label circuits (all)'].every((x) => step(its, x)?.svc?.length), 'and the service that brought them');
  const photo = ts.find((x) => x.text === 'Photo the panel');
  r = await dana('PATCH', '/tasks/' + photo?.id, { done: true });
  its = await items(job.id);
  ok(r.status === 409 && !step(its, 'Photo the panel')?.done, 'so the hard stop still holds after it: ' + r.status + ' ' + JSON.stringify(r.body?.error || ''));

  // 2. An agent writing the whole list (update_record, plain texts, no ids): the stored steps keep their tools, and the
  // hard stop holds.
  await dana('PUT', '/ai/keys/anthropic', { key: 'sk-ant-test-key-1234567890' });
  const agentRun = async (tools) => {
    const run = (await dana('POST', '/agents/runs', { agent: 'ops', ask: `RUN:${JSON.stringify(tools)}:END` })).body;
    let x;
    for (let i = 0; i < 100; i++) { x = (await dana('GET', '/agents/runs/' + run?.id)).body; if (x && !['requested', 'planning', 'running'].includes(x.status)) break; await sleep(80); }
    return x;
  };
  const job2 = await newJob('Ng house');
  const before = await items(job2.id);
  await agentRun([['update_record', { id: job2.id, values: { [checkFld.name]: [{ text: 'Kill power', done: false }, { text: 'Photo the panel', done: true }, { text: 'Label circuits', done: false }] } }]]);
  its = await items(job2.id);
  ok(!step(its, 'Photo the panel')?.done, 'an agent can’t tick past an unticked hard stop: ' + JSON.stringify(its.map((i) => [i.text, i.done, i.tools])));
  ok(step(its, 'Kill power')?.tools?.join() === 'stop' && step(its, 'Kill power')?.id === step(before, 'Kill power')?.id, 'the hard stop step is still the same step, with its tool');
  await agentRun([['update_record', { id: job2.id, values: { [checkFld.name]: [{ text: 'Kill power', done: true }, { text: 'Photo the panel', done: true }, { text: 'Label circuits', done: false }] } }]]);
  its = await items(job2.id);
  ok(step(its, 'Kill power')?.done && step(its, 'Photo the panel')?.done && step(its, 'Photo the panel')?.tools?.join() === 'camera', 'ticking the hard stop and the next step together works, tools kept (positive control): ' + JSON.stringify(its.map((i) => [i.text, i.done, i.tools])));
} catch (e) {
  console.log('FAIL threw: ' + (e?.stack || e));
  fails++;
} finally {
  srv.kill();
  fake.close();
  if (fails) console.log(srv.log.slice(-3000));
  console.log(fails ? `${fails} failed` : 'all passed');
  process.exit(fails ? 1 : 0);
}
