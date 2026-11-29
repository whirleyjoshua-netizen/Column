// Forms in chat, step 4 (docs/forms/PLAN.md): four more things sending a form can do, each through its tool's own request
// as the sender.
// - Money out: the company's money. From an owner or admin it goes straight in. From anyone else it waits for an OK
//   (the owner, 2026-11-29: "Company money, needs OK"), and that's so however they ask: a member asking Finance itself
//   for company money waits too. Approving it logs it, as theirs.
// - Time off: the days go on their availability once an owner or admin OKs it (the owner: "Wait for an OK"). An owner
//   sending it for themselves doesn't wait.
// - Moving a job to a stage: the job board's own change, so a job they can't change stays as it is.
// - An inventory request: Inventory's own request, which the office then decides and hands out.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/forms4';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5565, B = `http://127.0.0.1:${PORT}`;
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
// A 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const upload = (tok) => async (name, q = {}, bytes = PNG) => {
  const r = await fetch(B + '/api/upload?' + new URLSearchParams({ name, ...q }), { method: 'PUT', headers: { authorization: 'Bearer ' + tok }, body: bytes });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Forms4 ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = call(r.body.token);
  let st = (await rico('GET', '/state')).body;
  r = await call()('POST', '/auth', { mode: 'join', workspace: 'Forms4 ' + t, code: st.workspace.inviteCode, name: 'Mo Lane', email: `mo${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  const mo = call(r.body.token);
  st = (await rico('GET', '/state')).body;
  const moId = st.workspace.members.find((m) => m.name === 'Mo Lane').id, ricoId = st.workspace.members.find((m) => m.name === 'Rico Vega').id;
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true, inventory: true, bills: true } });
  const p = (await rico('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  const job = (await rico('POST', `/projects/${p.id}/records`, { typeId: p.types[0].id, values: { job: 'Deck wash' } })).body;
  const ans = (c, l) => c.form.answers.find((a) => a.label === l);
  const pending = async (who) => (await who('GET', '/approvals')).body.approvals.filter((x) => x.status === 'pending');
  const approve = async (id) => rico('POST', `/approvals/${id}/approve`, { note: '' });
  const money = async () => (await rico('GET', '/state')).body.money || [];

  // ---------- money out ----------
  ok((await rico('POST', '/forms', { name: 'x', cmd: 'fuelx', action: { kind: 'money' }, fields: [{ label: 'Note', type: 'text' }] })).status === 400, 'money out needs a number field (how much)');
  r = await rico('POST', '/forms', { name: 'Fuel', cmd: 'fuel', icon: '⛽', action: { kind: 'money', category: 'Fuel' }, fields: [{ label: 'Amount', type: 'number', required: true }, { label: 'Job', type: 'job' }, { label: 'Where', type: 'text' }] });
  const fuel = r.body;
  ok(r.status === 200 && fuel.action.category === 'Fuel', 'a Fuel form: company money, category Fuel');
  const F = Object.fromEntries(fuel.fields.map((f) => [f.label, f.id]));
  r = await mo('POST', `/forms/${fuel.id}/send`, { answers: { [F.Amount]: '62.40', [F.Job]: job.id, [F.Where]: 'Shell on 5th' } });
  const moCard = r.body.item;
  ok(r.status === 200 && moCard.form.result.pending === true && /Waiting for an OK/.test(moCard.form.result.text) && /\$62\.40/.test(moCard.form.result.text), 'Mo sends it: the card says it’s waiting for an OK (' + moCard?.form?.result?.text + ')');
  ok(!(await money()).some((x) => x.amount === 6240), 'nothing is logged yet');
  let pend = await pending(rico);
  const ask = pend.find((x) => x.action === 'spend');
  ok(ask && ask.byId === moId && /\$62\.40/.test(ask.summary) && /Fuel/.test(ask.summary), 'Rico has it to OK: “' + ask?.summary + '”');
  r = await approve(ask.id);
  ok(r.status === 200 && r.body.approval?.status !== 'failed' && (r.body.status || r.body.approval?.status) !== 'failed', 'Rico approves it (' + JSON.stringify(r.body).slice(0, 160) + ')');
  let m1 = (await money()).find((x) => x.amount === 6240);
  const moCardNow = (await rico('GET', '/state')).body.items.find((x) => x.id === moCard.id);
  ok(moCardNow && !moCardNow.form.result.pending && /\$62\.40 Fuel logged on Deck wash\. OK’d by Rico Vega\./.test(moCardNow.form.result.text) && /OK’d by Rico Vega/.test(moCardNow.text), 'the card now says it was logged, OK’d by Rico (' + moCardNow?.form?.result?.text + ')');
  ok(m1 && m1.scope === 'business' && m1.category === 'Fuel' && m1.by === 'Mo Lane' && m1.jobs?.[0]?.recordId === job.id && /Shell on 5th/.test(m1.note), 'now it’s company money: $62.40 Fuel, Mo’s, on Deck wash');
  // Every path: Mo asking Finance itself for company money waits too.
  r = await mo('POST', '/money', { kind: 'out', amount: '10', day: '2026-11-29', scope: 'business', note: 'gloves' });
  ok(r.status === 202 && r.body.pending, 'Mo asking Finance for company money directly waits for an OK too (' + r.status + ')');
  r = await mo('POST', '/money', { kind: 'out', amount: '7', day: '2026-11-29', note: 'my lunch' });
  ok(r.status === 200 && r.body.scope === 'personal', 'his own money goes in as before');
  r = await rico('POST', `/forms/${fuel.id}/send`, { answers: { [F.Amount]: '30', [F.Where]: 'Costco' } });
  ok(r.status === 200 && r.body.item.form.result.ok === true && /\$30\.00 Fuel logged/.test(r.body.item.form.result.text), 'Rico sends it: logged straight away (' + r.body?.item?.form?.result?.text + ')');
  ok((await money()).some((x) => x.amount === 3000 && x.scope === 'business'), 'as company money');

  // ---------- time off ----------
  ok((await rico('POST', '/forms', { name: 'x', cmd: 'offx', action: { kind: 'timeoff' }, fields: [{ label: 'Why', type: 'text' }] })).status === 400, 'time off needs a date field');
  r = await rico('POST', '/forms', { name: 'Time off', cmd: 'timeoff', icon: '🌴', action: { kind: 'timeoff' }, fields: [{ label: 'From', type: 'date', required: true }, { label: 'To', type: 'date' }, { label: 'Why', type: 'text' }] });
  const off = r.body;
  const O = Object.fromEntries(off.fields.map((f) => [f.label, f.id]));
  ok((await mo('POST', `/forms/${off.id}/send`, { answers: { [O.From]: '2026-12-10', [O.To]: '2026-12-08' } })).status === 400, 'the last day can’t be before the first');
  r = await mo('POST', `/forms/${off.id}/send`, { answers: { [O.From]: '2026-12-08', [O.To]: '2026-12-10', [O.Why]: 'Wedding' } });
  ok(r.status === 200 && r.body.item.form.result.pending && /Waiting for an OK/.test(r.body.item.form.result.text), 'Mo asks for Dec 8–10 off: waiting for an OK');
  let av = (await rico('GET', '/availability/' + moId)).body;
  ok(!(av.off || []).length, 'not on his availability yet');
  const offAsk = (await pending(rico)).find((x) => x.action === 'timeOff');
  ok(offAsk && /Dec 8/.test(offAsk.summary) && /Wedding/.test(offAsk.summary), 'Rico has it to OK: “' + offAsk?.summary + '”');
  ok((await mo('POST', `/approvals/${offAsk.id}/approve`, {})).status === 403, 'Mo can’t OK his own');
  await approve(offAsk.id);
  av = (await rico('GET', '/availability/' + moId)).body;
  // Declined: the card says so, and nothing changes.
  r = await mo('POST', `/forms/${off.id}/send`, { answers: { [O.From]: '2026-12-15', [O.Why]: 'Fishing' } });
  const noCard = r.body.item;
  const noAsk = (await pending(rico)).find((x) => x.action === 'timeOff');
  await rico('POST', `/approvals/${noAsk.id}/decline`, { note: 'We’re short that week' });
  const noNow = (await rico('GET', '/state')).body.items.find((x) => x.id === noCard.id);
  ok(/Rico Vega said no: We’re short that week/.test(noNow?.form?.result?.text || ''), 'a declined one: the card says Rico said no, and why');
  av = (await rico('GET', '/availability/' + moId)).body;
  ok(av.off?.length === 1 && av.off[0].from === '2026-12-08' && av.off[0].to === '2026-12-10' && av.off[0].note === 'Wedding', 'approved: Dec 8–10 off, “Wedding”, on Mo’s availability');
  r = await rico('POST', `/forms/${off.id}/send`, { answers: { [O.From]: '2026-12-24' } });
  ok(r.status === 200 && r.body.item.form.result.ok && (await rico('GET', '/availability/' + ricoId)).body.off?.some((o) => o.from === '2026-12-24' && o.to === '2026-12-24'), 'the owner’s own time off goes straight on (one day)');

  // ---------- a job to a stage ----------
  const sf = p.types[0].fields.find((f) => f.type === 'select' && ['status', 'stage'].includes(f.key));
  const target = sf.choices.at(-2);
  ok((await rico('POST', '/forms', { name: 'x', cmd: 'stagex', action: { kind: 'stage', to: 'Done' }, fields: [{ label: 'Notes', type: 'text' }] })).status === 400, 'moving a job needs a job field');
  ok((await rico('POST', '/forms', { name: 'x', cmd: 'stagey', action: { kind: 'stage', to: '' }, fields: [{ label: 'Job', type: 'job' }] })).status === 400, 'and the stage to move it to');
  r = await rico('POST', '/forms', { name: 'Job done', cmd: 'jobdone', icon: '✅', action: { kind: 'stage', to: target.label.toLowerCase() }, fields: [{ label: 'Job', type: 'job', required: true }, { label: 'Notes', type: 'long' }] });
  const done = r.body;
  const J = Object.fromEntries(done.fields.map((f) => [f.label, f.id]));
  r = await rico('POST', `/forms/${done.id}/send`, { answers: { [J.Job]: job.id, [J.Notes]: 'All clean' } });
  ok(r.status === 200 && new RegExp(`Deck wash is now ${target.label}`).test(r.body.item.form.result.text), 'sent: “Deck wash is now ' + target.label + '” (' + r.body?.item?.form?.result?.text + ')');
  let rec = (await rico('GET', `/projects/${p.id}/records`)).body.find((x) => x.id === job.id);
  ok(rec.values[sf.id] === target.id, 'the job really moved');
  r = await rico('POST', '/forms', { name: 'Odd', cmd: 'odd', action: { kind: 'stage', to: 'Moon' }, fields: [{ label: 'Job', type: 'job', required: true }] });
  r = await rico('POST', `/forms/${r.body.id}/send`, { answers: { [r.body.fields[0].id]: job.id } });
  ok(r.status === 400 && /no stage called “Moon”/.test(r.body.error), 'a stage the job’s board doesn’t have is refused, and nothing is posted');

  // ---------- an inventory request ----------
  const towels = (await rico('POST', '/inventory/items', { name: 'Shop towels', onHand: 40 })).body;
  ok((await rico('POST', '/forms', { name: 'x', cmd: 'needx', action: { kind: 'request' }, fields: [{ label: 'Job', type: 'job' }] })).status === 400, 'a request needs a stock field');
  r = await rico('POST', '/forms', { name: 'Need parts', cmd: 'needparts', icon: '📦', action: { kind: 'request' }, fields: [{ label: 'Item', type: 'stock', required: true }, { label: 'Also', type: 'stock' }, { label: 'Job', type: 'job' }, { label: 'Need by', type: 'date' }, { label: 'Note', type: 'text' }] });
  const need = r.body;
  const N = Object.fromEntries(need.fields.map((f) => [f.label, f.id]));
  r = await mo('POST', `/forms/${need.id}/send`, { answers: { [N.Item]: { itemId: towels.id, qty: 6 }, [N.Job]: job.id, [N['Need by']]: '2026-12-02', [N.Note]: 'for Friday' } });
  ok(r.status === 200 && /Request #1: 6 Shop towels/.test(r.body.item.form.result.text), 'Mo sends it: “Request #1: 6 Shop towels” (' + r.body?.item?.form?.result?.text + ')');
  const reqs = (await rico('GET', '/inventory')).body;
  const rq = (reqs.requests || reqs)[0];
  ok(rq && rq.by === 'Mo Lane' && rq.lines[0].itemId === towels.id && rq.lines[0].qty === 6 && rq.jobId === job.id && rq.needBy === '2026-12-02' && /for Friday/.test(rq.note), 'a real Inventory request: Mo’s, 6 towels, for Deck wash, by Dec 2');
} catch (e) {
  console.log('FAIL threw: ' + e.stack);
  fails++;
} finally {
  srv.kill();
  if (fails) console.log(srv.log.split('\n').filter((l) => /error|Error/.test(l)).slice(-15).join('\n'));
}
console.log(fails ? `${fails} failed` : 'All passed.');
process.exit(fails ? 1 : 0);
