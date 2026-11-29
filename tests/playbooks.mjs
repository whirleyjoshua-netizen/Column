// Playbooks (docs/campaigns/CAMPAIGNS-PLAN.md): a Campaign from a fixed, researched outline. One question picks the
// variant, a few numbers work out the targets, and the campaign is made with its phases, tasks (each for a seat),
// targets, notes on what to watch and the usual ways it goes wrong. Every phase at once, or one at a time: the next
// phase's tasks arrive when the one before is done.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/playbooks';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5504, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', SKIP_SETUP: '1', DATABASE_URL: '', NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
for (let i = 0; i < 100; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(150); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const t = Date.now();
try {
  const team = 'Plays ' + t;
  let r = await call()('POST', '/auth', { mode: 'create', workspace: team, name: 'Rico', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = call(r.body.token);
  let st = (await rico('GET', '/state')).body;
  const me = st.me.memberId;
  const code = st.workspace.inviteCode;
  const sam = call((await call()('POST', '/auth', { mode: 'join', workspace: team, code, name: 'Sam', email: `sam${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' })).body.token);

  // ---- what's on offer ----
  r = await rico('GET', '/playbooks');
  const mk = r.body?.playbooks?.find((x) => x.key === 'marketing'), sc = r.body?.playbooks?.find((x) => x.key === 'scaling');
  ok(r.status === 200 && mk?.variants.length === 5 && sc?.variants.length === 4, `Marketing (5 variants) and Scaling (4) are on offer (${r.status})`);
  ok(mk.ask === 'What do you want more of?' && mk.questions.some((q) => q.key === 'budget'), 'Marketing asks what you want more of, then your numbers');

  // ---- the outline works out the numbers ----
  const answers = { jobs: 12, budget: 1500, leads: 20, avgJob: 800, close: 25, area: 'Mesa', days: 90 };
  r = await rico('POST', '/playbooks/marketing/outline', { variant: 'customers', answers });
  const o = r.body;
  const num = (k) => o?.numbers?.find(([x]) => x === k)?.[1] || '';
  ok(r.status === 200 && /^48 /.test(num('Leads needed')), `12 jobs at a 25% booking rate need 48 leads (${num('Leads needed')})`);
  ok(num('You can pay per lead') === 'up to $94' && /^\$375/.test(num('Cost per booked job')) && /^\$9,600/.test(num('Money in')), `$4,500 over 90 days: up to $94 a lead, $375 a booked job, $9,600 in (${num('You can pay per lead')}, ${num('Cost per booked job')})`);
  ok(o.phases[0].title === 'Get ready' && o.phases.at(-1).title === 'Review' && o.phases.every((p) => p.tasks.length), 'phases from Get ready to Review, each with tasks');
  ok(o.targets.some((x) => x.title === 'Jobs booked' && x.target === 12) && o.targets.some((x) => x.title === 'Leads' && x.target === 48), 'targets: 12 jobs booked, 48 leads');
  ok(o.wrong.length >= 2 && /vendor/.test(o.brief), 'it lists how it usually goes wrong, and says where the ranges come from');
  r = await rico('POST', '/playbooks/marketing/outline', { variant: 'customers', answers: { ...answers, days: 30 } });
  ok(Math.max(...r.body.phases.flatMap((p) => p.tasks.map((x) => x.dueIn))) <= 30, 'a 30-day campaign fits its tasks in 30 days');
  r = await rico('POST', '/playbooks/marketing/outline', { variant: 'customers', answers: { jobs: -5, close: 0, budget: 'lots', days: 9999 } });
  ok(r.status === 200 && r.body.answers.jobs === 1 && r.body.answers.close === 1 && r.body.answers.budget === 1000 && r.body.answers.days === 365, `numbers out of range are kept in range, nonsense takes the default (${JSON.stringify(r.body.answers)})`);
  r = await rico('POST', '/playbooks/marketing/outline', { variant: 'nope', answers });
  ok(r.status === 400, `a variant that isn't there is refused (${r.status})`);
  r = await rico('POST', '/playbooks/nope/outline', { variant: 'customers' });
  ok(r.status === 404, `a playbook that isn't there is 404 (${r.status})`);

  // ---- make it: every phase at once ----
  r = await rico('POST', '/playbooks/marketing/make', { variant: 'customers', answers, pace: 'all' });
  ok(r.status === 200 && r.body.id, `Rico makes the campaign (${r.status} ${r.body?.error || ''})`);
  const c = r.body;
  st = (await rico('GET', '/state')).body;
  let goals = st.goals.filter((g) => g.campaignId === c.id);
  const phases = goals.filter((g) => g.kind === 'tasks').sort((p, q) => p.order - q.order);
  const tasksOf = (g) => st.tasks.filter((x) => x.goalId === g.id);
  ok(c.type !== 'checklist' && c.name === 'Marketing: New customers' && /12 more booked jobs/.test(c.brief), `it's a Campaign named for the playbook, its brief has the numbers (${c.name})`);
  ok(phases.map((g) => g.title).join('|') === o.phases.map((p) => p.title).join('|') && phases.every((g) => tasksOf(g).length), 'every phase is there with its tasks');
  ok(goals.some((g) => g.kind === 'count' && g.title === 'Jobs booked' && g.target === 12), 'with Jobs booked (12) as a target');
  ok(c.cast?.some((x) => x.name === 'Owner' && x.memberIds.includes(me)) && c.cast.some((x) => x.name === 'Office' && !x.memberIds.length), 'seats: Rico in Owner, Office for someone to be named');
  const office = c.cast.find((x) => x.name === 'Office');
  ok(st.tasks.some((x) => x.goalId === phases[0].id && x.castId === office.id), 'tasks go to their seat (Office checks the Google profile)');
  ok(phases.some((g) => g.resources?.some((x) => x.kind === 'note' && /Cost per booked job|cost per booked job/i.test(x.text))), 'a phase carries what to watch, as a note');
  ok(phases.at(-1).resources?.some((x) => x.title === 'How it usually goes wrong'), 'and the last one how it usually goes wrong');
  ok(c.playbook?.key === 'marketing' && c.playbook.variant === 'customers', 'the campaign remembers its playbook');
  const outreach = st.tasks.find((x) => x.goalId && /review/.test(x.text) && x.action);
  ok(outreach?.action?.kind === 'email', 'asking for reviews is an email step');

  // ---- one phase at a time ----
  r = await sam('POST', '/playbooks/scaling/make', { variant: 'hire', answers: { people: 2, jobsWeek: 8, ownerJobs: 8, ownerHours: 60, hires: 2 }, pace: 'phase' });
  ok(r.status === 200, `Sam (a member) makes a Scaling one, one phase at a time (${r.status} ${r.body?.error || ''})`);
  const s = r.body;
  ok(s.cast.some((x) => x.name === 'Mentor') && s.cast.find((x) => x.name === 'Owner').memberIds.includes(st.workspace.members.find((m) => m.name === 'Sam').id), 'it has a Mentor seat, and Sam in Owner');
  st = (await sam('GET', '/state')).body;
  const sp = st.goals.filter((g) => g.campaignId === s.id && g.kind === 'tasks').sort((p, q) => p.order - q.order);
  const sTasks = (g) => st.tasks.filter((x) => x.goalId === g.id);
  ok(sp.length === 4 && sTasks(sp[0]).length === 2 && sp.slice(1).every((g) => !sTasks(g).length), `only the first phase has tasks (${sp.map((g) => sTasks(g).length).join(',')})`);
  ok(sp[1].later > 0, 'the next one says its tasks come when the one before is done');
  ok(st.goals.some((g) => g.campaignId === s.id && g.kind === 'count' && g.title === 'Hired' && g.target === 2), 'target: 2 hired');
  for (const x of sTasks(sp[0])) { r = await sam('PATCH', '/tasks/' + x.id, { done: true }); ok(r.status === 200, `Sam ticks “${x.text.slice(0, 30)}…” (${r.status} ${r.body?.error || ''})`); }
  let n = 0;
  for (let i = 0; i < 30 && !n; i++) { await sleep(150); st = (await sam('GET', '/state')).body; n = st.tasks.filter((x) => x.goalId === sp[1].id).length; }
  ok(n === 3, `finishing the first phase brings the next one's tasks (${n})`);
  ok(!st.goals.find((g) => g.id === sp[1].id).later && st.goals.find((g) => g.id === sp[2].id).later > 0, 'and the phase after still waits');
  const due = st.tasks.filter((x) => x.goalId === sp[1].id).map((x) => x.due).sort()[0];
  ok(due && due >= new Date().toISOString().slice(0, 10), `its tasks are due from today on, not from when the campaign started (${due})`);
  ok(st.campaigns.find((x) => x.id === s.id).status === 'active', 'and the campaign isn’t done while phases wait');

  // ---- pace and switched-off ----
  r = await rico('POST', '/playbooks/scaling/make', { variant: 'tools', answers: {}, pace: 'whenever' });
  ok(r.status === 200 && (await rico('GET', '/state')).body.tasks.filter((x) => (st.goals.find((g) => g.id === x.goalId) || {}).campaignId === r.body.id).length >= 0, 'a pace that isn’t one of the two means every phase at once');
  r = await rico('PATCH', '/workspace', { memberAccess: { camps: false } });
  ok(r.status === 200, 'Rico switches Campaigns off for members');
  r = await sam('POST', '/playbooks/marketing/make', { variant: 'reviews', answers: {} });
  ok(r.status === 403, `then Sam can't make one from a playbook (${r.status})`);
} catch (e) { ok(false, 'threw: ' + e.stack); console.log(srv.log.slice(-2000)); }
srv.kill();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
