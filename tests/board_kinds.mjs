// Boards, three kinds (the owner, 2026-11-29: "three different type of boards … job board, task board, project board,
// and each one only connects to the templates relative to the board … by default each workspace should come with an
// empty job board and task board tabs open"; boards "open like new tabs on a web browser and … always stay there
// unless closed or deleted"). A board has a kind (job, task or project; older boards are a job board when they hold a
// job list). POST /projects/defaults gives a team the empty Job board and Task board it's missing, once. Each person's
// open board tabs and the one in front are kept on their account; a board deleted leaves everyone's tabs.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/board_kinds';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5535, B = `http://127.0.0.1:${PORT}`;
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
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Kinds ' + t, name: 'Jo', email: `jo${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const jo = call(r.body.token);
  let st = (await jo('GET', '/state')).body;
  await jo('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const code = st.workspace.inviteCode;
  r = await call()('POST', '/auth', { mode: 'join', workspace: 'Kinds ' + t, code, name: 'Sam', email: `sam${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  const sam = call(r.body.token);
  // Defaults.
  r = await jo('POST', '/projects/defaults', {});
  const made = r.body?.projects || [];
  ok(r.status === 200 && made.length === 2, 'a team with no boards gets two: ' + JSON.stringify(made.map((p) => [p.name, p.kind])));
  const job = made.find((p) => p.kind === 'job'), task = made.find((p) => p.kind === 'task');
  ok(job?.name === 'Jobs' && job.types.length === 1 && job.types[0].key === 'jobs', 'an empty Job board (a job list, so flows can run on it)');
  ok(job && job.types[0].fields.find((f) => f.key === 'stage')?.choices.map((c) => c.label).join('|') === 'New|Scheduled|In progress|Done', 'with plain columns');
  ok(task?.name === 'Tasks' && task.types[0].key === 'tasks' && task.types[0].fields.find((f) => f.key === 'status')?.choices.map((c) => c.label).join('|') === 'To do|Doing|Done', 'and an empty Task board: To do, Doing, Done');
  ok(task && task.types[0].views[0].kind === 'board', 'which opens as a board');
  r = await sam('POST', '/projects/defaults', {});
  ok(r.status === 200 && (r.body.projects || []).length === 0 && (await jo('GET', '/projects')).body.length === 2, 'asking again (anyone, any time) makes no more');
  // Kinds on new boards; older boards.
  r = await jo('POST', '/projects', { template: 'blank', name: 'Website', kind: 'project' });
  ok(r.body?.kind === 'project', 'a new board keeps the kind it was made as');
  r = await jo('POST', '/projects', { template: 'tasks', name: 'Office' });
  ok(r.body?.kind === 'task', 'the task template is a task board');
  r = await jo('POST', '/projects', { template: 'board', name: 'Installs' });
  ok(r.body?.kind === 'job', 'a board with a job list is a job board');
  r = await jo('POST', '/projects', { template: 'crm', name: 'Sales', kind: 'nonsense' });
  ok(r.body?.kind === 'project', 'anything else is a project board');
  // Tabs.
  ok(JSON.stringify((await jo('GET', '/state')).body.me.boardTabs) === JSON.stringify({ tabs: [], active: null }), 'no tabs kept yet');
  r = await jo('PUT', '/account/board-tabs', { tabs: [job.id, task.id, 'nope', job.id], active: task.id });
  ok(r.status === 200 && JSON.stringify(r.body) === JSON.stringify({ tabs: [job.id, task.id], active: task.id }), 'Jo keeps two tabs open, Tasks in front (unknown and repeated ones dropped): ' + JSON.stringify(r.body));
  ok(JSON.stringify((await jo('GET', '/state')).body.me.boardTabs) === JSON.stringify({ tabs: [job.id, task.id], active: task.id }), 'they come back with Jo’s account');
  ok((await sam('GET', '/state')).body.me.boardTabs.tabs.length === 0, 'Sam’s are his own');
  r = await jo('PUT', '/account/board-tabs', { tabs: [job.id], active: task.id });
  ok(r.body?.active === job.id, 'the one in front is one of the open tabs');
  ok((await jo('PUT', '/account/board-tabs', { tabs: 'x' })).status === 400, 'not a list: refused');
  await jo('PUT', '/account/board-tabs', { tabs: [job.id, task.id], active: task.id });
  await jo('DELETE', '/projects/' + task.id);
  ok(JSON.stringify((await jo('GET', '/state')).body.me.boardTabs) === JSON.stringify({ tabs: [job.id], active: job.id }), 'a board deleted leaves the tabs');
  r = await jo('POST', '/projects/defaults', {});
  ok((r.body.projects || []).length === 0, 'Office is still a task board, so the defaults make none');
  const office = (await jo('GET', '/projects')).body.find((x) => x.name === 'Office');
  await jo('DELETE', '/projects/' + office.id);
  r = await jo('POST', '/projects/defaults', {});
  ok((r.body.projects || []).length === 1 && r.body.projects[0].kind === 'task', 'with no task board left, they bring back an empty one');
  // Step 2: a job board's flow, the one new jobs on it start on (project.flowId).
  const fl = (await jo('POST', '/job-flows', { name: 'Install', list: { projectId: job.id, typeId: job.types[0].id }, steps: [{ kind: 'client', name: 'Client' }, { kind: 'details', name: 'Details' }] })).body;
  await jo('POST', `/job-flows/${fl.id}/publish`);
  r = await jo('PATCH', '/projects/' + job.id, { flowId: fl.id });
  ok(r.status === 200 && r.body.flowId === fl.id, 'an owner sets the flow new jobs on the Job board start on: ' + JSON.stringify(r.body).slice(0, 100));
  ok((await jo('PATCH', '/projects/' + job.id, { flowId: 'nope' })).status === 400, 'not a flow: refused');
  ok((await sam('PATCH', '/projects/' + job.id, { flowId: null })).status === 403, 'a member can’t change it');
  r = await jo('PATCH', '/projects/' + job.id, { flowId: null });
  ok(r.status === 200 && !r.body.flowId, 'and back to none');
} catch (e) { ok(false, 'threw ' + (e.stack || e)); }
finally { srv.kill(); }
if (fails) console.log(srv.log.slice(-1500));
console.log(fails ? `board_kinds: ${fails} failed` : 'board_kinds: all passed');
process.exit(fails ? 1 : 0);
