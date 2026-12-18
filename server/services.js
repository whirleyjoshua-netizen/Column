// Services (the owner, 2026-11-29): what the business sells, so a new job is priced and set up by picking them.
// db.services[id] = { id, wsId, name, description, icon, lines: [{ itemId, qty }], checklist: [text], minutes, flowId,
//   archived, by, createdAt, updatedAt }.
// A line points at an item in Money → Items (db.jobItems): the price is always the item's, so there is one price list.
// Owners and admins make and change them; everyone who works jobs reads them, prices only if they see prices.
// POST /jobs (jobflows.js) asks jobParts() for the lines and checklist a job starts with.
const MAX_SERVICES = 300, MAX_LINES = 30, MAX_STEPS = 40, MAX_PER_JOB = 10;

export function servicesModule({ db, save, rid, send, readJson, isAdmin, cleanText, broadcast, PJ, activeFlow, checklistItems = () => null, checklistTools = () => ({}), checklistName = () => null, trades = () => [], tradeServices = () => [], seedChecklists = () => ({ ids: {}, made: 0 }) }) {
  db.services ||= {};
  const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
  const mine = (ws, id) => { const s = db.services[id]; return s && s.wsId === ws.id ? s : null; };
  const itemOf = (ws, id) => { const it = db.jobItems?.[id]; return it && it.wsId === ws.id ? it : null; };

  // A service as one person sees it: its lines with each item's name and unit, and prices only for those who see them.
  function pub(s, prices) {
    const lines = s.lines.map((l) => {
      const it = db.jobItems?.[l.itemId];
      return { itemId: l.itemId, qty: l.qty, name: it?.name || 'An item that was deleted', unit: it?.unit || '', missing: !it || !!it.archived, ...(prices && it ? { price: it.price, taxable: it.taxable !== false } : {}) };
    });
    const flow = s.flowId && db.jobFlows?.[s.flowId];
    const v = flow && activeFlow(flow);
    return {
      id: s.id, name: s.name, description: s.description || '', icon: s.icon || '', lines, checklist: s.checklist, minutes: s.minutes,
      flowId: s.flowId || null, flowName: flow?.name || null, list: v?.body?.list || null, archived: !!s.archived,
      // Its saved checklist (the Checklist tool): read from it, so changing the checklist changes what the service brings.
      checklistId: s.checklistId || null, checklistName: s.checklistId ? checklistName(s.checklistId) : null, checklistItems: s.checklistId ? checklistItems(db.workspaces[s.wsId], s.checklistId) : null,
      ...(prices ? { total: lines.reduce((n, l) => n + (l.price || 0) * l.qty, 0) } : {}),
    };
  }

  function fields(ws, body, s) {
    const out = {};
    if (body.name !== undefined || !s) {
      out.name = cleanText(String(body.name ?? ''), 200).trim();
      if (!out.name) throw bad('Give the service a name.');
      if (out.name.length > 80) throw bad('A service’s name is up to 80 characters.');
    }
    if (body.description !== undefined) { out.description = cleanText(String(body.description ?? ''), 1000).trim(); if (out.description.length > 500) throw bad('A description is up to 500 characters.'); }
    if (body.icon !== undefined) out.icon = cleanText(String(body.icon ?? ''), 16).trim().slice(0, 8);
    if (body.lines !== undefined || !s) {
      const lines = Array.isArray(body.lines) ? body.lines : [];
      if (lines.length > MAX_LINES) throw bad(`A service has up to ${MAX_LINES} lines.`);
      out.lines = lines.map((l) => {
        const it = itemOf(ws, String(l?.itemId || ''));
        if (!it) throw bad('Each line is one of your items in Money → Items.');
        const qty = Number(l.qty);
        if (!Number.isFinite(qty) || qty <= 0 || qty > 100000) throw bad(`“${it.name}”: a quantity is more than 0.`);
        return { itemId: it.id, qty: Math.round(qty * 1000) / 1000 };
      });
    }
    if (body.checklist !== undefined || !s) {
      const steps = (Array.isArray(body.checklist) ? body.checklist : []).map((x) => cleanText(String(x ?? ''), 200).trim()).filter(Boolean);
      if (steps.length > MAX_STEPS) throw bad(`A checklist has up to ${MAX_STEPS} steps.`);
      if (steps.some((x) => x.length > 120)) throw bad('A checklist step is up to 120 characters.');
      out.checklist = steps;
    }
    if (body.minutes !== undefined || !s) {
      const n = body.minutes == null || body.minutes === '' ? 0 : Number(body.minutes);
      if (!Number.isInteger(n) || n < 0 || n > 1440) throw bad('A usual length is a whole number of minutes, up to a day (1440).');
      out.minutes = n;
    }
    if (body.checklistId !== undefined) {
      const id = body.checklistId ? String(body.checklistId) : null;
      if (id && !checklistItems(ws, id)) throw bad('That checklist isn’t one of your team’s.');
      out.checklistId = id;
    }
    if (body.flowId !== undefined) {
      const id = body.flowId ? String(body.flowId) : null;
      const f = id && db.jobFlows?.[id];
      if (id && (!f || f.wsId !== ws.id)) throw bad('That flow isn’t one of your team’s.');
      out.flowId = id;
    }
    return out;
  }

  // A step's tools and docs as they go onto a job's checklist (jobflows.js uses it for a new job too).
  const stepExtras = (x) => ({ ...(x?.tools?.length ? { tools: x.tools } : {}), ...(x?.docs?.length ? { docs: x.docs } : {}) });
  // What a new job gets from its services: price lines (rows like a flow's default items, at today's prices) and the
  // checklist (each step once, in order). Refused if a service or one of its items is gone or archived.
  function jobParts(ws, ids) {
    if (!Array.isArray(ids) || !ids.length) return null;
    if (ids.length > MAX_PER_JOB) throw bad(`A job starts with up to ${MAX_PER_JOB} services.`);
    const list = [...new Set(ids.map(String))].map((id) => {
      const s = mine(ws, id);
      if (!s || s.archived) throw bad('One of those services is gone. Pick again.');
      return s;
    });
    const rows = [], steps = [], stepSvc = {}, stepTools = {}; // stepTools: a step's text (lower case) → { tools, docs }, from the saved checklist // stepSvc: each step's text (lower case) → the services that bring it
    for (const s of list) {
      for (const l of s.lines) {
        const it = itemOf(ws, l.itemId);
        if (!it || it.archived) throw bad(`“${s.name}” uses ${it ? `“${it.name}”, which was archived` : 'an item that was deleted'}. Fix the service in Jobs → Services.`);
        rows.push({ id: rid(6), desc: it.name, qty: l.qty, unit: it.unit || '', price: it.price, ...(it.taxable === false ? { taxable: false } : {}), from: 'item:' + it.id, service: s.id });
      }
      // Its own steps, then its saved checklist's (JOBCARD-ROUND.md), each step once.
      const saved = s.checklistId ? checklistItems(ws, s.checklistId) : [];
      if (s.checklistId && !saved) throw bad(`“${s.name}” uses a checklist that was removed. Pick another in Jobs → Services.`);
      if (s.checklistId) for (const [k, v] of Object.entries(checklistTools(ws, s.checklistId) || {})) { const was = stepTools[k] || { tools: [] }; stepTools[k] = { tools: [...new Set([...was.tools, ...v.tools])], ...((was.docs || v.docs) ? { docs: [...(was.docs || []), ...(v.docs || []).filter((d) => !(was.docs || []).some((e) => e.id === d.id))] } : {}) }; }
      for (const x of [...s.checklist, ...saved]) {
        if (!steps.includes(x)) steps.push(x);
        const k = x.trim().toLowerCase();
        if (!(stepSvc[k] ||= []).includes(s.id)) stepSvc[k].push(s.id);
      }
    }
    return { serviceIds: list.map((s) => s.id), rows, steps, stepSvc, stepTools, minutes: list.reduce((n, s) => n + (s.minutes || 0), 0) };
  }

  const tell = (ws) => broadcast(ws.id, { type: 'services' });

  // A service on a job that's already made (docs/plans/JOBCARD-ROUND.md, Phase A): POST /records/:id/services/:sid
  // adds it, DELETE takes it off. One function for every path (the app and agents through /api/records, a key through
  // /api/v1): the job's own rule decides who (whoever may change it), and a member may add one at the business's prices
  // (the lines come from Money → Items, never from what they send). Adding puts its lines on the job's price lines
  // (marked service: id) and its checklist steps on the job's Checklist, each step once. Removing takes off its lines
  // that aren't taken (an accepted quote stays as accepted) or invoiced yet (on an invoice made after they were
  // added). The checklist comes with the service (the owner, 2026-11-30: "if no service is selected there should be
  // no checklist"): each step it brings is marked with it (svc: [ids]), and taking it off takes off its steps, ticked
  // or not, except one another service on the job also brings. Steps the job had of its own (no svc) stay. Each change
  // goes in the job's history. Answers
  // { status, body }, body.note saying what was left alone and why.
  function onJob(ws, auth, rec, p, t, sid, add) {
    if (!PJ.isJobT(t)) return { status: 400, body: { error: 'Services go on jobs.' } };
    if (!PJ.mayEditJob(rec, auth, p, t)) return { status: 403, body: { error: 'Only whoever the job is assigned to, whoever made it, and team admins change its services.' } };
    const ids = Array.isArray(rec.serviceIds) ? rec.serviceIds : [];
    const lf = t.fields.find((f) => f.type === 'items'), kf = t.fields.find((f) => f.type === 'checklist');
    const taken = rec.answer?.act === 'accept';
    const by = auth.member;
    const out = (note, s, what) => {
      if (what) {
        PJ.recordActivity(rec.id, { kind: 'service', what, name: s.name, note: note || '', by });
        rec.updatedAt = Date.now();
        PJ.recordNews(rec, 'record.updated', by);
        save();
      }
      return { status: 200, body: { record: PJ.publicRecordOf(rec, PJ.viewOf(ws.id, auth.memberId)), ...(note ? { note } : {}) } };
    };
    if (add) {
      const s = mine(ws, sid);
      if (!s || s.archived) return { status: 404, body: { error: 'That service is gone. Pick again.' } };
      if (ids.includes(s.id)) return out(null, s, null);
      if (ids.length >= MAX_PER_JOB) return { status: 400, body: { error: `A job has up to ${MAX_PER_JOB} services.` } };
      const parts = jobParts(ws, [s.id]); // throws 400 when one of its items was archived or deleted
      let note = '';
      if (lf && parts.rows.length) {
        if (taken) note = 'The customer accepted the quote, so its lines stay as accepted: this service’s lines weren’t added.';
        else {
          const cur = rec.values[lf.id] && Array.isArray(rec.values[lf.id].rows) ? rec.values[lf.id] : { rows: [], taxRate: 0 };
          const at = Date.now();
          rec.values[lf.id] = { ...cur, rows: [...cur.rows, ...parts.rows.map((row) => ({ ...row, at }))] };
        }
      }
      if (kf && parts.steps.length) {
        let cur = (rec.values[kf.id]?.items || []).map((x) => {
          // A step it shares with a service already on the job gets this one too, so it stays while either is on.
          const k = String(x.text).trim().toLowerCase();
          return Array.isArray(x.svc) && parts.stepSvc[k] && !x.svc.includes(s.id) ? { ...x, svc: [...x.svc, s.id] } : x;
        });
        // The service's steps win over the board's own list (the owner, 2026-12-09): a job's first service replaces the
        // board's default steps while none is ticked and none was written in by hand. After that they're added.
        const board = new Set([...(kf.list || []), ...Object.values(kf.kinds?.lists || {}).flat()].map((x) => String(x).trim().toLowerCase()));
        if (!ids.length && !cur.some((x) => x.done) && cur.every((x) => board.has(String(x.text).trim().toLowerCase()))) cur = [];
        const have = new Set(cur.map((x) => String(x.text).trim().toLowerCase()));
        const more = parts.steps.filter((x) => !have.has(x.trim().toLowerCase())).map((text) => ({ id: rid(6), text, done: false, svc: [s.id], ...stepExtras(parts.stepTools?.[text.trim().toLowerCase()]) }));
        rec.values[kf.id] = { items: [...cur, ...more].slice(0, 100) };
      }
      rec.serviceIds = [...ids, s.id];
      return out(note, s, 'added');
    }
    if (!ids.includes(sid)) return { status: 404, body: { error: 'That service isn’t on this job.' } };
    const s = db.services[sid] || { name: 'A service' };
    let note = '';
    if (lf && rec.values[lf.id]?.rows?.some((row) => row.service === sid)) {
      if (taken) note = 'The customer accepted the quote, so its lines stay as accepted.';
      else {
        // A line is invoiced when an invoice for this job (not voided) was made after it was added (lines from before
        // this was kept have no time: any invoice counts).
        const invs = Object.values(db.invoices || {}).filter((x) => x.recordId === rec.id && x.status !== 'void');
        const invoiced = (row) => invs.some((x) => x.createdAt >= (row.at || 0));
        const rows = rec.values[lf.id].rows;
        const keep = rows.filter((row) => row.service !== sid || invoiced(row));
        if (keep.some((row) => row.service === sid)) note = 'Its lines that are on an invoice stay.';
        rec.values[lf.id] = { ...rec.values[lf.id], rows: keep };
      }
    }
    if (kf && rec.values[kf.id]?.items?.some((x) => Array.isArray(x.svc) && x.svc.includes(sid))) {
      const items = [];
      let gone = 0;
      for (const x of rec.values[kf.id].items) {
        if (!Array.isArray(x.svc) || !x.svc.includes(sid)) { items.push(x); continue; }
        const left = x.svc.filter((y) => y !== sid);
        if (left.length) items.push({ ...x, svc: left }); else gone++;
      }
      rec.values[kf.id] = { items };
      if (gone) note = [note, `Its ${gone} checklist step${gone === 1 ? '' : 's'} went with it.`].filter(Boolean).join(' ');
    }
    rec.serviceIds = ids.filter((x) => x !== sid);
    return out(note, s, 'removed');
  }

  // A trade's services (trades.js TRADE_SERVICES; the owner, 2026-12-09): made with their checklists (the Checklist tool),
  // each service linked to its checklist, no prices ("Add a price"). Each is tagged `from`, so loading a trade again adds
  // only what the team doesn't have, and one the team renamed or removed isn't made again. Answers how many were made.
  function loadTrade(ws, who, k) {
    const list = tradeServices(k);
    if (!list.length) throw bad('Pick one of the trades.');
    const have = new Set(Object.values(db.services).filter((s) => s.wsId === ws.id && s.from).map((s) => s.from));
    const todo = list.filter((x) => !have.has(x.from));
    const room = MAX_SERVICES - Object.values(db.services).filter((s) => s.wsId === ws.id).length;
    const make = todo.slice(0, Math.max(0, room));
    const { ids, made } = seedChecklists(ws, who, make.map((x) => x.checklist));
    for (const x of make) {
      const s = { id: rid(), wsId: ws.id, name: x.name, description: '', icon: x.icon || '', lines: [], checklist: [], minutes: x.minutes || 0, checklistId: ids[x.checklist.from] || null, flowId: null, archived: false, from: x.from, by: who.member, createdAt: Date.now(), updatedAt: Date.now() };
      db.services[s.id] = s;
    }
    if (make.length) { save(); tell(ws); }
    return { added: make.length, checklists: made, ...(make.length < todo.length ? { full: true } : {}) };
  }

  async function route(req, res, ws, auth, b) {
    const m = req.method;
    const prices = PJ.seesPrices(ws.id, auth.memberId);
    try {
      // The trades and what loading each would bring: how many services, how many the team has from it, and whether the
      // team has a board for it (the Services page's "Load services").
      if (b === 'trades' && m === 'GET') {
        const mineFrom = Object.values(db.services).filter((s) => s.wsId === ws.id && s.from).map((s) => s.from);
        const boards = new Set(Object.values(db.projects).filter((p) => p.wsId === ws.id && !p.archived).flatMap((p) => (p.types || []).map((x) => x.key)));
        return send(res, 200, { trades: trades().map((x) => {
          const list = tradeServices(x.key);
          return { key: x.key, name: x.name, icon: x.icon, family: x.family, count: list.length, loaded: list.filter((y) => mineFrom.includes(y.from)).length, onBoards: boards.has('trade_' + x.key), services: list.map((y) => y.name) };
        }) });
      }
      if (b === 'load' && m === 'POST') {
        if (!isAdmin(auth)) return send(res, 403, { error: 'Only owners and admins make services.' });
        const body = await readJson(req, 2_000);
        return send(res, 200, loadTrade(ws, auth, String(body.trade || '')));
      }
      if (!b && m === 'GET') {
        const all = new URL(req.url, 'http://x').searchParams.get('all') === '1' && isAdmin(auth);
        const list = Object.values(db.services).filter((s) => s.wsId === ws.id && (all || !s.archived)).sort((x, y) => x.name.localeCompare(y.name));
        return send(res, 200, { services: list.map((s) => pub(s, prices)) });
      }
      if (!b && m === 'POST') {
        if (!isAdmin(auth)) return send(res, 403, { error: 'Only owners and admins make services.' });
        if (Object.values(db.services).filter((s) => s.wsId === ws.id).length >= MAX_SERVICES) return send(res, 400, { error: `A team can have ${MAX_SERVICES} services.` });
        const body = await readJson(req, 100_000);
        const s = { id: rid(), wsId: ws.id, description: '', icon: '', flowId: null, archived: false, by: auth.member, createdAt: Date.now(), updatedAt: Date.now(), ...fields(ws, body, null) };
        db.services[s.id] = s;
        save(); tell(ws);
        return send(res, 200, { service: pub(s, prices) });
      }
      const s = b && mine(ws, b);
      if (!s) return send(res, 404, { error: 'That service is gone.' });
      if (m === 'GET') return send(res, 200, { service: pub(s, prices) });
      if (!isAdmin(auth)) return send(res, 403, { error: 'Only owners and admins change services.' });
      if (m === 'PATCH') {
        const body = await readJson(req, 100_000);
        Object.assign(s, fields(ws, body, s));
        if (body.archived !== undefined) s.archived = !!body.archived;
        s.updatedAt = Date.now();
        save(); tell(ws);
        return send(res, 200, { service: pub(s, prices) });
      }
      // Removing keeps jobs' record of which services they were for: the service is archived, not deleted.
      if (m === 'DELETE') { s.archived = true; s.updatedAt = Date.now(); save(); tell(ws); return send(res, 200, { ok: true }); }
      return send(res, 405, { error: 'Use GET, POST, PATCH or DELETE.' });
    } catch (e) {
      if (e.status === 400) return send(res, 400, { error: e.message });
      throw e;
    }
  }

  return { route, jobParts, pub, onJob, loadTrade };
}
