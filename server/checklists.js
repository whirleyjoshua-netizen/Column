// The Checklist tool (JOBCARD-ROUND.md Phase A; the owner, 2026-11-29: "Campaigns need to be split. One half is called
// Checklist: a list of tasks. The checklist should be a tool: basic building, can be saved, and when building out a
// service you should be able to add a checklist as the task of work for that service").
// db.checklists[id] = { id, wsId, name, items: [{ id, text }], byId, by, createdAt, updatedAt }: a saved checklist.
// Anyone on the team makes one; its maker or an owner or admin changes or removes it (as contact lists are).
// Running checklists are what they were: c.type 'checklist' campaigns. POST /checklists/:id/start makes one (start(),
// from index.js: the campaign, its Tasks step and a task per item, in one request). POST /checklists/:id/apply puts its
// items on a job's Checklist field, by the job's own rule (whoever runs it, owners and admins).
// services.js reads itemsOf() for service.checklistId.
// A step's tools (the owner, 2026-12-02): what someone may need on that step, added by + in the builder. 'camera' (a
// quick photo of the step) and 'stop' (a hard stop: nothing after it can be ticked until it is). They ride onto a job's
// Checklist with the step (services.js, apply) and are the server's there, like svc (projects.js).
// 'doc' (the owner, 2026-12-02: "so the admin can upload a doc that users may use on a task"): the step's docs, the
// team's own files ({ id, name }, up to 5), opened from the step on a job.
export const STEP_TOOLS = ['camera', 'stop', 'doc'];
const MAX_DOCS = 5;
export const cleanTools = (v) => (Array.isArray(v) ? [...new Set(v.map(String))].filter((k) => STEP_TOOLS.includes(k)) : []);
const MAX_LISTS = 500, MAX_ITEMS = 100;

export function checklistsModule({ db, save, rid, send, readJson, isAdmin, cleanText, broadcast, PJ, start }) {
  db.checklists ||= {};
  const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
  const mine = (ws, id) => { const x = db.checklists[id]; return x && x.wsId === ws.id ? x : null; };
  const pub = (x) => ({ id: x.id, name: x.name, ...(x.category ? { category: x.category, ...(x.sub ? { sub: x.sub } : {}) } : {}), ...(x.signoff?.on ? { signoff: x.signoff } : {}), ...(x.reminders?.length ? { reminders: x.reminders } : {}), items: x.items.map((i) => ({ id: i.id, text: i.text, ...(i.tools?.length ? { tools: i.tools } : {}), ...(i.docs?.length ? { docs: i.docs } : {}) })), byId: x.byId, by: x.by, createdAt: x.createdAt, updatedAt: x.updatedAt });
  const mayChange = (x, auth) => isAdmin(auth) || x.byId === auth.memberId;
  const tell = (ws) => broadcast(ws.id, { type: 'checklists' });
  // A saved checklist's item texts, for a service (null when it's gone).
  const itemsOf = (ws, id) => { const x = id && mine(ws, id); return x ? x.items.map((i) => i.text) : null; };
  // Its steps' tools, by step text (lower case), for a service bringing them onto a job.
  const toolsOf = (ws, id) => { const x = id && mine(ws, id); return x ? Object.fromEntries(x.items.filter((i) => i.tools?.length).map((i) => [i.text.trim().toLowerCase(), { tools: i.tools, ...(i.docs?.length ? { docs: i.docs } : {}) }])) : {}; };
  // A step's docs: only the team's own files and written docs (the owner, 2026-12-02: "internal docs from the platform
  // as well as from your device"), each once, named as they are now; kind says which, for opening it.
  const docName = (it) => (it.type === 'text' ? (it.title != null ? String(it.title) : String(it.text || '').trim().split('\n')[0].replace(/^#{1,3}\s+/, '')).slice(0, 140) || 'Untitled' : it.name);
  const cleanDocs = (ws, v) => (Array.isArray(v) ? [...new Set(v.map((d) => String(d?.id ?? d)))] : []).map((id) => db.items?.[id]).filter((it) => it && it.wsId === ws.id && (it.type === 'file' || it.type === 'text') && !it.deletedAt).slice(0, MAX_DOCS).map((it) => ({ id: it.id, name: docName(it), kind: it.type === 'text' ? 'doc' : 'file' }));

  function fields(body, x, ws) {
    const out = {};
    if (body.name !== undefined || !x) {
      out.name = cleanText(String(body.name ?? ''), 200).trim();
      if (!out.name) throw bad('Give the checklist a name.');
      if (out.name.length > 80) throw bad('A checklist’s name is up to 80 characters.');
    }
    // When it's done (the owner, 2026-12-02): a sign-off after the last step (the customer signs, or the crew confirms the
    // work), and reminders and tips for the work ("before you leave": short lines, each once, up to 20).
    // Where it belongs (the owner, 2026-12-02): a category and a sub-category, short words; a sub needs a category.
    if (body.category !== undefined || body.sub !== undefined) {
      const cat = cleanText(String(body.category ?? x?.category ?? ''), 80).trim().slice(0, 40);
      out.category = cat || null;
      out.sub = cat ? cleanText(String(body.sub ?? (body.category !== undefined ? '' : x?.sub) ?? ''), 80).trim().slice(0, 40) || null : null;
    }
    if (body.signoff !== undefined) out.signoff = body.signoff?.on ? { on: true, who: body.signoff.who === 'crew' ? 'crew' : 'customer' } : { on: false };
    if (body.reminders !== undefined) {
      const seen = new Set();
      out.reminders = (Array.isArray(body.reminders) ? body.reminders : []).map((t) => cleanText(String(t ?? ''), 200).trim().slice(0, 120)).filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase())).slice(0, 20);
    }
    if (body.items !== undefined || !x) {
      // Items come as text (new) or { id, text } (an id it already has keeps it: reworded and moved, not new).
      const was = new Set((x?.items || []).map((i) => i.id));
      const raw = Array.isArray(body.items) ? body.items : [];
      const items = [];
      for (const it of raw) {
        const text = cleanText(String((typeof it === 'string' ? it : it?.text) ?? ''), 300).trim();
        if (!text) continue;
        if (text.length > 200) throw bad('An item is up to 200 characters.');
        const id = typeof it === 'object' && it && was.has(String(it.id)) && !items.some((y) => y.id === String(it.id)) ? String(it.id) : rid(6);
        let tools = typeof it === 'object' && it ? cleanTools(it.tools) : [];
        const docs = tools.includes('doc') ? cleanDocs(ws, it.docs) : [];
        if (!docs.length) tools = tools.filter((k) => k !== 'doc'); // a doc tool with no file is no tool
        items.push({ id, text, ...(tools.length ? { tools } : {}), ...(docs.length ? { docs } : {}) });
      }
      if (!items.length) throw bad('Add at least one item.');
      if (items.length > MAX_ITEMS) throw bad(`A checklist holds up to ${MAX_ITEMS} items.`);
      out.items = items;
    }
    return out;
  }

  async function route(req, res, ws, auth, b, c) {
    const m = req.method;
    try {
      if (!b && m === 'GET') return send(res, 200, { checklists: Object.values(db.checklists).filter((x) => x.wsId === ws.id).sort((x, y) => x.name.localeCompare(y.name)).map(pub) });
      if (!b && m === 'POST') {
        if (Object.values(db.checklists).filter((x) => x.wsId === ws.id).length >= MAX_LISTS) return send(res, 400, { error: `A team can save ${MAX_LISTS} checklists.` });
        const x = { id: rid(), wsId: ws.id, byId: auth.memberId, by: auth.member, createdAt: Date.now(), updatedAt: Date.now(), ...fields(await readJson(req, 100_000), null, ws) };
        db.checklists[x.id] = x;
        save(); tell(ws);
        return send(res, 200, { checklist: pub(x) });
      }
      const x = b && mine(ws, b);
      if (!x) return send(res, 404, { error: 'That checklist is gone.' });
      if (!c && m === 'GET') return send(res, 200, { checklist: pub(x) });
      if (!c && m === 'PATCH') {
        if (!mayChange(x, auth)) return send(res, 403, { error: 'Only whoever made this checklist, and owners and admins, can change it.' });
        Object.assign(x, fields(await readJson(req, 100_000), x, ws), { updatedAt: Date.now() });
        save(); tell(ws);
        return send(res, 200, { checklist: pub(x) });
      }
      if (!c && m === 'DELETE') {
        if (!mayChange(x, auth)) return send(res, 403, { error: 'Only whoever made this checklist, and owners and admins, can remove it.' });
        // Checklists already running keep their tasks; a service using it says so when a job starts from it.
        delete db.checklists[x.id];
        save(); tell(ws);
        return send(res, 200, { ok: true });
      }
      if (c === 'start' && m === 'POST') {
        const body = await readJson(req, 20_000);
        const assigneeId = body.assigneeId ? String(body.assigneeId) : null;
        if (assigneeId && !ws.members.some((mb) => mb.id === assigneeId)) return send(res, 400, { error: 'Pick someone on the team, or nobody.' });
        let recordId = null;
        if (body.recordId) { if (!PJ.recordAt(String(body.recordId), ws.id, auth.memberId)) return send(res, 404, { error: 'That job is gone.' }); recordId = String(body.recordId); }
        const due = body.due && /^\d{4}-\d{2}-\d{2}$/.test(String(body.due)) ? String(body.due) : null;
        return send(res, 200, start(ws, auth, { name: x.name, items: x.items.map((i) => i.text), assigneeId, recordId, due }));
      }
      if (c === 'apply' && m === 'POST') {
        const body = await readJson(req, 10_000);
        const at = PJ.recordAt(String(body.recordId || ''), ws.id, auth.memberId);
        if (!at) return send(res, 404, { error: 'That job is gone.' });
        const { rec, p, t } = at;
        const f = t.fields.find((y) => y.type === 'checklist');
        if (!f) return send(res, 400, { error: 'This list has no Checklist field. Add one to the board first.' });
        if (PJ.isJobT(t) && !PJ.mayEditJob(rec, auth, p, t)) return send(res, 403, { error: 'Only whoever this job is assigned to, and owners and admins, can change its steps.' });
        const cur = rec.values[f.id]?.items ? rec.values[f.id].items.map((i) => ({ ...i })) : (f.list || []).map((text) => ({ id: rid(6), text, done: false }));
        const have = new Set(cur.map((i) => i.text.trim().toLowerCase()));
        const add = x.items.filter((i) => !have.has(i.text.trim().toLowerCase()));
        if (cur.length + add.length > 100) return send(res, 400, { error: 'A job’s checklist holds 100 steps.' });
        if (add.length) {
          PJ.updateRecord(ws, p, t, rec, { [f.id]: { items: [...cur, ...add.map((i) => ({ id: rid(6), text: i.text, done: false, ...(i.tools?.length ? { tools: i.tools } : {}), ...(i.docs?.length ? { docs: i.docs } : {}) }))] } }, auth.member);
          save();
        }
        return send(res, 200, { added: add.length, record: PJ.publicRecordOf(rec, PJ.viewOf(ws.id, auth.memberId)) });
      }
      return send(res, 405, { error: 'Use GET, POST, PATCH or DELETE.' });
    } catch (e) {
      if (e.status === 400) return send(res, 400, { error: e.message });
      throw e;
    }
  }
  // Checklists a trade brings (services.js loadTrade; the owner, 2026-12-09): each made with the same checks as one made
  // by hand, tagged `from` so it's made once per team; one that's there already is used as it is. Answers { from: id }
  // and how many were made; one broadcast for the lot.
  function seed(ws, who, list) {
    const ids = {};
    let made = 0, count = Object.values(db.checklists).filter((x) => x.wsId === ws.id).length;
    for (const c of list) {
      if (ids[c.from]) continue;
      const have = Object.values(db.checklists).find((x) => x.wsId === ws.id && x.from === c.from);
      if (have) { ids[c.from] = have.id; continue; }
      if (count >= MAX_LISTS) continue;
      const x = { id: rid(), wsId: ws.id, byId: who.memberId, by: who.member, from: c.from, createdAt: Date.now(), updatedAt: Date.now(), ...fields({ name: c.name, items: c.items }, null) };
      db.checklists[x.id] = x;
      ids[c.from] = x.id;
      made++; count++;
    }
    if (made) { save(); tell(ws); }
    return { ids, made };
  }
  return { route, itemsOf, toolsOf, pub, seed };
}
