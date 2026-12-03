// Tools on a checklist step (the owner, 2026-12-02: "when building the checklist, the admin should be able to choose
// with a plus icon to add tools users may need on that task … for now the camera … and a hard stop, when the admin
// wants to ensure this step is done before checking off or moving on to the others"). A saved checklist's step keeps
// its tools (camera, stop; nothing else); a service that uses the checklist brings them onto a job's Checklist, both
// when the job is made with the service and when the service is added after; editing the job's checklist can't add or
// drop them (they're the server's, like svc); and a step after an unticked hard stop can't be ticked.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/step_tools';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5561, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1' } });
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
  const r0 = await call()('POST', '/auth', { mode: 'create', workspace: 'ST ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const dana = call(r0.body.token);
  const st = (await dana('GET', '/state')).body;
  await dana('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const p = (await dana('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  const tp = p.types.find((x) => x.key === 'trade_hvac');
  const checkF = tp.fields.find((f) => f.type === 'checklist')?.id;
  ok(!!checkF, '(setup) the HVAC job list has a checklist');

  // A saved checklist with tools on its steps; anything else in tools is dropped.
  let r = await dana('POST', '/checklists', { name: 'Panel swap', items: [{ text: 'Kill power', tools: ['stop'] }, { text: 'Photo the panel', tools: ['camera', 'camera', 'drill'] }, 'Label circuits'] });
  const cl = r.body?.checklist;
  ok(r.status === 200 && cl?.items?.map((i) => (i.tools || []).join('+')).join(',') === 'stop,camera,', 'a saved checklist keeps each step’s tools (camera, stop), once each, and nothing else: ' + JSON.stringify(cl?.items));
  r = await dana('PATCH', '/checklists/' + cl.id, { items: cl.items.map((i) => ({ id: i.id, text: i.text, tools: i.text === 'Label circuits' ? ['camera'] : i.tools })) });
  ok(r.body?.checklist?.items?.find((i) => i.text === 'Label circuits')?.tools?.join() === 'camera', 'editing it can add a tool to a step');

  // A service with that checklist; a job made with it, and one it's added to after.
  const svc = (await dana('POST', '/services', { name: 'Panel upgrade', lines: [], checklistId: cl.id })).body?.service;
  ok(!!svc?.id, '(setup) a service that uses the checklist');
  const job = (await dana('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { [tp.primary]: 'Ruiz house' } })).body;
  r = await dana('POST', `/records/${job.id}/services/${svc.id}`);
  ok(r.status === 200, 'the service goes on the job: ' + r.status + ' ' + JSON.stringify(r.body?.error || ''));
  const items = async () => ((await dana('GET', `/projects/${p.id}/records`)).body.find((x) => x.id === job.id)?.values[checkF]?.items || []);
  let its = await items();
  const step = (txt) => its.find((i) => i.text === txt);
  ok(step('Kill power')?.tools?.join() === 'stop' && step('Photo the panel')?.tools?.join() === 'camera' && step('Label circuits')?.tools?.join() === 'camera', 'its steps come onto the job with their tools: ' + JSON.stringify(its.map((i) => [i.text, i.tools])));

  // Saving the job's checklist can't add or drop tools.
  r = await dana('PATCH', `/records/${job.id}`, { values: { [checkF]: { items: its.map((i) => ({ id: i.id, text: i.text, done: i.done, tools: i.text === 'Kill power' ? [] : ['stop'] })) } } });
  its = await items();
  ok(step('Kill power')?.tools?.join() === 'stop' && step('Photo the panel')?.tools?.join() === 'camera', 'a step’s tools are the server’s: saving the checklist can’t change them');

  // The hard stop: nothing after it can be ticked until it is; then it can.
  const tick = (txt) => dana('POST', `/records/${job.id}/checklist/${checkF}`, { op: 'tick', itemId: step(txt).id });
  // The same rule on a whole-list save (PATCH, the public API, agents): one rule on every path.
  r = await dana('PATCH', `/records/${job.id}`, { values: { [checkF]: { items: its.map((i) => ({ id: i.id, text: i.text, done: i.done || i.text === 'Photo the panel' })) } } });
  its = await items();
  ok(r.status === 409 && r.body?.error === 'Finish “Kill power” first: it’s a hard stop.' && !step('Photo the panel')?.done, 'a step after an unticked hard stop can’t be ticked by PATCH either: ' + r.status + ' ' + JSON.stringify(r.body?.error || ''));
  r = await tick('Photo the panel');
  ok(r.status === 409 && /Kill power/.test(r.body?.error || ''), 'a step after an unticked hard stop can’t be ticked, and says which: ' + r.status + ' ' + JSON.stringify(r.body?.error || ''));
  r = await tick('Kill power');
  ok(r.status === 200, 'the hard stop itself can be ticked');
  its = await items();
  r = await tick('Photo the panel');
  ok(r.status === 200, 'then the steps after it can');

  // A job made with the service (POST /jobs, on a list with no flow) brings the tools too.
  r = await dana('POST', '/jobs', { list: { projectId: p.id, typeId: tp.id }, serviceIds: [svc.id], values: { [tp.primary]: 'Ng house' } });
  const id2 = r.body?.record?.id || r.body?.id || r.body?.job?.id;
  const its2 = (await dana('GET', `/projects/${p.id}/records`)).body.find((x) => x.id === id2)?.values[checkF]?.items || [];
  ok(its2.find((i) => i.text === 'Kill power')?.tools?.join() === 'stop' && its2.find((i) => i.text === 'Photo the panel')?.tools?.join() === 'camera', 'a job made with the service gets the tools too: ' + r.status + ' ' + JSON.stringify(its2.map((i) => [i.text, i.tools])));

  // Docs (the owner, 2026-12-02: "add docs as well, so the admin can upload a doc that users may use on a task"): a step
  // can carry the team's files; anything that isn't one of the team's files is dropped; they ride onto a job with the step.
  const dir = (await dana('POST', '/dirs', { name: 'Checklist docs' })).body;
  const up = await fetch(B + '/api/upload?' + new URLSearchParams({ name: 'Panel spec.pdf', type: 'application/pdf', dirId: dir.id || dir.dir?.id || '' }), { method: 'PUT', headers: { authorization: 'Bearer ' + r0.body.token }, body: 'pdf bytes' });
  const file = await up.json();
  ok(up.ok && !!file.id, '(setup) a file uploaded into Checklist docs');
  r = await dana('POST', '/checklists', { name: 'With docs', items: [{ text: 'Read the spec', tools: ['doc'], docs: [{ id: file.id }, { id: 'nope' }] }, { text: 'No doc', tools: ['doc'] }] });
  const dl = r.body?.checklist;
  const rd = dl?.items?.find((i) => i.text === 'Read the spec'), nd = dl?.items?.find((i) => i.text === 'No doc');
  ok(r.status === 200 && rd?.tools?.join() === 'doc' && rd?.docs?.length === 1 && rd.docs[0].id === file.id && rd.docs[0].name === 'Panel spec.pdf' && !(nd?.tools || []).includes('doc'), 'a step keeps the team’s files as docs (with their names); a file that isn’t theirs is dropped, and “doc” with no file goes: ' + JSON.stringify(dl?.items));
  const svc2 = (await dana('POST', '/services', { name: 'Spec read', lines: [], checklistId: dl.id })).body?.service;
  r = await dana('POST', '/jobs', { list: { projectId: p.id, typeId: tp.id }, serviceIds: [svc2.id], values: { [tp.primary]: 'Doc house' } });
  const id3 = r.body?.record?.id || r.body?.id || r.body?.job?.id;
  const its3 = (await dana('GET', `/projects/${p.id}/records`)).body.find((x) => x.id === id3)?.values[checkF]?.items || [];
  ok(its3.find((i) => i.text === 'Read the spec')?.docs?.[0]?.id === file.id, 'the doc rides onto a job with its step: ' + JSON.stringify(its3.map((i) => [i.text, i.tools, i.docs])));

  // A doc from Kloomie itself (the owner, 2026-12-02: "allow internal docs from the platform as well as from your
  // device"): one of the team's written docs can be a step's doc too, named by its title.
  const wdoc = (await dana('POST', '/items', { type: 'text', text: ['# Lockout procedure', 'Tag it, test it.'].join(String.fromCharCode(10)), doc: true, dirId: dir.id || dir.dir?.id })).body;
  ok(!!wdoc?.id, '(setup) a written doc in Kloomie');
  r = await dana('POST', '/checklists', { name: 'Internal doc', items: [{ text: 'Follow lockout', tools: ['doc'], docs: [{ id: wdoc.id }, { id: file.id }] }] });
  const idoc = r.body?.checklist?.items?.[0]?.docs || [];
  ok(r.status === 200 && idoc.length === 2 && idoc[0].id === wdoc.id && idoc[0].kind === 'doc' && /Lockout procedure/.test(idoc[0].name) && idoc[1].kind === 'file', 'a written doc and a file can both be a step’s docs, each with its kind and name: ' + JSON.stringify(idoc));

  // When it's done (the owner, 2026-12-02: "options to turn on if sign off / acknowledgement is needed after this
  // checklist is complete, and a spot to add the before-you-leave reminders, or any reminders and tips"): a checklist
  // keeps signoff { on, who: customer | crew } and reminders (short lines, each once, up to 20).
  r = await dana('POST', '/checklists', { name: 'Finish well', items: ['Do it'], signoff: { on: true, who: 'crew', junk: 1 }, reminders: ['Sweep up', ' ', 'Sweep up', 'Photos before you go', 42] });
  const fw = r.body?.checklist;
  ok(r.status === 200 && fw?.signoff?.on === true && fw.signoff.who === 'crew' && !('junk' in fw.signoff) && fw.reminders?.join('|') === 'Sweep up|Photos before you go|42', 'a checklist keeps its sign-off (on, who) and its reminders, cleaned: ' + JSON.stringify([fw?.signoff, fw?.reminders]));
  r = await dana('PATCH', '/checklists/' + fw.id, { signoff: { on: true, who: 'nobody' } });
  ok(r.body?.checklist?.signoff?.who === 'customer', 'who signs is customer or crew; anything else is customer');
  r = await dana('PATCH', '/checklists/' + fw.id, { signoff: { on: false }, reminders: [] });
  ok(!r.body?.checklist?.signoff?.on && !(r.body?.checklist?.reminders || []).length, 'both can be turned off again');

  // Where it belongs (the owner, 2026-12-02: "add service, add category or some sub"): a checklist keeps a category and
  // a sub-category (short words); a sub needs a category; both can be cleared.
  r = await dana('POST', '/checklists', { name: 'Sorted', items: ['One'], category: '  Electrical  ', sub: 'Panels' });
  ok(r.body?.checklist?.category === 'Electrical' && r.body.checklist.sub === 'Panels', 'a checklist keeps its category and sub-category: ' + JSON.stringify([r.body?.checklist?.category, r.body?.checklist?.sub]));
  const sorted = r.body.checklist;
  r = await dana('PATCH', '/checklists/' + sorted.id, { category: '', sub: 'Orphan' });
  ok(!r.body?.checklist?.category && !r.body?.checklist?.sub, 'no category, no sub-category');
} catch (e) {
  ok(false, 'threw: ' + (e.stack || e));
} finally {
  srv.kill();
  if (fails) console.log(srv.log.slice(-2000));
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
  process.exit(fails ? 1 : 0);
}
