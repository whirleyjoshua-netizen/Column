// Forms in chat, step 2 (docs/forms/PLAN.md): photo, signature, contact and stock fields, and two more things sending
// can do: take stock for a job (used) and move stock between places.
//
// A photo or a signature is a file the sender uploads first (?form=1), into the same chat as the card. It's kept out of
// the feed while it waits and once it's on the card, so whoever sees that chat sees it on the card and nobody else can.
// A form takes only the sender's own waiting image files from that chat, each once. Deleting the card deletes them;
// ones never sent are cleared after a while. Using and moving stock run Inventory's own request as the sender, so
// its rules hold (not more than is there, equipment goes one by one). A contact field needs Contacts, like Contacts.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/forms2';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5562, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1', FORM_PENDING_MS: '2500' }, stdio: ['ignore', 'pipe', 'pipe'] });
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
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Forms2 ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const ricoTok = r.body.token, rico = call(ricoTok), ricoUp = upload(ricoTok);
  let st = (await rico('GET', '/state')).body;
  r = await call()('POST', '/auth', { mode: 'join', workspace: 'Forms2 ' + t, code: st.workspace.inviteCode, name: 'Mo Lane', email: `mo${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  const moTok = r.body.token, mo = call(moTok), moUp = upload(moTok);
  r = await call()('POST', '/auth', { mode: 'join', workspace: 'Forms2 ' + t, code: st.workspace.inviteCode, name: 'Sam Reed', email: `sam${t}@t.test`, password: 'longenough4', device: 'Mac', deviceId: 'd4' });
  const sam = call(r.body.token);
  st = (await rico('GET', '/state')).body;
  const moId = st.workspace.members.find((m) => m.name === 'Mo Lane').id;
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true, inventory: true, contacts: true } });
  const crew = (await rico('POST', '/channels', { name: 'crew', memberIds: [moId] })).body.channels.find((x) => x.name === 'crew');

  // ---------- photos and a signature ----------
  r = await rico('POST', '/forms', { name: 'Site photos', cmd: 'sitephotos', icon: '📷', action: { kind: 'save' }, fields: [{ label: 'Photos', type: 'photo', required: true }, { label: 'Signed', type: 'signature' }] });
  const ph = r.body;
  ok(r.status === 200 && ph.fields.map((f) => f.type).join() === 'photo,signature', 'a form with a photo field and a signature field');
  const P = Object.fromEntries(ph.fields.map((f) => [f.label, f.id]));

  const a1 = (await moUp('front.png', { type: 'image/png', form: '1' })).body;
  const a2 = (await moUp('back.png', { type: 'image/png', form: '1' })).body;
  const sig = (await moUp('Signature.png', { type: 'image/png', form: '1' })).body;
  ok(a1?.formOf === 'pending' && a1.type === 'file', 'a photo for a form is uploaded first, waiting for its form');
  const inCrew = (await moUp('crew.png', { type: 'image/png', form: '1', channelId: crew.id })).body;
  const ricos = (await ricoUp('rico.png', { type: 'image/png', form: '1' })).body;
  const notImg = (await moUp('notes.txt', { type: 'text/plain', form: '1' }, Buffer.from('hello'))).body;
  const plain = (await moUp('plain.png', { type: 'image/png' })).body;

  ok((await mo('POST', `/forms/${ph.id}/send`, { answers: { [P.Photos]: [] } })).status === 400, 'a needed photo can’t be left out');
  ok((await mo('POST', `/forms/${ph.id}/send`, { answers: { [P.Photos]: [ricos.id] } })).status === 400, 'Mo can’t put Rico’s photo on his form');
  ok((await mo('POST', `/forms/${ph.id}/send`, { answers: { [P.Photos]: [notImg?.id] } })).status === 400, 'a photo is an image');
  ok((await mo('POST', `/forms/${ph.id}/send`, { answers: { [P.Photos]: [plain.id] } })).status === 400, 'only a file uploaded for a form (not one already in the chat)');
  ok((await mo('POST', `/forms/${ph.id}/send`, { answers: { [P.Photos]: [inCrew.id] } })).status === 400, 'a photo uploaded in #crew can’t go on a card in #general');
  r = await mo('POST', `/forms/${ph.id}/send`, { answers: { [P.Photos]: [a1.id, a2.id], [P.Signed]: sig.id } });
  const card = r.body.item;
  const ans = (c, l) => c.form.answers.find((a) => a.label === l);
  ok(r.status === 200 && ans(card, 'Photos').show === '2 photos' && ans(card, 'Photos').value.join() === [a1.id, a2.id].join() && ans(card, 'Signed').show === 'Signed by Mo Lane', 'sent: the card has the two photos and Mo’s signature');
  st = (await sam('GET', '/state')).body;
  const f1 = st.items.find((x) => x.id === a1.id);
  ok(f1 && f1.formOf === card.id && st.items.find((x) => x.id === sig.id)?.formOf === card.id, 'the photos belong to the card now, and Sam (in the chat) gets them');
  ok((await mo('POST', `/forms/${ph.id}/send`, { answers: { [P.Photos]: [a1.id] } })).status === 400, 'a photo goes on one card only');
  const crewCard = (await mo('POST', `/forms/${ph.id}/send`, { answers: { [P.Photos]: [inCrew.id] }, channelId: crew.id })).body.item;
  ok(crewCard?.channelId === crew.id, 'the #crew photo goes on a card in #crew');
  ok(!(await sam('GET', '/state')).body.items.some((x) => x.id === inCrew.id), 'and Sam, not in #crew, doesn’t get that photo');

  // The card gone: its photos go with it.
  ok((await mo('DELETE', '/items/' + card.id)).status === 200, 'Mo deletes the card');
  st = (await rico('GET', '/state')).body;
  ok(![a1.id, a2.id, sig.id].some((id) => st.items.some((x) => x.id === id)), 'its photos and signature went with it');
  // One never sent is cleared after a while (FORM_PENDING_MS here).
  const stale = (await moUp('stale.png', { type: 'image/png', form: '1' })).body;
  await sleep(3000);
  await moUp('fresh.png', { type: 'image/png', form: '1' });
  ok(!(await rico('GET', '/state')).body.items.some((x) => x.id === stale.id), 'a photo never sent with a form is cleared');

  // ---------- a contact ----------
  const ana = (await rico('POST', '/contacts', { name: 'Ana Burns', email: 'ana@x.test' })).body;
  const anaId = ana.id || ana.contact?.id;
  r = await rico('POST', '/forms', { name: 'Site visit', cmd: 'sitevisit', action: { kind: 'save' }, fields: [{ label: 'Customer', type: 'contact', required: true }, { label: 'Notes', type: 'long' }] });
  const sv = r.body;
  ok(r.status === 200, 'a form with a contact field');
  r = await rico('GET', '/forms/pick?kind=contact&q=ana');
  ok(r.status === 200 && r.body.options.some((o) => o.id === anaId && o.label === 'Ana Burns'), 'the contact picker finds Ana');
  ok((await mo('GET', '/forms/pick?kind=contact')).status === 403, 'members don’t get Contacts here unless the team gives it to them');
  ok((await mo('POST', `/forms/${sv.id}/send`, { answers: { [sv.fields[0].id]: anaId } })).status === 403, 'nor can they name a contact');
  await rico('PATCH', '/workspace', { memberAccess: { contacts: true } });
  r = await mo('POST', `/forms/${sv.id}/send`, { answers: { [sv.fields[0].id]: anaId, [sv.fields[1].id]: 'Measured the windows' } });
  ok(r.status === 200 && ans(r.body.item, 'Customer').show === 'Ana Burns' && ans(r.body.item, 'Customer').value === anaId, 'with Contacts given, Mo names Ana');
  ok((await mo('POST', `/forms/${sv.id}/send`, { answers: { [sv.fields[0].id]: 'nope1234' } })).status === 404, 'a contact that isn’t there');

  // ---------- stock: used on a job, moved ----------
  const towels = (await rico('POST', '/inventory/items', { name: 'Shop towels', onHand: 40 })).body;
  const drill = (await rico('POST', '/inventory/items', { name: 'Drill', track: 'units', onHand: 1 })).body;
  let inv = (await rico('GET', '/inventory')).body;
  const main = inv.places[0];
  const truck = (await rico('POST', '/inventory/places', { name: 'Truck 1', kind: 'vehicle' })).body;
  const p = (await rico('POST', '/projects', { template: 'trades', trades: ['hvac'] })).body;
  const job = (await rico('POST', `/projects/${p.id}/records`, { typeId: p.types[0].id, values: { job: 'Deck wash' } })).body;

  ok((await rico('POST', '/forms', { name: 'x', cmd: 'usedx', action: { kind: 'use' }, fields: [{ label: 'From', type: 'place' }] })).status === 400, 'using stock needs a stock field');
  ok((await rico('POST', '/forms', { name: 'x', cmd: 'usedy', action: { kind: 'use' }, fields: [{ label: 'Item', type: 'stock' }] })).status === 400, 'and a place it came from');
  ok((await rico('POST', '/forms', { name: 'x', cmd: 'movex', action: { kind: 'move' }, fields: [{ label: 'Item', type: 'stock' }, { label: 'From', type: 'place' }] })).status === 400, 'moving stock needs two places');
  r = await rico('POST', '/forms', { name: 'Materials used', cmd: 'used', icon: '🧻', action: { kind: 'use' }, fields: [{ label: 'Item', type: 'stock', required: true }, { label: 'From', type: 'place', required: true }, { label: 'Job', type: 'job' }, { label: 'Note', type: 'text' }] });
  const used = r.body;
  ok(r.status === 200, 'a Materials used form');
  const U = Object.fromEntries(used.fields.map((f) => [f.label, f.id]));
  r = await mo('GET', '/forms/pick?kind=stock&q=tow');
  ok(r.status === 200 && r.body.options.length === 1 && r.body.options[0].id === towels.id && r.body.options[0].unit !== undefined, 'the stock picker lists Shop towels (not the drill, which goes one by one)');
  ok((await mo('POST', `/forms/${used.id}/send`, { answers: { [U.Item]: { itemId: towels.id, qty: 0 }, [U.From]: main.id } })).status === 400, 'how many is more than 0');
  ok((await mo('POST', `/forms/${used.id}/send`, { answers: { [U.Item]: { itemId: drill.id, qty: 1 }, [U.From]: main.id } })).status === 400, 'equipment isn’t taken as stock');
  r = await mo('POST', `/forms/${used.id}/send`, { answers: { [U.Item]: { itemId: towels.id, qty: 50 }, [U.From]: main.id } });
  ok(r.status === 400 && /Only 40/.test(r.body.error), 'not more than is there: Inventory’s own rule (' + r.body?.error + ')');
  r = await mo('POST', `/forms/${used.id}/send`, { answers: { [U.Item]: { itemId: towels.id, qty: 5 }, [U.From]: main.id, [U.Job]: job.id, [U.Note]: 'wiped the deck' } });
  ok(r.status === 200 && ans(r.body.item, 'Item').show === '5 × Shop towels' && /5 Shop towels used from Main/i.test(r.body.item.form.result.text) && /Deck wash/.test(r.body.item.form.result.text), 'Mo sends it: “5 Shop towels used from …, for Deck wash” (' + r.body?.item?.form?.result?.text + ')');
  inv = (await rico('GET', '/inventory/items/' + towels.id)).body;
  const mv = (await rico('GET', `/inventory/moves?item=${towels.id}`)).body[0];
  ok((inv.item || inv).onHand === 35 && mv.kind === 'use' && mv.jobId === job.id && mv.by === 'Mo Lane', 'really taken: 35 left, a use on Deck wash by Mo');

  r = await rico('POST', '/forms', { name: 'Restock truck', cmd: 'restock', action: { kind: 'move' }, fields: [{ label: 'Item', type: 'stock', required: true }, { label: 'From', type: 'place', required: true }, { label: 'To', type: 'place', required: true }] });
  const rs = r.body;
  const R = Object.fromEntries(rs.fields.map((f) => [f.label, f.id]));
  ok((await mo('POST', `/forms/${rs.id}/send`, { answers: { [R.Item]: { itemId: towels.id, qty: 3 }, [R.From]: main.id, [R.To]: main.id } })).status === 400, 'not to the same place');
  r = await mo('POST', `/forms/${rs.id}/send`, { answers: { [R.Item]: { itemId: towels.id, qty: 3 }, [R.From]: main.id, [R.To]: truck.id } });
  ok(r.status === 200 && /3 Shop towels moved from .* to Truck 1/.test(r.body.item.form.result.text), 'Mo moves 3 to Truck 1 (' + r.body?.item?.form?.result?.text + ')');
  inv = (await rico('GET', '/inventory/items/' + towels.id)).body;
  const stock = (inv.item || inv).stock;
  ok(stock[main.id] === 32 && stock[truck.id] === 3, 'really moved: 32 at Main, 3 in the truck');
  st = (await rico('GET', '/state')).body;
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, inventory: false } });
  ok((await mo('POST', `/forms/${rs.id}/send`, { answers: { [R.Item]: { itemId: towels.id, qty: 1 }, [R.From]: main.id, [R.To]: truck.id } })).status === 403, 'with Inventory off, it’s refused');
} catch (e) {
  console.log('FAIL threw: ' + e.stack);
  fails++;
} finally {
  srv.kill();
  if (fails) console.log(srv.log.split('\n').filter((l) => /error|Error/.test(l)).slice(-15).join('\n'));
}
console.log(fails ? `${fails} failed` : 'All passed.');
process.exit(fails ? 1 : 0);
