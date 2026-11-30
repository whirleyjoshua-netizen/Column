// Services (the owner, 2026-11-29): what the business sells, so a new job is priced and set up by picking them.
// db.services[id] = { id, wsId, name, description, icon, lines: [{ itemId, qty }], checklist: [text], minutes, flowId,
//   archived, by, createdAt, updatedAt }.
// A line points at an item in Money → Items (db.jobItems): the price is always the item's, so there is one price list.
// Owners and admins make and change them; everyone who works jobs reads them, prices only if they see prices.
// POST /jobs (jobflows.js) asks jobParts() for the lines and checklist a job starts with.
const MAX_SERVICES = 300, MAX_LINES = 30, MAX_STEPS = 40, MAX_PER_JOB = 10;

export function servicesModule({ db, save, rid, send, readJson, isAdmin, cleanText, broadcast, PJ, activeFlow, checklistItems = () => null, checklistName = () => null }) {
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
    const rows = [], steps = [];
    for (const s of list) {
      for (const l of s.lines) {
        const it = itemOf(ws, l.itemId);
        if (!it || it.archived) throw bad(`“${s.name}” uses ${it ? `“${it.name}”, which was archived` : 'an item that was deleted'}. Fix the service in Jobs → Services.`);
        rows.push({ id: rid(6), desc: it.name, qty: l.qty, unit: it.unit || '', price: it.price, ...(it.taxable === false ? { taxable: false } : {}), from: 'item:' + it.id, service: s.id });
      }
      // Its own steps, then its saved checklist's (JOBCARD-ROUND.md), each step once.
      const saved = s.checklistId ? checklistItems(ws, s.checklistId) : [];
      if (s.checklistId && !saved) throw bad(`“${s.name}” uses a checklist that was removed. Pick another in Jobs → Services.`);
      for (const x of [...s.checklist, ...saved]) if (!steps.includes(x)) steps.push(x);
    }
    return { serviceIds: list.map((s) => s.id), rows, steps, minutes: list.reduce((n, s) => n + (s.minutes || 0), 0) };
  }

  const tell = (ws) => broadcast(ws.id, { type: 'services' });

  async function route(req, res, ws, auth, b) {
    const m = req.method;
    const prices = PJ.seesPrices(ws.id, auth.memberId);
    try {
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

  return { route, jobParts, pub };
}
