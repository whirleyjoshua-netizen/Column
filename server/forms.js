// Forms in chat (docs/forms/PLAN.md): a team's own /commands. Owners and admins make a form: its name, its command
// (/inventorycheckout), its fields and what sending it does. Anyone on the team (or only owners and admins, if the
// form says so) sends it in a chat or a stack, and it's posted there as a message carrying its answers, so whoever sees
// that chat sees them and nobody else does: the responses list is those messages, read with the reader's visibility.
//
// What a form does when it's sent is never a copy of another tool's state. Checking equipment out or bringing it back
// is Inventory's own request, and making a task is Tasks' own, run as the sender (replayAs), so every rule they have
// holds here too: it can't go out twice, a tool switched off stays off, a rule that needs an OK waits for one, and the
// work history and the automations they set off are theirs. If the action is refused, nothing is posted.
//
// Answers are copied onto the message with their labels when sent, so changing or deleting the form later never
// changes what was sent.
//
// Step 2: a photo or a signature is an image file the sender uploads first (PUT /api/upload?form=1), into the chat the
// card goes to. It waits (formOf: 'pending'), kept out of the feed, and once sent it's the card's (formOf: card id):
// seen by whoever sees that chat, on the card, and deleted with it. One never sent is cleared after PENDING_MS. A form
// takes only the sender's own waiting image files from the same chat, each once. Stock used on a job and stock moved
// between places are Inventory's own moves, as the sender. A contact needs Contacts, as Contacts does.
import crypto from 'node:crypto';
//
// Step 5: a public link (/f/<key>) for people outside the team. Owners and admins turn it on for a form and pick the
// chat its answers go to; they can turn it off or make a new link, and the old one stops working. Only fields someone
// outside can fill in are on the page (PUBLIC_TYPES), and only forms that keep the answers or make a task can be
// public: nothing from outside moves stock or money. A card sent through it is from that person (form.from), posted
// as whoever turned the link on, whose task it makes. Bots: a hidden field and a time check; limits per address and
// per day. What they type goes into the page as text, and the page runs no script.
const FORMS_MAX = 50, FIELDS_MAX = 30, OPTIONS_MAX = 30, SENDS_A_MINUTE = 60, PHOTOS_MAX = 10;
const PENDING_MS = Number(process.env.FORM_PENDING_MS) || 24 * 3600_000;
export const FIELD_TYPES = ['text', 'long', 'number', 'date', 'yesno', 'choice', 'member', 'job', 'equipment', 'place', 'photo', 'signature', 'contact', 'stock'];
export const ACTIONS = ['save', 'checkout', 'return', 'task', 'use', 'move', 'money', 'timeoff', 'stage', 'request'];
// The app's own slash commands (client/app.js slashCommands) and the words kept for forms themselves. A form can't take
// one: tests/forms.mjs checks every command the app has is here.
export const RESERVED = new Set(['task', 'day', 'todo', 'saved', 'preset', 'bundle', 'doc', 'vault', 'sealed', 'secret', 'spent', 'expense', 'income', 'earned', 'bill', 'budget', 'finance', 'money',
  'contact', 'contacts', 'campaign', 'job', 'jobs', 'projects', 'boards', 'meeting', 'record', 'sidekick', 'ask', 'plan', 'proof', 'coi', 'insurance', 'whiteboard', 'wb', 'card', 'map', 'miles', 'mileage', 'drove',
  'sign', 'signature', 'email', 'folders', 'request', 'form', 'forms', 'help']);
const CMD = /^[a-z][a-z0-9]{1,29}$/;

export function formsModule({ db, save, broadcast, rid, cleanText, readJson, send, isAdmin, isDay, replayAs, addItem, baseItem, validStack, validChannel, chatOff = () => false, canSeeItem, recordAt, recordName, inventoryOk = () => false, automate = () => {}, audience = () => 'team', contactOk = () => false, contactIn = () => null, dropItem = () => {}, publicItem = (x) => x, today = () => new Date().toISOString().slice(0, 10),
  escHtml = (t) => String(t), clientIp = () => '?', publicUrl = '', offline = () => false }) {
  db.forms ||= {};
  const err = (msg, status = 400) => Object.assign(new Error(msg), { status });
  const formsOf = (wsId) => Object.values(db.forms).filter((x) => x.wsId === wsId).sort((a, b) => a.createdAt - b.createdAt);
  const formIn = (ws, id) => { const x = id && db.forms[id]; return x && x.wsId === ws.id ? x : null; };
  // The link's key and address only for owners and admins.
  const publicForm = (x, admin = false) => {
    const { wsId, ...rest } = x;
    if (rest.public) rest.public = admin ? { ...rest.public, url: `${publicUrl}/f/${rest.public.key}` } : { on: !!rest.public.on };
    return rest;
  };
  const news = (wsId) => broadcast(wsId, { type: 'forms' });
  const sent = new Map(); // memberId -> when they sent a form in the last minute
  function tooMany(auth) {
    const now = Date.now();
    const list = (sent.get(auth.memberId) || []).filter((x) => now - x < 60_000);
    if (list.length >= SENDS_A_MINUTE) return true;
    list.push(now);
    sent.set(auth.memberId, list);
    if (sent.size > 5000) for (const [k, v] of sent) if (!v.some((x) => now - x < 60_000)) sent.delete(k);
    return false;
  }

  // ---------- making a form ----------
  function cleanFields(list) {
    if (!Array.isArray(list) || !list.length) throw err('Give the form at least one field.');
    if (list.length > FIELDS_MAX) throw err(`A form can have ${FIELDS_MAX} fields at most.`);
    const seen = new Set(), ids = new Set();
    return list.map((f) => {
      const label = cleanText(f?.label, 80);
      if (!label) throw err('Every field needs a name.');
      if (seen.has(label.toLowerCase())) throw err(`Two fields are called “${label}”. Give each its own name.`);
      seen.add(label.toLowerCase());
      const type = FIELD_TYPES.includes(f.type) ? f.type : null;
      if (!type) throw err(`Pick what kind of answer “${label}” takes.`);
      let id = /^[\w-]{4,24}$/.test(String(f.id || '')) ? String(f.id) : rid(8);
      if (ids.has(id)) id = rid(8);
      ids.add(id);
      const out = { id, label, type, required: !!f.required };
      const hint = cleanText(f.hint, 120);
      if (hint) out.hint = hint;
      if (type === 'choice') {
        const opts = [...new Set((Array.isArray(f.options) ? f.options : []).map((o) => cleanText(o, 60)).filter(Boolean))].slice(0, OPTIONS_MAX);
        if (!opts.length) throw err(`“${label}” needs its choices.`);
        out.options = opts;
      }
      return out;
    });
  }
  function cleanAction(a, fields) {
    const kind = ACTIONS.includes(a?.kind) ? a.kind : 'save';
    const has = (t) => fields.some((f) => f.type === t);
    if ((kind === 'checkout' || kind === 'return') && !has('equipment')) throw err('To check equipment out or bring it back, the form needs an equipment field.');
    if (kind === 'return' && !has('place')) throw err('To bring equipment back, the form needs a field for where it goes (a place).');
    if ((kind === 'use' || kind === 'move') && !has('stock')) throw err('To use or move stock, the form needs a stock field (an item and how many).');
    if (kind === 'use' && !has('place')) throw err('To use stock, the form needs a place field for where it came from.');
    if (kind === 'move' && fields.filter((f) => f.type === 'place').length < 2) throw err('To move stock, the form needs two place fields: where from, then where to.');
    if (kind === 'money' && !has('number')) throw err('To log money, the form needs a number field for how much.');
    if (kind === 'timeoff' && !has('date')) throw err('To ask for time off, the form needs a date field (the first day; a second date field is the last).');
    if (kind === 'stage' && !has('job')) throw err('To move a job, the form needs a job field.');
    if (kind === 'request' && !has('stock')) throw err('To ask Inventory for something, the form needs a stock field (an item and how many).');
    const out = { kind };
    if (kind === 'task') out.text = cleanText(a.text, 300) || `{${fields[0].label}}`;
    if (kind === 'money') { const c = cleanText(a.category, 40); if (c) out.category = c; }
    if (kind === 'stage') { out.to = cleanText(a.to, 60); if (!out.to) throw err('Say which stage the job moves to (like Done).'); }
    return out;
  }
  function apply(ws, x, body, fresh) {
    if (fresh || body.name !== undefined) { x.name = cleanText(body.name, 60); if (!x.name) throw err('Name the form.'); }
    if (fresh || body.cmd !== undefined) {
      const cmd = String(body.cmd ?? '').trim().replace(/^\//, '').toLowerCase();
      if (!CMD.test(cmd)) throw err('A command is 2 to 30 letters and digits, starting with a letter (like inventorycheckout).');
      if (RESERVED.has(cmd)) throw err(`/${cmd} is one of Kloomie’s own commands. Pick another.`);
      if (formsOf(ws.id).some((y) => y.id !== x.id && y.cmd === cmd)) throw err(`The team already has /${cmd}.`, 409);
      x.cmd = cmd;
    }
    if (fresh || body.icon !== undefined) x.icon = cleanText(body.icon, 8) || '📋';
    if (fresh || body.who !== undefined) x.who = body.who === 'admins' ? 'admins' : 'all';
    if (fresh || body.fields !== undefined) x.fields = cleanFields(body.fields);
    if (fresh || body.action !== undefined || body.fields !== undefined) x.action = cleanAction(body.action !== undefined ? body.action : x.action, x.fields);
    if (fresh || body.about !== undefined) x.about = cleanText(body.about, 200);
    if (x.public?.on) publicOk(x);
  }
  const PUBLIC_TYPES = ['text', 'long', 'number', 'date', 'yesno', 'choice'];
  const TYPE_NAME = { member: 'teammate', job: 'job', equipment: 'equipment', place: 'place', contact: 'contact', stock: 'stock', photo: 'photo', signature: 'signature' };
  function publicOk(x) {
    if (!['save', 'task'].includes(x.action.kind)) throw err('A form on a public link can only keep the answers or make a task, so nothing from outside touches stock, money or jobs.');
    const f = x.fields.find((y) => y.required && !PUBLIC_TYPES.includes(y.type));
    if (f) throw err(`“${f.label}” is a ${TYPE_NAME[f.type] || f.type} field, which people outside the team can’t fill in. Make it not needed, or take it off, to put the form on a link.`);
  }

  // ---------- the answers ----------
  const dayShow = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const unitIn = (ws, id) => { const u = id && db.invUnits?.[id]; return u && u.wsId === ws.id && u.status !== 'lost' && u.status !== 'retired' ? u : null; };
  const placeIn = (ws, id) => { const pl = id && db.invPlaces?.[id]; return pl && pl.wsId === ws.id && !pl.archived ? pl : null; };
  // A photo or signature the sender uploaded for this form, in the chat the card goes to, not on a card yet.
  function waiting(ws, auth, id, where) {
    const it = typeof id === 'string' && db.items[id];
    return it && it.wsId === ws.id && it.type === 'file' && it.memberId === auth.memberId && it.formOf === 'pending' && /^image\//.test(it.mime || '')
      && (it.stackId || null) === (where.stackId || null) && (it.channelId || null) === (where.channelId || null) && !it.dirId ? it : null;
  }
  const stockItem = (ws, id) => { const x = typeof id === 'string' && db.invItems?.[id]; return x && x.wsId === ws.id && !x.archived ? x : null; };
  function answer(ws, auth, f, raw, where) {
    const empty = raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && !raw.length);
    if (empty) {
      if (f.required) throw err(`“${f.label}” is needed.`);
      return null;
    }
    const v = (value, show) => ({ id: f.id, label: f.label, type: f.type, value, show });
    switch (f.type) {
      case 'text': { const s = cleanText(raw, 2000); if (!s && f.required) throw err(`“${f.label}” is needed.`); return s ? v(s, s) : null; }
      case 'long': { const s = String(raw).replace(/\r\n?/g, '\n').trim().slice(0, 5000); if (!s && f.required) throw err(`“${f.label}” is needed.`); return s ? v(s, s) : null; }
      case 'number': {
        const n = Number(String(raw).replace(/[,\s$]/g, ''));
        if (!Number.isFinite(n) || Math.abs(n) > 1e12) throw err(`“${f.label}” takes a number.`);
        return v(n, n.toLocaleString('en-US', { maximumFractionDigits: 4 }));
      }
      case 'date': if (!isDay(String(raw))) throw err(`“${f.label}” takes a date.`); return v(String(raw), dayShow(String(raw)));
      case 'yesno': { const b = raw === true || raw === 'yes' || raw === 'true'; return v(b, b ? 'Yes' : 'No'); }
      case 'choice': { const s = cleanText(raw, 60); if (!f.options.includes(s)) throw err(`“${f.label}” is one of: ${f.options.join(', ')}.`); return v(s, s); }
      case 'member': { const m = ws.members.find((x) => x.id === raw); if (!m) throw err(`“${f.label}”: they aren’t on the team.`); if (m.paused) throw err(`“${f.label}”: ${m.name} is paused on the team.`); return v(m.id, m.name); }
      case 'job': { const at = recordAt(String(raw), ws.id, auth.memberId); if (!at) throw err(`“${f.label}”: that job is gone, or you can’t see it.`, 404); return v(at.rec.id, recordName(at) || 'Untitled'); }
      case 'equipment': case 'place': {
        if (!inventoryOk(ws, auth)) throw err('Inventory is switched off for you, so this form’s equipment can’t be picked.', 403);
        const x = f.type === 'equipment' ? unitIn(ws, String(raw)) : placeIn(ws, String(raw));
        if (!x) throw err(`“${f.label}”: ${f.type === 'equipment' ? 'that equipment is gone' : 'that place is gone'}.`, 404);
        return v(x.id, x.name);
      }
      case 'photo': case 'signature': {
        const ids = [...new Set(Array.isArray(raw) ? raw : [raw])];
        if (f.type === 'signature' ? ids.length !== 1 : ids.length > PHOTOS_MAX) throw err(f.type === 'signature' ? `“${f.label}” takes one signature.` : `“${f.label}” takes up to ${PHOTOS_MAX} photos.`);
        const files = ids.map((id) => waiting(ws, auth, id, where));
        if (files.some((x) => !x)) throw err(`“${f.label}”: ${f.type === 'signature' ? 'sign again' : 'add the photos again'}, then send it.`);
        return f.type === 'signature' ? v(files[0].id, `Signed by ${auth.member}`) : v(files.map((x) => x.id), files.length === 1 ? '1 photo' : `${files.length} photos`);
      }
      case 'contact': {
        if (!contactOk(ws, auth)) throw err('Contacts is switched off for you, so this form’s contact can’t be picked.', 403);
        const c = contactIn(ws, String(raw));
        if (!c) throw err(`“${f.label}”: that contact is gone.`, 404);
        return v(c.id, c.name || c.email || 'A contact');
      }
      case 'stock': {
        if (!inventoryOk(ws, auth)) throw err('Inventory is switched off for you, so this form’s stock can’t be picked.', 403);
        const x = stockItem(ws, raw?.itemId);
        if (!x) throw err(`“${f.label}”: that item is gone.`, 404);
        if (x.track === 'units') throw err(`“${f.label}”: ${x.name} goes out one by one. Use an equipment field for it.`);
        const n = Number(raw.qty);
        if (!(n > 0 && n <= 1e6)) throw err(`“${f.label}”: say how many (more than 0).`);
        const q = Math.round(n * 1000) / 1000;
        return v({ itemId: x.id, qty: q }, `${q.toLocaleString('en-US')} × ${x.name}`);
      }
    }
    return null;
  }
  const first = (answers, type) => answers.find((a) => a.type === type) || null;
  const fill = (pattern, answers) => String(pattern || '').replace(/\{([^{}]{1,80})\}/g, (m, k) => { const a = answers.find((y) => y.label.toLowerCase() === k.trim().toLowerCase()); return a ? String(a.show) : ''; }).replace(/\s+/g, ' ').trim();

  // The action, through the tool's own request as the sender. Throws its refusal; { pending } when it waits for an OK.
  // auth.formHeld: the approval this request's action waits on (auth is this request's own), read by sendForm.
  async function act(ws, auth, method, path, body) {
    const r = await replayAs(ws, auth.memberId, null, { method, path, body });
    if (r.status === 202 && r.body?.pending) { auth.formHeld = r.body.approval?.id || null; return { pending: true, body: r.body }; }
    if (r.status >= 300) throw err(cleanText(r.body?.error, 300) || 'That couldn’t be done.', r.status);
    return { body: r.body };
  }
  async function runAction(ws, auth, x, answers) {
    const k = x.action.kind;
    const who = first(answers, 'member'), job = first(answers, 'job'), note = first(answers, 'long') || first(answers, 'text');
    if (k === 'checkout' || k === 'return') {
      const eq = first(answers, 'equipment');
      if (!eq) throw err('Pick the equipment.');
      if (k === 'checkout') {
        const r = await act(ws, auth, 'POST', `/api/inventory/units/${eq.value}/act`, { act: 'checkout', memberId: who?.value || auth.memberId, jobId: job?.value || undefined, note: note ? String(note.show).slice(0, 300) : '' });
        if (r.pending) return { kind: k, ok: false, pending: true, text: `Waiting for an OK to check out ${eq.show}.`, then: `${eq.show} is out with ${who?.show || auth.member}${job ? ', for ' + job.show : ''}.` };
        return { kind: k, ok: true, unitId: eq.value, text: `${eq.show} is out with ${who?.show || auth.member}${job ? ', for ' + job.show : ''}.` };
      }
      const pl = first(answers, 'place');
      if (!pl) throw err('Pick where it’s going.');
      const r = await act(ws, auth, 'POST', `/api/inventory/units/${eq.value}/act`, { act: 'return', placeId: pl.value, note: note ? String(note.show).slice(0, 300) : '' });
      if (r.pending) return { kind: k, ok: false, pending: true, text: `Waiting for an OK to bring back ${eq.show}.`, then: `${eq.show} is back at ${pl.show}.` };
      return { kind: k, ok: true, unitId: eq.value, text: `${eq.show} is back at ${pl.show}.` };
    }
    if (k === 'task') {
      const text = fill(x.action.text, answers) || x.name;
      const due = first(answers, 'date');
      const r = await act(ws, auth, 'POST', '/api/tasks', { text, assigneeId: who?.value || auth.memberId, due: due?.value || null, ...(job ? { recordId: job.value } : {}) });
      if (r.pending) return { kind: k, ok: false, pending: true, text: 'Waiting for an OK to make the task.', then: `Task “${text}” for ${who?.show || auth.member}.` };
      return { kind: k, ok: true, taskId: r.body?.id || null, text: `Task “${text}” for ${who?.show || auth.member}${due ? ', due ' + due.show : ''}.` };
    }
    if (k === 'use' || k === 'move') {
      const sk = first(answers, 'stock'), places = answers.filter((a) => a.type === 'place');
      if (!sk) throw err('Pick the item and how many.');
      if (!places[0] || (k === 'move' && !places[1])) throw err(k === 'use' ? 'Pick where it came from.' : 'Pick where it’s moving from and to.');
      const name = String(sk.show).replace(/^[\d.,]+ × /, ''), n = sk.value.qty.toLocaleString('en-US');
      const r = await act(ws, auth, 'POST', '/api/inventory/moves', { kind: k, itemId: sk.value.itemId, qty: sk.value.qty, from: places[0].value, ...(k === 'move' ? { to: places[1].value } : { jobId: job?.value || undefined }), note: note ? String(note.show).slice(0, 300) : '' });
      if (r.pending) return { kind: k, ok: false, pending: true, text: `Waiting for an OK to ${k === 'use' ? 'take' : 'move'} ${n} ${name}.`, then: `${n} ${name} ${k === 'use' ? 'used' : 'moved'}.` };
      return { kind: k, ok: true, moveId: r.body?.id || null, text: k === 'use' ? `${n} ${name} used from ${places[0].show}${job ? ', for ' + job.show : ''}.` : `${n} ${name} moved from ${places[0].show} to ${places[1].show}.` };
    }
    // Step 4: Finance, time off, a job's stage, an Inventory request.
    if (k === 'money') {
      const amt = first(answers, 'number'), day = first(answers, 'date'), cat = x.action.category || '';
      const usd = '$' + Number(amt?.value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const r = await act(ws, auth, 'POST', '/api/money', { kind: 'out', amount: amt?.value, day: day?.value || today(ws.id), scope: 'business', category: cat, note: note ? String(note.show).slice(0, 200) : '', ...(job ? { jobs: [{ recordId: job.value }] } : {}) });
      const what = `${usd}${cat ? ' ' + cat : ''}`;
      if (r.pending) return { kind: k, ok: false, pending: true, text: `Waiting for an OK to log ${what} as company money.`, then: `${what} logged${job ? ' on ' + job.show : ''}.` };
      return { kind: k, ok: true, moneyId: r.body?.id || null, text: `${what} logged${job ? ' on ' + job.show : ''}.` };
    }
    if (k === 'timeoff') {
      const days = answers.filter((a) => a.type === 'date'), from = days[0], to = days[1] || days[0];
      if (!from) throw err('Pick the first day off.');
      const range = from.value === to.value ? from.show : `${from.show} to ${to.show}`;
      const r = await act(ws, auth, 'POST', '/api/availability/me/off', { from: from.value, to: to.value, note: note ? String(note.show).slice(0, 120) : '' });
      if (r.pending) return { kind: k, ok: false, pending: true, text: `Waiting for an OK: time off ${range}.`, then: `Time off ${range} is on ${auth.member}’s availability.` };
      return { kind: k, ok: true, text: `Time off ${range} is on ${auth.member}’s availability.` };
    }
    if (k === 'stage') {
      if (!job) throw err('Pick the job.');
      const at = recordAt(job.value, ws.id, auth.memberId);
      if (!at) throw err('That job is gone, or you can’t see it.', 404);
      const sf = (at.t?.fields || []).find((f) => f.type === 'select' && ['status', 'stage'].includes(f.key));
      const to = sf?.choices?.find((c) => c.label.toLowerCase() === x.action.to.toLowerCase());
      if (!to) throw err(`${job.show}’s board has no stage called “${x.action.to}”.`);
      const r = await act(ws, auth, 'PATCH', `/api/records/${at.rec.id}`, { values: { [sf.id]: to.id } });
      if (r.pending) return { kind: k, ok: false, pending: true, text: `Waiting for an OK to move ${job.show} to ${to.label}.`, then: `${job.show} is now ${to.label}.` };
      return { kind: k, ok: true, text: `${job.show} is now ${to.label}.` };
    }
    if (k === 'request') {
      const lines = answers.filter((a) => a.type === 'stock');
      const by = first(answers, 'date');
      const r = await act(ws, auth, 'POST', '/api/inventory/requests', { lines: lines.map((a) => ({ itemId: a.value.itemId, qty: a.value.qty })), jobId: job?.value || undefined, needBy: by?.value || undefined, note: note ? String(note.show).slice(0, 500) : '' });
      const list = lines.map((a) => String(a.show).replace(' × ', ' ')).join(', ');
      if (r.pending) return { kind: k, ok: false, pending: true, text: `Waiting for an OK to ask for ${list}.`, then: `Asked Inventory for ${list}.` };
      return { kind: k, ok: true, requestId: r.body?.id || null, text: `Request #${r.body?.number}: ${list}${job ? ', for ' + job.show : ''}${by ? ', by ' + by.show : ''}.` };
    }
    return { kind: 'save', ok: true, text: '' };
  }

  // Where it's posted: a reply in a thread, a stack, or a chat (#general when none is named). One the sender can see.
  function placeFor(ws, auth, b) {
    if (b.parentId) {
      const par = db.items[b.parentId];
      if (!par || par.wsId !== ws.id || par.type !== 'message' || par.parentId || !canSeeItem(auth, par)) throw err('That thread is gone.', 404);
      return { parentId: par.id, channelId: par.channelId || null, stackId: par.stackId || null };
    }
    if (b.stackId) {
      const s = validStack(ws, b.stackId, auth.memberId);
      if (!s) throw err('That stack is gone, or you can’t see it.', 404);
      return { stackId: s, channelId: null };
    }
    if (chatOff(ws, auth.memberId)) throw err('Your team’s owners and admins have turned Chat off for members.', 403);
    if (b.channelId) {
      const ch = validChannel(ws, b.channelId, auth.memberId);
      if (!ch) throw err('That chat is gone, or you aren’t in it.', 404);
      return { stackId: null, channelId: ch };
    }
    return { stackId: null, channelId: null };
  }
  const cardText = (x, answers, result, from = null) => [`${x.icon} ${x.name}`, from ? `From: ${[from.name, from.email, from.phone].filter(Boolean).join(' · ')} (public link)` : '', ...answers.map((a) => `${a.label}: ${a.show}`), result.text].filter(Boolean).join('\n');

  async function sendForm(ws, auth, x, b) {
    if (x.who === 'admins' && !isAdmin(auth)) throw err(`Only owners and admins can send /${x.cmd}.`, 403);
    if (tooMany(auth)) throw err('That’s a lot of forms in a minute. Wait a moment, then try again.', 429);
    sweep();
    const where = placeFor(ws, auth, b);
    const raw = b.answers && typeof b.answers === 'object' ? b.answers : {};
    const answers = x.fields.map((f) => answer(ws, auth, f, raw[f.id], where)).filter(Boolean);
    // Its photos are held for this send before the action (which waits on another request), so a second send can't
    // take them meanwhile; if the action is refused they wait again.
    const fileIds = answers.filter((a) => a.type === 'photo' || a.type === 'signature').flatMap((a) => (Array.isArray(a.value) ? a.value : [a.value]));
    if (new Set(fileIds).size !== fileIds.length) throw err('The same photo is on this form twice.');
    for (const id of fileIds) db.items[id].formOf = 'sending';
    let result;
    try { auth.formHeld = null; result = await runAction(ws, auth, x, answers); if (result.pending && auth.formHeld) result.approvalId = auth.formHeld; }
    catch (e) { for (const id of fileIds) if (db.items[id]?.formOf === 'sending') db.items[id].formOf = 'pending'; throw e; }
    const item = addItem(baseItem(auth, { type: 'message', text: cardText(x, answers, result), ...where, form: { id: x.id, name: x.name, icon: x.icon, cmd: x.cmd, answers, result } }));
    for (const id of fileIds) {
      if (!db.items[id]) continue;
      db.items[id].formOf = item.id;
      broadcast(ws.id, { type: 'item:update', item: publicItem(db.items[id]) });
    }
    if (fileIds.length) save();
    const job = first(answers, 'job');
    const at = job && recordAt(job.value, ws.id, auth.memberId);
    automate(ws.id, 'form.sent', {
      form: x.name, formId: x.id, who: auth.member, whoId: auth.memberId, text: answers.map((a) => `${a.label}: ${a.show}`).join('\n'),
      ...(at ? { record: at.rec, project: at.p, list: at.t, recordName: recordName(at) } : {}),
      // Sent in a chat not everyone sees: only an automation narrowed to this form, whose maker sees the message, hears it.
      private: audience(ws, item) !== 'team', seenBy: (memberId) => canSeeItem({ wsId: ws.id, memberId }, item),
    });
    return item;
  }

  // Bringing back what a sent checkout took out, from its card: Inventory's own request, as whoever taps it.
  async function bringBack(ws, auth, it, b) {
    const r = it.form?.result;
    if (r?.kind !== 'checkout' || !r.ok) throw err('Nothing went out with this form.');
    if (r.back) throw err('It’s already back.');
    const pl = placeIn(ws, String(b.placeId || ''));
    if (!pl) throw err('Pick where it’s going.');
    const out = await act(ws, auth, 'POST', `/api/inventory/units/${r.unitId}/act`, { act: 'return', placeId: pl.id });
    if (out.pending) throw err('Bringing it back waits for an OK from an owner or admin. Try again once it’s given.', 409);
    r.back = { by: auth.member, byId: auth.memberId, at: Date.now(), place: pl.name };
    it.text += `\nBrought back to ${pl.name} by ${auth.member}.`;
    save();
    broadcast(ws.id, { type: 'item:update', item: (({ wsId, ...rest }) => rest)(it) });
    return it;
  }

  // ---------- the pickers ----------
  function pick(ws, auth, kind, q) {
    const s = String(q || '').trim().toLowerCase();
    const hit = (...t) => !s || t.some((y) => String(y || '').toLowerCase().includes(s));
    if (kind === 'contact') {
      if (!contactOk(ws, auth)) throw err('Contacts is switched off for you.', 403);
      return Object.values(db.contacts || {}).filter((c) => c.wsId === ws.id && hit(c.name, c.email, c.company)).sort((a, b) => String(a.name).localeCompare(String(b.name))).slice(0, 50)
        .map((c) => ({ id: c.id, label: c.name || c.email, sub: [c.company, c.email].filter(Boolean).join(' · ') }));
    }
    if (kind === 'stock') {
      if (!inventoryOk(ws, auth)) throw err('Inventory is switched off for you.', 403);
      return Object.values(db.invItems || {}).filter((x) => x.wsId === ws.id && !x.archived && x.track !== 'units' && hit(x.name, x.sku))
        .sort((a, b) => String(a.name).localeCompare(String(b.name), 'en', { numeric: true })).slice(0, 50)
        .map((x) => ({ id: x.id, label: x.name, unit: x.unit || '', places: Object.entries(x.stock || {}).filter(([, n]) => n > 0).map(([id, n]) => ({ id, n, name: db.invPlaces?.[id]?.name || '' })) }));
    }
    if (kind === 'member') return ws.members.filter((m) => !m.paused && hit(m.name)).slice(0, 50).map((m) => ({ id: m.id, label: m.name }));
    if (kind === 'job') {
      const out = [];
      for (const rec of Object.values(db.records || {})) {
        if (rec.wsId !== ws.id) continue;
        const at = recordAt(rec.id, ws.id, auth.memberId);
        const name = at && recordName(at);
        if (name && hit(name)) out.push({ id: rec.id, label: name, sub: at.p.name, at: rec.updatedAt || rec.createdAt || 0 });
      }
      return out.sort((a, b) => b.at - a.at).slice(0, 30).map(({ at, ...o }) => o);
    }
    if (kind === 'equipment' || kind === 'place') {
      if (!inventoryOk(ws, auth)) throw err('Inventory is switched off for you.', 403);
      if (kind === 'place') return Object.values(db.invPlaces || {}).filter((pl) => pl.wsId === ws.id && !pl.archived && hit(pl.name)).slice(0, 50).map((pl) => ({ id: pl.id, label: pl.name }));
      return Object.values(db.invUnits || {}).filter((u) => u.wsId === ws.id && u.status !== 'lost' && u.status !== 'retired' && hit(u.name, u.serial, db.invItems?.[u.itemId]?.name))
        .sort((a, b) => String(a.name).localeCompare(String(b.name), 'en', { numeric: true })).slice(0, 50)
        .map((u) => ({ id: u.id, label: u.name, status: u.status, sub: [db.invItems?.[u.itemId]?.name, u.serial].filter(Boolean).join(' · ') }));
    }
    throw err('Pick what to list.');
  }

  // ---------- routes: /api/forms ----------
  async function route(req, res, parts, auth, ws) {
    const m = req.method, [, b, c, d] = parts;
    try {
      if (!b && m === 'GET') return send(res, 200, { forms: formsOf(ws.id).map((x) => publicForm(x, isAdmin(auth))) });
      if (!b && m === 'POST') {
        if (!isAdmin(auth)) throw err('Only owners and admins make forms.', 403);
        if (formsOf(ws.id).length >= FORMS_MAX) throw err(`A team can keep ${FORMS_MAX} forms. Delete one first.`);
        const x = { id: rid(), wsId: ws.id, by: auth.member, byId: auth.memberId, createdAt: Date.now() };
        apply(ws, x, await readJson(req, 100_000), true);
        db.forms[x.id] = x;
        save(); news(ws.id);
        return send(res, 200, publicForm(x, true));
      }
      if (b === 'pick' && m === 'GET') { const u = new URL(req.url, 'http://x'); return send(res, 200, { options: pick(ws, auth, u.searchParams.get('kind'), u.searchParams.get('q')) }); }
      if (b === 'sent' && c && d === 'return' && m === 'POST') {
        const it = db.items[c];
        if (!it || it.wsId !== ws.id || !it.form || !canSeeItem(auth, it)) throw err('That form is gone.', 404);
        const out = await bringBack(ws, auth, it, await readJson(req, 10_000));
        return send(res, 200, (({ wsId, ...rest }) => rest)(out));
      }
      const x = formIn(ws, b);
      if (!x) throw err('That form is gone.', 404);
      if (!c && m === 'GET') return send(res, 200, publicForm(x, isAdmin(auth)));
      if (c === 'public' && m === 'PATCH') {
        if (!isAdmin(auth)) throw err('Only owners and admins put a form on a public link.', 403);
        const body = await readJson(req, 10_000);
        const pb = { ...(x.public || { on: false }) };
        if (body.on !== undefined) pb.on = !!body.on;
        if (body.channelId !== undefined) {
          const ch = body.channelId ? validChannel(ws, body.channelId, auth.memberId) : null;
          if (body.channelId && !ch) throw err('That chat is gone, or you aren’t in it.', 404);
          pb.channelId = ch || null;
        }
        if (body.thanks !== undefined) pb.thanks = cleanText(body.thanks, 300);
        if (pb.on) publicOk(x);
        if (pb.on && (!pb.key || body.renew)) pb.key = crypto.randomBytes(18).toString('base64url');
        // Whoever turns it on (or makes it a new link) is who its cards are posted as, and whose tasks they make.
        if (body.on || body.renew || body.channelId !== undefined) Object.assign(pb, { byId: auth.memberId, by: auth.member });
        x.public = pb;
        save(); news(ws.id);
        return send(res, 200, publicForm(x, true));
      }
      if (c === 'send' && m === 'POST') {
        const it = await sendForm(ws, auth, x, await readJson(req, 100_000));
        return send(res, 200, { item: (({ wsId, ...rest }) => rest)(it) });
      }
      if (c === 'responses' && m === 'GET') {
        const out = Object.values(db.items).filter((it) => it.wsId === ws.id && it.form?.id === x.id && canSeeItem(auth, it))
          .sort((p, q) => q.createdAt - p.createdAt).slice(0, 2000)
          .map((it) => ({ id: it.id, at: it.createdAt, by: it.by, answers: it.form.answers, result: it.form.result, channelId: it.channelId || null, stackId: it.stackId || null, parentId: it.parentId || null }));
        return send(res, 200, { responses: out });
      }
      if (!c && (m === 'PATCH' || m === 'DELETE')) {
        if (!isAdmin(auth)) throw err('Only owners and admins change forms.', 403);
        if (m === 'DELETE') delete db.forms[x.id];
        else { const y = { ...x }; apply(ws, y, await readJson(req, 100_000), false); Object.assign(x, y, { editedAt: Date.now() }); }
        save(); news(ws.id);
        return send(res, 200, m === 'DELETE' ? { ok: true } : publicForm(x, true));
      }
      return send(res, 405, { error: 'Method not allowed' });
    } catch (e) {
      if (!e.status) throw e;
      return send(res, e.status, { error: e.message });
    }
  }

  // ---------- the public link: /f/<key> ----------
  const linked = (key) => {
    if (typeof key !== 'string' || !/^[\w-]{20,40}$/.test(key)) return null;
    const x = Object.values(db.forms).find((y) => y.public?.on && y.public.key === key);
    const ws = x && db.workspaces[x.wsId];
    const owner = ws?.members.find((m) => m.id === x.public.byId);
    if (!ws || ws.deleteAt || offline(ws.id) || !owner || owner.paused || chatOff(ws, owner.id)) return null;
    // Its chat gone (or its maker no longer in it): it stops taking answers rather than post somewhere else.
    if (x.public.channelId && !validChannel(ws, x.public.channelId, owner.id)) return null;
    return { x, ws, owner };
  };
  const hits = new Map(); // `${formId}:${ip}` → times this hour; `${formId}:${day}` → count today
  function allowed(x, ws, ip) {
    const now = Date.now(), k = `${x.id}:${ip}`, day = `${x.id}:${today(ws.id)}`;
    const mine = (hits.get(k) || []).filter((t) => now - t < 3600_000);
    if (mine.length >= 10 || (hits.get(day) || 0) >= 300) return false;
    mine.push(now);
    hits.set(k, mine);
    hits.set(day, (hits.get(day) || 0) + 1);
    if (hits.size > 20_000) hits.clear();
    return true;
  }
  function pubPage(res, code, title, body) {
    res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'" });
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escHtml(title)}</title>
<style>:root{color-scheme:light}*{box-sizing:border-box}body{margin:0;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#f4f2fc;color:#16161a}
main{max-width:560px;margin:0 auto;padding:36px 16px}.card{background:#fff;border:1px solid #e4e0f5;border-radius:16px;padding:24px;box-shadow:0 2px 0 #e7e1fb,0 14px 30px -18px rgba(80,50,200,.35)}
h1{font-size:22px;margin:0 0 4px}.team{color:#6b6b76;margin:0 0 18px}label{display:block;font-size:14px;font-weight:600;margin:14px 0 4px}small{display:block;color:#6b6b76;font-weight:400}
input,textarea,select{width:100%;font:inherit;padding:10px 12px;border:1px solid #d6d2e6;border-radius:10px;background:#fff}textarea{min-height:100px;resize:vertical}
button{margin-top:20px;width:100%;font:inherit;font-weight:600;color:#fff;background:#6b4cf0;border:0;border-radius:11px;padding:12px;cursor:pointer}.hp{position:absolute;left:-5000px}.err{color:#b42318;font-weight:600}.muted{color:#8a8a94;font-size:13px;text-align:center}
</style></head><body><main><div class="card">${body}</div><p class="muted">Sent with Kloomie</p></main></body></html>`);
  }
  function pubForm(L, key, error = '', v = {}) {
    const { x, ws } = L, e = escHtml;
    const val = (n) => e(v[n] ?? '');
    const field = (f) => {
      const n = 'a_' + f.id, req = f.required ? ' required' : '', lab = `<label for="${n}">${e(f.label)}${f.required ? ' *' : ''}${f.hint ? `<small>${e(f.hint)}</small>` : ''}</label>`;
      if (f.type === 'long') return `${lab}<textarea id="${n}" name="${n}" maxlength="5000"${req}>${val(n)}</textarea>`;
      if (f.type === 'number') return `${lab}<input id="${n}" name="${n}" inputmode="decimal" value="${val(n)}"${req}>`;
      if (f.type === 'date') return `${lab}<input id="${n}" name="${n}" type="date" value="${val(n)}"${req}>`;
      if (f.type === 'yesno') return `${lab}<select id="${n}" name="${n}"${req}><option value="">—</option><option value="yes"${v[n] === 'yes' ? ' selected' : ''}>Yes</option><option value="no"${v[n] === 'no' ? ' selected' : ''}>No</option></select>`;
      if (f.type === 'choice') return `${lab}<select id="${n}" name="${n}"${req}><option value="">Pick one</option>${f.options.map((o) => `<option${v[n] === o ? ' selected' : ''}>${e(o)}</option>`).join('')}</select>`;
      return `${lab}<input id="${n}" name="${n}" maxlength="2000" value="${val(n)}"${req}>`;
    };
    return `<h1>${e(x.icon || '')} ${e(x.name)}</h1><p class="team">${e(ws.name)}${x.about ? ' · ' + e(x.about) : ''}</p>${error ? `<p class="err">${e(error)}</p>` : ''}
<form method="post" action="/f/${e(key)}"><label for="name">Your name *</label><input id="name" name="name" required maxlength="80" autocomplete="name" value="${val('name')}">
<label for="email">Email</label><input id="email" name="email" type="email" maxlength="200" autocomplete="email" value="${val('email')}"><label for="phone">Phone</label><input id="phone" name="phone" type="tel" maxlength="40" autocomplete="tel" value="${val('phone')}">
${x.fields.filter((f) => PUBLIC_TYPES.includes(f.type)).map(field).join('\n')}
<div class="hp" aria-hidden="true"><label>Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label></div><input type="hidden" name="t" value="${Date.now()}">
<button type="submit">Send</button></form>`;
  }
  async function readForm(req) {
    let body = '';
    for await (const chunk of req) { body += chunk; if (body.length > 40_000) throw err('That’s too much to send.', 413); }
    return Object.fromEntries(new URLSearchParams(body));
  }
  async function publicPage(req, res, url) {
    const key = url.pathname.split('/')[2];
    const L = linked(key);
    if (!L) return pubPage(res, 404, 'Not available', '<h1>Not available</h1><p class="team">This form isn’t taking answers. Ask whoever sent you the link for a new one.</p>');
    const { x, ws, owner } = L;
    if (req.method === 'GET') {
      if (url.searchParams.has('sent')) return pubPage(res, 200, x.name, `<h1>Thank you!</h1><p class="team">${escHtml(x.public.thanks || `${ws.name} has your answers.`)}</p>`);
      return pubPage(res, 200, x.name, pubForm(L, key));
    }
    if (req.method !== 'POST') return pubPage(res, 405, x.name, '<h1>Not here</h1>');
    let v;
    try { v = await readForm(req); } catch (e) { return pubPage(res, e.status || 400, x.name, pubForm(L, key, e.message)); }
    const thanks = () => { res.writeHead(303, { Location: `/f/${key}?sent=1` }); res.end(); };
    // Bots: the hidden field filled in, or sent faster than a person could. Thanked, and nothing is kept.
    if (v.website || (Number(v.t) && Date.now() - Number(v.t) < 2500)) return thanks();
    if (!allowed(x, ws, clientIp(req))) return pubPage(res, 429, x.name, pubForm(L, key, 'That’s a lot sent from here. Please wait a while and try again.', v));
    const from = { name: cleanText(v.name, 80), email: cleanText(v.email, 200), phone: cleanText(v.phone, 40) };
    try {
      if (!from.name) throw err('Say your name.');
      const auth = { wsId: ws.id, ws, memberId: owner.id, member: owner.name, role: owner.role, device: 'Public link', deviceId: 'public-link' };
      const where = { stackId: null, channelId: x.public.channelId || null };
      const answers = x.fields.filter((f) => PUBLIC_TYPES.includes(f.type)).map((f) => answer(ws, auth, f, f.type === 'yesno' ? (v['a_' + f.id] === '' || v['a_' + f.id] == null ? '' : v['a_' + f.id] === 'yes') : v['a_' + f.id], where)).filter(Boolean);
      const result = await runAction(ws, auth, x, answers);
      const item = addItem({ ...baseItem(auth, { type: 'message', text: cardText(x, answers, result, from), ...where, form: { id: x.id, name: x.name, icon: x.icon, cmd: x.cmd, answers, result, from } }), by: `${from.name} (via link)` });
      automate(ws.id, 'form.sent', { form: x.name, formId: x.id, who: from.name, whoId: null, text: answers.map((a) => `${a.label}: ${a.show}`).join('\n'),
        private: audience(ws, item) !== 'team', seenBy: (memberId) => canSeeItem({ wsId: ws.id, memberId }, item) });
    } catch (e) {
      if (!e.status) throw e;
      return pubPage(res, e.status, x.name, pubForm(L, key, e.message, v));
    }
    return thanks();
  }

  // A card waiting for an OK says what happened once it's decided (rules.js decide).
  function decided(x) {
    for (const it of Object.values(db.items)) {
      const r = it.form?.result;
      if (!r?.pending || r.approvalId !== x.id) continue;
      r.pending = false;
      r.ok = x.status === 'approved';
      r.decided = { status: x.status, by: x.decidedBy, at: x.decidedAt };
      r.text = x.status === 'approved' ? `${r.then || 'Done.'} OK’d by ${x.decidedBy}.` : x.status === 'declined' ? `${x.decidedBy} said no${x.note ? ': ' + x.note : ''}.` : `OK’d by ${x.decidedBy}, but it couldn’t be done: ${x.error || 'it’s changed since'}.`;
      it.text = [it.text.split('\n').slice(0, -1).join('\n'), r.text].filter(Boolean).join('\n');
      broadcast(it.wsId, { type: 'item:update', item: publicItem(it) });
    }
    save();
  }
  // Photos and signatures uploaded for a form that was never sent.
  function sweep() {
    const old = Date.now() - PENDING_MS;
    for (const it of Object.values(db.items)) if ((it.formOf === 'pending' || it.formOf === 'sending') && it.createdAt < old) dropItem(it.id);
  }
  setInterval(() => { try { sweep(); } catch {} }, Math.min(PENDING_MS, 3600_000)).unref?.();

  return { route, formsOf, publicForm, RESERVED, sweep, decided, publicPage };
}
