// The time clock (the team audit, 2026-11-28, step 7): clock in and out, on a job (and its visit) or just on the clock,
// switching jobs, timesheets with a CSV for payroll, and fixing a forgotten clock-out. A job's costing counts clocked
// time when it has any; Hours shows it beside the plan.
// db.punches[id] = { id, wsId, memberId, in, out (null while running), recordId, visitId, note, editedBy, editedAt }.
// Each person has at most one running punch. Times are ms; days are the team's (teamDay).
const MAX_PUNCH_H = 24; // a fix can't make one punch longer than a day
const SHEET_DAYS = 62;

export function timeClockModule({ db, save, broadcast, rid, send, readJson, isAdmin, teamDay, PJ, jobLabel, cleanText, isDay }) {
  db.punches ||= {};
  const all = () => db.punches || (db.punches = {});
  const running = (wsId, memberId) => Object.values(all()).find((x) => x.wsId === wsId && x.memberId === memberId && !x.out) || null;
  const mins = (x, now = Date.now()) => Math.max(0, Math.round(((x.out || now) - x.in) / 60000));
  const dayOf = (x) => teamDay(x.wsId, x.in);
  const pub = (x) => {
    const rec = x.recordId && db.records[x.recordId];
    return { id: x.id, memberId: x.memberId, in: x.in, out: x.out || null, minutes: mins(x), day: dayOf(x), recordId: x.recordId || null, visitId: x.visitId || null, job: rec ? jobLabel(rec) : null, projectId: rec?.projectId || null, note: x.note || '', editedBy: x.editedBy || null, editedAt: x.editedAt || null };
  };
  const mineToday = (ws, memberId) => {
    const day = teamDay(ws.id);
    return Object.values(all()).filter((x) => x.wsId === ws.id && x.memberId === memberId && (dayOf(x) === day || !x.out)).sort((a, b) => a.in - b.in).map(pub);
  };
  const state = (ws, memberId) => { const r = running(ws.id, memberId); return { open: r ? pub(r) : null, today: mineToday(ws, memberId) }; };
  const tell = (ws) => broadcast(ws.id, { type: 'clock', forAdmins: true });

  // Labor on a job from the clock: minutes per person. null when the job has no punches (costing then uses visits).
  function jobMinutes(recId) {
    const by = new Map();
    let any = false;
    for (const x of Object.values(all())) {
      if (x.recordId !== recId) continue;
      any = true;
      by.set(x.memberId, (by.get(x.memberId) || 0) + mins(x));
    }
    return any ? by : null;
  }
  // Clocked minutes per person per day, for Hours.
  function clockedOn(wsId, days) {
    const out = new Map();
    for (const x of Object.values(all())) {
      if (x.wsId !== wsId) continue;
      const i = days.indexOf(dayOf(x));
      if (i < 0) continue;
      const row = out.get(x.memberId) || out.set(x.memberId, days.map(() => 0)).get(x.memberId);
      row[i] += mins(x);
    }
    return out;
  }

  async function route(req, res, ws, auth, b, c) {
    const m = req.method;
    const me = auth.memberId;
    if (!b && m === 'GET') return send(res, 200, state(ws, me));
    if (b === 'in' && m === 'POST') {
      const body = await readJson(req, 5_000);
      let recordId = null, visitId = null;
      if (body.recordId) {
        const rec = db.records[String(body.recordId)];
        if (!rec || rec.wsId !== ws.id || !PJ.recordAt(rec.id, ws.id, me)) return send(res, 404, { error: 'That job is gone, or isn’t one you can see.' });
        recordId = rec.id;
        if (body.visitId && Object.values(db.entries).some((e) => e.visitId === String(body.visitId) && e.recordId === rec.id)) visitId = String(body.visitId);
      }
      const now = Date.now();
      const r = running(ws.id, me);
      if (r && r.recordId === recordId) { if (visitId && !r.visitId) r.visitId = visitId; }
      else {
        if (r) r.out = now; // switching jobs: the one running ends now
        const x = { id: rid(), wsId: ws.id, memberId: me, in: now, out: null, recordId, visitId };
        all()[x.id] = x;
      }
      save();
      tell(ws);
      return send(res, 200, state(ws, me));
    }
    if (b === 'out' && m === 'POST') {
      const r = running(ws.id, me);
      if (!r) return send(res, 409, { error: 'You’re not on the clock.' });
      r.out = Date.now();
      save();
      tell(ws);
      return send(res, 200, state(ws, me));
    }
    // The timesheet: from–to (team days, up to two months). Owners and admins: everyone; members: their own.
    if (b === 'sheet' && m === 'GET') {
      const sp = new URL(req.url, 'http://x').searchParams;
      const today = teamDay(ws.id);
      const from = isDay(sp.get('from') || '') ? sp.get('from') : today, to = isDay(sp.get('to') || '') ? sp.get('to') : from;
      if (to < from || (Date.parse(to) - Date.parse(from)) / 864e5 > SHEET_DAYS) return send(res, 400, { error: `Pick up to ${SHEET_DAYS} days, the first before the last.` });
      const admin = isAdmin(auth);
      const people = (admin ? ws.members : ws.members.filter((x) => x.id === me)).map((x) => ({ id: x.id, name: x.name, minutes: 0, running: false, days: {}, punches: [] }));
      const by = new Map(people.map((x) => [x.id, x]));
      for (const x of Object.values(all())) {
        const p = x.wsId === ws.id && by.get(x.memberId);
        const d = p && dayOf(x);
        if (!p || d < from || d > to) continue;
        const px = pub(x);
        p.punches.push(px);
        p.minutes += px.minutes;
        p.days[d] = (p.days[d] || 0) + px.minutes;
        if (!x.out) p.running = true;
      }
      for (const p of people) p.punches.sort((a, b2) => a.in - b2.in);
      if (sp.get('csv') === '1') {
        const tz = ws.tz || 'UTC';
        const hm = (t) => (t ? new Date(t).toLocaleTimeString('en-US', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }) : '');
        const q = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
        // A cell that starts like a formula is read as text in a spreadsheet.
        const safe = (v) => q(/^[=+\-@]/.test(String(v)) ? "'" + v : v);
        const lines = [['Person', 'Date', 'In', 'Out', 'Hours', 'Job', 'Note'].join(',')];
        for (const p of people) for (const x of p.punches) lines.push([safe(p.name), x.day, hm(x.in), hm(x.out), (x.minutes / 60).toFixed(2), safe(x.job || ''), safe(x.note || '')].join(','));
        res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="timesheet-${from}-to-${to}.csv"` });
        return res.end(lines.join('\n') + '\n');
      }
      return send(res, 200, { from, to, people });
    }
    // Fixing a punch (a forgotten clock-out, the wrong job): owners and admins.
    const x = b && all()[b];
    if (!x || x.wsId !== ws.id) return send(res, 404, { error: 'That time is gone.' });
    if (m === 'PATCH') {
      if (!isAdmin(auth)) return send(res, 403, { error: 'Only team owners and admins change someone’s time.' });
      const body = await readJson(req, 5_000);
      const inAt = body.in !== undefined ? Number(body.in) : x.in;
      const outAt = body.out !== undefined ? (body.out === null ? null : Number(body.out)) : x.out;
      if (!Number.isFinite(inAt) || (outAt !== null && !Number.isFinite(outAt))) return send(res, 400, { error: 'Send the times as numbers.' });
      if (outAt !== null && outAt <= inAt) return send(res, 400, { error: 'A time can’t end before it starts.' });
      if ((outAt ?? Date.now()) - inAt > MAX_PUNCH_H * 3600e3) return send(res, 400, { error: `One time can’t be longer than ${MAX_PUNCH_H} hours.` });
      if (outAt === null && running(ws.id, x.memberId) && running(ws.id, x.memberId) !== x) return send(res, 409, { error: 'They’re already on the clock.' });
      if (body.recordId !== undefined) {
        const rec = body.recordId && db.records[String(body.recordId)];
        if (body.recordId && (!rec || rec.wsId !== ws.id)) return send(res, 404, { error: 'That job is gone.' });
        x.recordId = rec ? rec.id : null;
        x.visitId = null;
      }
      Object.assign(x, { in: inAt, out: outAt, editedBy: auth.member, editedAt: Date.now() });
      if (body.note !== undefined) x.note = cleanText(body.note, 200);
      save();
      tell(ws);
      return send(res, 200, { punch: pub(x) });
    }
    if (m === 'DELETE') {
      if (!isAdmin(auth)) return send(res, 403, { error: 'Only team owners and admins change someone’s time.' });
      delete all()[x.id];
      save();
      tell(ws);
      return send(res, 200, { ok: true });
    }
    return send(res, 405, { error: 'Method not allowed' });
  }
  return { route, state, jobMinutes, clockedOn, running: (wsId, memberId) => { const r = running(wsId, memberId); return r ? pub(r) : null; } };
}
