// Forms in chat (docs/forms/PLAN.md, step 1): a team's own /commands. Owners and admins make a form (its fields,
// its command, what sending it does); anyone on the team sends it in a chat or a stack, and it's a card there, seen by
// whoever sees that chat. Sending can check equipment out or bring it back, or make a task, and it does that through
// Inventory's and Tasks' own requests as the sender, so every rule of theirs holds (it can't go out twice, a switched
// off tool stays off). Names can't take a built-in command. A form sent sets off "A form is sent" in Flows.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/forms';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5560, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
for (let i = 0; i < 100; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(150); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const until = async (fn, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(100); } return false; };
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Forms ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = call(r.body.token);
  let st = (await rico('GET', '/state')).body;
  r = await call()('POST', '/auth', { mode: 'join', workspace: 'Forms ' + t, code: st.workspace.inviteCode, name: 'Mo Lane', email: `mo${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  const mo = call(r.body.token);
  r = await call()('POST', '/auth', { mode: 'join', workspace: 'Forms ' + t, code: st.workspace.inviteCode, name: 'Sam Reed', email: `sam${t}@t.test`, password: 'longenough4', device: 'Mac', deviceId: 'd4' });
  const sam = call(r.body.token);
  r = await call()('POST', '/auth', { mode: 'create', workspace: 'Other ' + t, name: 'Zed', email: `zed${t}@t.test`, password: 'longenough3', device: 'Mac', deviceId: 'd3' });
  const zed = call(r.body.token);
  st = (await rico('GET', '/state')).body;
  const moId = st.workspace.members.find((m) => m.name === 'Mo Lane').id;
  const samId = st.workspace.members.find((m) => m.name === 'Sam Reed').id;
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true, inventory: true } });

  // Gear and a job to check it out for.
  const pw = (await rico('POST', '/inventory/items', { name: 'Pressure washer', track: 'units', onHand: 2 })).body;
  const [u1, u2] = (await rico('GET', '/inventory/items/' + pw.id)).body.units;
  const main = (await rico('GET', '/inventory')).body.places[0];
  const p = (await rico('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  const job = (await rico('POST', `/projects/${p.id}/records`, { typeId: p.types[0].id, values: { job: 'Deck wash' } })).body;

  // Making a form: owners and admins only; its command is its own.
  const checkout = {
    name: 'Equipment checkout', cmd: 'inventorycheckout', icon: '🧰',
    fields: [
      { label: 'Equipment', type: 'equipment', required: true },
      { label: 'Who’s taking it', type: 'member' },
      { label: 'Job', type: 'job' },
      { label: 'Back by', type: 'date' },
      { label: 'Condition', type: 'choice', options: ['Good', 'Worn', 'Damaged'], required: true },
      { label: 'Note', type: 'long' },
    ],
    action: { kind: 'checkout' },
  };
  ok((await mo('POST', '/forms', checkout)).status === 403, 'a member can’t make a form');
  ok((await rico('POST', '/forms', { ...checkout, cmd: 'task' })).status === 400, 'a form can’t take a built-in command (/task)');
  ok((await rico('POST', '/forms', { ...checkout, cmd: 'vault' })).status === 400, 'nor /vault');
  ok((await rico('POST', '/forms', { ...checkout, cmd: 'check out!' })).status === 400, 'a command is letters and digits');
  ok((await rico('POST', '/forms', { ...checkout, action: { kind: 'checkout' }, fields: [{ label: 'Note', type: 'text' }] })).status === 400, 'checking out needs an equipment field');
  ok((await rico('POST', '/forms', { ...checkout, fields: [{ label: 'Size', type: 'choice', options: [] }] })).status === 400, 'a pick-one field needs its choices');
  r = await rico('POST', '/forms', checkout);
  const fm = r.body;
  ok(r.status === 200 && fm.cmd === 'inventorycheckout' && fm.fields.length === 6 && fm.fields.every((f) => /^[\w-]{4,24}$/.test(f.id)), 'Rico makes /inventorycheckout with six fields');
  ok((await rico('POST', '/forms', { ...checkout, name: 'Again', cmd: 'InventoryCheckout' })).status === 409, 'one form a command (any case)');
  const list = (await mo('GET', '/forms')).body.forms;
  ok(list.length === 1 && list[0].cmd === 'inventorycheckout' && list[0].mine === undefined, 'Mo sees the team’s forms');
  ok((await zed('GET', '/forms')).body.forms.length === 0, 'another team doesn’t');

  const F = Object.fromEntries(fm.fields.map((f) => [f.label, f.id]));
  // The picker: the team's equipment by name, for anyone who may use Inventory.
  r = await mo('GET', '/forms/pick?kind=equipment&q=washer');
  ok(r.status === 200 && r.body.options.length === 2 && r.body.options.every((o) => o.id && o.label.includes('Pressure washer') && o.status === 'available'), 'the equipment picker lists the two washers');
  r = await mo('GET', '/forms/pick?kind=job&q=deck');
  ok(r.body.options.some((o) => o.id === job.id && o.label === 'Deck wash'), 'the job picker finds Deck wash');

  // Sending it: the checkout is Inventory's own.
  const answers = { [F.Equipment]: u1.id, [F['Who’s taking it']]: samId, [F.Job]: job.id, [F['Back by']]: '2026-12-04', [F.Condition]: 'Good', [F.Note]: 'Tank full' };
  ok((await mo('POST', `/forms/${fm.id}/send`, { answers: { ...answers, [F.Condition]: '' } })).status === 400, 'a required answer can’t be left out');
  ok((await mo('POST', `/forms/${fm.id}/send`, { answers: { ...answers, [F.Condition]: 'Shiny' } })).status === 400, 'a pick-one answer is one of its choices');
  ok((await mo('POST', `/forms/${fm.id}/send`, { answers: { ...answers, [F['Back by']]: 'soon' } })).status === 400, 'a date is a date');
  ok((await zed('POST', `/forms/${fm.id}/send`, { answers })).status === 404, 'another team can’t send it');
  r = await mo('POST', `/forms/${fm.id}/send`, { answers });
  const card = r.body.item;
  ok(r.status === 200 && card.type === 'message' && card.form?.id === fm.id && card.form.result.ok === true, 'Mo sends it: a card in the chat');
  ok(card.form.answers.length === 6 && card.form.answers.find((a) => a.label === 'Equipment').show === 'Pressure washer 1' && card.form.answers.find((a) => a.label === 'Who’s taking it').show === 'Sam Reed' && card.form.answers.find((a) => a.label === 'Job').show === 'Deck wash', 'each answer with its label, linked ones by name');
  ok(/Pressure washer 1 is out with Sam Reed/.test(card.form.result.text) && /Equipment checkout/.test(card.text) && /Tank full/.test(card.text), 'it says what happened, and its words read as text');
  let unit = (await rico('GET', '/inventory/units/' + u1.id)).body;
  ok(unit.unit.status === 'out' && unit.unit.memberId === samId && unit.unit.jobId === job.id, 'the washer is really out: with Sam, for Deck wash');
  ok(unit.moves[0].kind === 'checkout' && unit.moves[0].by === 'Mo Lane', 'Inventory’s history says Mo checked it out');
  r = await mo('POST', `/forms/${fm.id}/send`, { answers });
  ok(r.status === 400 && /already out/i.test(r.body.error), 'it can’t go out twice: Inventory’s own rule, said as Inventory says it');
  st = (await sam('GET', '/state')).body;
  ok(st.items.filter((x) => x.form?.id === fm.id).length === 1, 'only the one card was posted; Sam sees it in the chat');
  ok((await mo('PATCH', '/items/' + card.id, { text: 'edited' })).status === 400, 'a sent form’s words can’t be edited afterwards');

  // Bringing it back from the card.
  ok((await zed('POST', `/forms/sent/${card.id}/return`, { placeId: main.id })).status === 404, 'another team can’t touch the card');
  r = await sam('POST', `/forms/sent/${card.id}/return`, { placeId: main.id });
  ok(r.status === 200 && r.body.form.result.back?.by === 'Sam Reed', 'Sam brings it back from the card');
  unit = (await rico('GET', '/inventory/units/' + u1.id)).body;
  ok(unit.unit.status === 'available' && unit.unit.placeId === main.id && unit.moves[0].kind === 'return', 'and it’s really back at Main storage');
  ok((await sam('POST', `/forms/sent/${card.id}/return`, { placeId: main.id })).status === 400, 'it can’t come back twice');

  // A private feed: only its people see the card, and the responses list follows.
  const crew = (await rico('POST', '/channels', { name: 'crew', memberIds: [moId] })).body.channels.find((x) => x.name === 'crew');
  r = await mo('POST', `/forms/${fm.id}/send`, { answers: { ...answers, [F.Equipment]: u2.id, [F['Who’s taking it']]: moId }, channelId: crew.id });
  ok(r.status === 200 && r.body.item.channelId === crew.id, 'sent in #crew');
  ok((await sam('POST', `/forms/${fm.id}/send`, { answers: { ...answers, [F.Equipment]: u2.id }, channelId: crew.id })).status === 404, 'Sam can’t send into a feed he isn’t in');
  const resp = async (who) => (await who('GET', `/forms/${fm.id}/responses`)).body.responses;
  ok((await resp(rico)).length === 2 && (await resp(mo)).length === 2, 'Rico and Mo see both responses');
  ok((await resp(sam)).length === 1, 'Sam sees only the one in the chat he’s in');
  ok((await zed('GET', `/forms/${fm.id}/responses`)).status === 404, 'another team sees none');

  // A switched-off tool stays off, through a form too.
  await rico('POST', `/inventory/units/${u2.id}/act`, { act: 'return', placeId: main.id });
  st = (await rico('GET', '/state')).body;
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, inventory: false } });
  r = await mo('POST', `/forms/${fm.id}/send`, { answers: { ...answers, [F.Equipment]: u2.id } });
  ok(r.status === 403 && (await rico('GET', '/state')).body.items.filter((x) => x.form?.id === fm.id).length === 2, 'with Inventory off, the checkout is refused and nothing is posted');
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, inventory: true } });

  // Only owners and admins may send some forms.
  r = await rico('POST', '/forms', { name: 'Damage report', cmd: 'damage', who: 'admins', fields: [{ label: 'What happened', type: 'long', required: true }], action: { kind: 'save' } });
  const dmg = r.body;
  ok((await mo('POST', `/forms/${dmg.id}/send`, { answers: { [dmg.fields[0].id]: 'Dent' } })).status === 403, 'a form for owners and admins: Mo can’t send it');
  ok((await rico('POST', `/forms/${dmg.id}/send`, { answers: { [dmg.fields[0].id]: 'Dent in the door' } })).status === 200, 'Rico can');

  // Making a task from the answers, through Tasks' own request.
  r = await rico('POST', '/forms', { name: 'Fix request', cmd: 'fix', fields: [{ label: 'What', type: 'text', required: true }, { label: 'For', type: 'member' }, { label: 'By', type: 'date' }, { label: 'Urgent', type: 'yesno' }], action: { kind: 'task', text: 'Fix {What}' } });
  const fix = r.body;
  ok(r.status === 200, 'a form that makes a task');
  const G = Object.fromEntries(fix.fields.map((f) => [f.label, f.id]));
  r = await mo('POST', `/forms/${fix.id}/send`, { answers: { [G.What]: 'the gate latch', [G.For]: samId, [G.By]: '2026-12-01', [G.Urgent]: true } });
  ok(r.status === 200 && r.body.item.form.answers.find((a) => a.label === 'Urgent').show === 'Yes', 'sent; yes/no reads Yes');
  const task = Object.values((await sam('GET', '/state')).body.tasks).find((x) => x.text === 'Fix the gate latch');
  ok(task && task.assigneeId === samId && task.due === '2026-12-01', 'a real task “Fix the gate latch” for Sam, due Dec 1');
  ok(r.body.item.form.result.taskId === task?.id, 'the card links to the task');

  // Changing a form later never changes what was sent.
  r = await rico('PATCH', `/forms/${fm.id}`, { fields: fm.fields.map((f) => (f.label === 'Note' ? { ...f, label: 'Notes for the yard' } : f)) });
  ok(r.status === 200 && r.body.fields.some((f) => f.label === 'Notes for the yard'), 'Rico renames a field');
  ok((await resp(rico)).every((x) => x.answers.some((a) => a.label === 'Note')), 'old responses keep the label they were sent with');
  ok((await mo('PATCH', `/forms/${fm.id}`, { name: 'x' })).status === 403 && (await mo('DELETE', `/forms/${fm.id}`)).status === 403, 'a member can’t change or delete a form');

  // Flows: "A form is sent", narrowed to one form.
  const cat = (await rico('GET', '/automations/catalog')).body;
  ok(cat.events.some((e) => e.type === 'form.sent' && e.filters.includes('form')), 'Flows can start on “A form is sent”');
  r = await rico('POST', '/automations', { name: 'Fix follow-up', trigger: { kind: 'form.sent', formId: fix.id }, actions: [{ kind: 'task', text: 'Check {form} from {who}' }] });
  ok(r.status === 200 && r.body.trigger?.formId === fix.id, 'an automation narrowed to the Fix request form');
  await rico('POST', `/forms/${dmg.id}/send`, { answers: { [dmg.fields[0].id]: 'Scratch' } });
  await mo('POST', `/forms/${fix.id}/send`, { answers: { [G.What]: 'the hinge' } });
  ok(await until(async () => Object.values((await rico('GET', '/state')).body.tasks).some((x) => x.text === 'Check Fix request from Mo Lane')), 'sending it runs the automation, with {form} and {who}');
  await sleep(300);
  ok(Object.values((await rico('GET', '/state')).body.tasks).filter((x) => /^Check /.test(x.text)).length === 1, 'the damage report (another form) didn’t set it off');

  // A paused teammate (the team audit, step 2) isn't offered and can't be picked; what was sent naming them stays.
  ok((await mo('GET', '/forms/pick?kind=member&q=sam')).body.options.some((o) => o.id === samId), '(setup) Sam is in the teammate picker');
  ok((await rico('PATCH', '/members/' + samId, { paused: true })).status === 200, '(setup) Rico pauses Sam');
  ok(!(await mo('GET', '/forms/pick?kind=member').then((x) => x.body.options)).some((o) => o.id === samId), 'a paused teammate isn’t in the picker');
  r = await mo('POST', `/forms/${fix.id}/send`, { answers: { [G.What]: 'the gutter', [G.For]: samId } });
  ok(r.status === 400 && /paused/.test(r.body.error), 'nor can a form name them (' + r.status + ')');
  ok((await resp(rico)).some((x) => x.answers.some((a) => a.value === samId && a.show === 'Sam Reed')), 'answers sent before still read Sam Reed');
  await rico('PATCH', '/members/' + samId, { paused: false });

  // Deleting a form: its cards stay, as they were.
  ok((await rico('DELETE', `/forms/${dmg.id}`)).status === 200 && !(await rico('GET', '/forms')).body.forms.some((x) => x.id === dmg.id), 'Rico deletes the damage report form');
  ok((await rico('GET', '/state')).body.items.some((x) => x.form?.id === dmg.id && /Dent in the door/.test(x.text)), 'what was sent with it stays in the chat');

  // Every command the app has is kept from forms (server/forms.js RESERVED), so a form never hides one.
  const { RESERVED } = await import('../server/forms.js');
  const app = fs.readFileSync(new URL('../client/app.js', import.meta.url), 'utf8');
  const block = app.slice(app.indexOf('function slashCommands('), app.indexOf('const findSlash'));
  const names = [...block.matchAll(/cmd: '([a-z0-9]+)'(?:, also: \[([^\]]*)\])?/g)].flatMap((x) => [x[1], ...(x[2] || '').split(',').map((y) => y.trim().replace(/'/g, '')).filter(Boolean)]);
  const missing = names.filter((n) => !RESERVED.has(n));
  ok(names.length > 30 && !missing.length, `every built-in command is kept from forms (${names.length} checked${missing.length ? '; missing ' + missing.join(', ') : ''})`);
} catch (e) {
  console.log('FAIL threw: ' + e.stack);
  fails++;
} finally {
  srv.kill();
  if (fails) console.log(srv.log.split('\n').filter((l) => /error|Error/.test(l)).slice(-15).join('\n'));
}
console.log(fails ? `${fails} failed` : 'All passed.');
process.exit(fails ? 1 : 0);
