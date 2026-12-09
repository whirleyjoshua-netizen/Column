// Job time (the owner, 2026-12-09: "job time recording tool … for users to record time on a job, separate from a clock in
// to a timeclock"). Its own record, apart from the time clock's punches (server/timeclock.js), using the same rules:
// times in ms, days on the team's clock (teamDay), one entry no longer than a day, and a fix kept with who made it.
// db.jobTime[id] = { id, wsId, recordId, memberId, start, end (null while a timer runs), minutes (logged by hand),
//   day, note, billable, by, at, editedBy, editedAt }.
// A timer: one running per person; starting another job's stops it. It never touches the time clock.
// Logged by hand: minutes (or hours) on a day, today or before. Anyone who can see the job records their own time on
// it; owners and admins log, fix and delete anyone's. A job's costing counts each person's job time on it in place of
// their clocked time there (jobMinutes, merged in index.js).
const MAX_MIN = 24 * 60;
const SHEET_DAYS = 62;

export function jobTimeModule({ db, save, broadcast, rid, send, readJson, isAdmin, teamDay, PJ, jobLabel, cleanText, isDay }) {
  db.jobTime ||= {};
  const all = () => db.jobTime || (db.jobTime = {});
  const running = (wsId, memberId) => Object.values(all()).find((x) => x.wsId === wsId && x.memberId === memberId && x.start && !x.end) || null;
  const mins = (x, now = Date.now()) => (x.start ? Math.max(0, Math.round(((x.end || now) - x.start) / 60000)) : x.minutes || 0);
  const nameOf = (ws, id) => ws.members.find((m) => m.id === id)?.name || 'Someone';
  const pub = (ws, x) => {
    const rec = db.records[x.recordId];
    return { id: x.id, recordId: x.recordId, job: rec ? jobLabel(rec) : null, projectId: rec?.projectId || null, memberId: x.memberId, name: nameOf(ws, x.memberId),
      start: x.start || null, end: x.end || null, running: !!(x.start && !x.end), minutes: mins(x), day: x.day, note: x.note || '', billable: x.billable !== false,
      by: x.by || null, at: x.at, editedBy: x.editedBy || null, editedAt: x.editedAt || null };
  };
  const tell = (ws, recId) => broadcast(ws.id, { type: 'jobtime', recordId: recId || null });
  const sees = (ws, auth, recId) => { const rec = recId && db.records[String(recId)]; return rec && rec.wsId === ws.id && PJ.recordAt(rec.id, ws.id, auth.memberId) ? rec : null; };
  const mayChange = (auth, x) => isAdmin(auth) || x.memberId === auth.memberId;
  const bad = (m) => Object.assign(new Error(m), { status: 400 });
  // Minutes from { minutes } or { hours } ("1.5", "1:30").
  function minutesOf(body) {
    let n = null;
    if (body.minutes != null && body.minutes !== '') n = Number(body.minutes);
    else if (body.hours != null && body.hours !== '') {
      const s = String(body.hours).trim();
      const hm = /^(\d{1,2}):(\d{2})$/.exec(s);
      n = hm ? Number(hm[1]) * 60 + Number(hm[2]) : Number(s.replace(/[h\s]/gi, '')) * 60;
    }
    if (!Number.isFinite(n) || n <= 0) throw bad('How long? Enter the time, like 1.5 hours or 90 minutes.');
    n = Math.round(n);
    if (n > MAX_MIN) throw bad('One entry can’t be longer than a day.');
    return n;
  }

  // Each person's job time on a job, in minutes: null when it has none.
  function jobMinutes(recId) {
    const by = new Map();
    for (const x of Object.values(all())) if (x.recordId === recId) by.set(x.memberId, (by.get(x.memberId) || 0) + mins(x));
    return by.size ? by : null;
  }
  const mine = (ws, me) => {
    const r = running(ws.id, me);
    return { running: r ? pub(ws, r) : null };
  };

  async function route(req, res, ws, auth, b, c) {
    const m = req.method;
    const me = auth.memberId;
    const sp = new URL(req.url, 'http://x').searchParams;
    // A job's time: every entry on it, with totals per person and what's billable.
    if (!b && m === 'GET') {
      const recId = sp.get('recordId');
      if (!recId) return send(res, 200, mine(ws, me));
      const rec = sees(ws, auth, recId);
      if (!rec) return send(res, 404, { error: 'That job is gone, or isn’t one you can see.' });
      const entries = Object.values(all()).filter((x) => x.recordId === rec.id).map((x) => pub(ws, x)).sort((a, z) => (z.start || z.at) - (a.start || a.at));
      const people = new Map();
      for (const e of entries) { const p = people.get(e.memberId) || people.set(e.memberId, { memberId: e.memberId, name: e.name, minutes: 0 }).get(e.memberId); p.minutes += e.minutes; }
      return send(res, 200, { entries, people: [...people.values()].sort((a, z) => z.minutes - a.minutes), total: entries.reduce((n, e) => n + e.minutes, 0), billable: entries.filter((e) => e.billable).reduce((n, e) => n + e.minutes, 0), ...mine(ws, me) });
    }
    if (b === 'start' && m === 'POST') {
      const body = await readJson(req, 5_000);
      const rec = sees(ws, auth, body.recordId);
      if (!rec) return send(res, 404, { error: 'That job is gone, or isn’t one you can see.' });
      const now = Date.now();
      const r = running(ws.id, me);
      if (r && r.recordId === rec.id) return send(res, 200, mine(ws, me));
      if (r) { r.end = now; tell(ws, r.recordId); } // another job's timer stops
      const x = { id: rid(), wsId: ws.id, recordId: rec.id, memberId: me, start: now, end: null, day: teamDay(ws.id, now), note: cleanText(body.note, 300), billable: body.billable !== false, by: auth.member, at: now };
      all()[x.id] = x;
      save();
      tell(ws, rec.id);
      return send(res, 200, mine(ws, me));
    }
    if (b === 'stop' && m === 'POST') {
      const body = await readJson(req, 5_000).catch(() => ({}));
      const r = running(ws.id, me);
      if (!r) return send(res, 409, { error: 'No timer is running.' });
      r.end = Date.now();
      if (r.end - r.start > MAX_MIN * 60_000) r.end = r.start + MAX_MIN * 60_000; // a timer left on all night stops at a day
      if (body?.note !== undefined && String(body.note).trim()) r.note = cleanText(body.note, 300);
      save();
      tell(ws, r.recordId);
      return send(res, 200, { ...mine(ws, me), stopped: pub(ws, r) });
    }
    // Logged by hand.
    if (!b && m === 'POST') {
      const body = await readJson(req, 5_000);
      const rec = sees(ws, auth, body.recordId);
      if (!rec) return send(res, 404, { error: 'That job is gone, or isn’t one you can see.' });
      const who = body.memberId ? String(body.memberId) : me;
      if (who !== me && !isAdmin(auth)) return send(res, 403, { error: 'Only team owners and admins log time for someone else.' });
      if (!ws.members.some((x) => x.id === who)) return send(res, 404, { error: 'They’re not on the team.' });
      const today = teamDay(ws.id);
      const day = body.day == null || body.day === '' ? today : String(body.day);
      if (!isDay(day)) return send(res, 400, { error: 'Pick the day it was.' });
      if (day > today) return send(res, 400, { error: 'Time is logged for today or a day before.' });
      let minutes;
      try { minutes = minutesOf(body); } catch (e) { return send(res, e.status || 400, { error: e.message }); }
      const x = { id: rid(), wsId: ws.id, recordId: rec.id, memberId: who, start: null, end: null, minutes, day, note: cleanText(body.note, 300), billable: body.billable !== false, by: auth.member, at: Date.now() };
      all()[x.id] = x;
      save();
      tell(ws, rec.id);
      return send(res, 200, { entry: pub(ws, x) });
    }
    // A report: from–to (team days, up to two months), per person and job, with billable; ?csv=1. Owners and admins
    // everyone; members their own.
    if (b === 'sheet' && m === 'GET') {
      const today = teamDay(ws.id);
      const from = isDay(sp.get('from') || '') ? sp.get('from') : today, to = isDay(sp.get('to') || '') ? sp.get('to') : from;
      if (to < from || (Date.parse(to) - Date.parse(from)) / 864e5 > SHEET_DAYS) return send(res, 400, { error: `Pick up to ${SHEET_DAYS} days, the first before the last.` });
      const admin = isAdmin(auth);
      const people = (admin ? ws.members : ws.members.filter((x) => x.id === me)).map((x) => ({ memberId: x.id, name: x.name, minutes: 0, billable: 0, jobs: [], entries: [] }));
      const by = new Map(people.map((x) => [x.memberId, x]));
      for (const x of Object.values(all())) {
        const p = x.wsId === ws.id && by.get(x.memberId);
        if (!p || x.day < from || x.day > to) continue;
        const e = pub(ws, x);
        p.entries.push(e);
        p.minutes += e.minutes;
        if (e.billable) p.billable += e.minutes;
        const j = p.jobs.find((y) => y.recordId === e.recordId) || (p.jobs.push({ recordId: e.recordId, job: e.job, minutes: 0, billable: 0 }), p.jobs.at(-1));
        j.minutes += e.minutes;
        if (e.billable) j.billable += e.minutes;
      }
      for (const p of people) { p.entries.sort((a, z) => a.day.localeCompare(z.day)); p.jobs.sort((a, z) => z.minutes - a.minutes); }
      if (sp.get('csv') === '1') {
        const q = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
        const safe = (v) => q(/^[=+\-@]/.test(String(v)) ? "'" + v : v); // a cell that starts like a formula is read as text
        const lines = [['Person', 'Date', 'Job', 'Hours', 'Billable', 'Note'].join(',')];
        for (const p of people) for (const e of p.entries) lines.push([safe(p.name), e.day, safe(e.job || ''), (e.minutes / 60).toFixed(2), e.billable ? 'yes' : 'no', safe(e.note || '')].join(','));
        res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="job-time-${from}-to-${to}.csv"` });
        return res.end(lines.join('\n') + '\n');
      }
      return send(res, 200, { from, to, people });
    }
    // One entry: fixed or deleted by whoever it's for, or an owner or admin.
    const x = b && all()[b];
    if (!x || x.wsId !== ws.id) return send(res, 404, { error: 'That time is gone.' });
    if (m === 'PATCH') {
      if (!mayChange(auth, x)) return send(res, 403, { error: 'Only they, or an owner or admin, change their time.' });
      const body = await readJson(req, 5_000);
      try {
        if (x.start) {
          const start = body.start !== undefined ? Number(body.start) : x.start;
          const end = body.end !== undefined ? (body.end === null ? null : Number(body.end)) : x.end;
          if (!Number.isFinite(start) || (end !== null && !Number.isFinite(end))) throw bad('Send the times as numbers.');
          if (end !== null && end <= start) throw bad('A time can’t end before it starts.');
          if ((end ?? Date.now()) - start > MAX_MIN * 60_000) throw bad('One entry can’t be longer than a day.');
          if (end === null && running(ws.id, x.memberId) && running(ws.id, x.memberId) !== x) throw bad('They already have a timer running.');
          Object.assign(x, { start, end, day: teamDay(ws.id, start) });
        } else {
          if (body.minutes !== undefined || body.hours !== undefined) x.minutes = minutesOf(body);
          if (body.day !== undefined) {
            if (!isDay(String(body.day)) || String(body.day) > teamDay(ws.id)) throw bad('Time is logged for today or a day before.');
            x.day = String(body.day);
          }
        }
      } catch (e) { return send(res, e.status || 400, { error: e.message }); }
      if (body.note !== undefined) x.note = cleanText(body.note, 300);
      if (body.billable !== undefined) x.billable = body.billable !== false;
      Object.assign(x, { editedBy: auth.member, editedAt: Date.now() });
      save();
      tell(ws, x.recordId);
      return send(res, 200, { entry: pub(ws, x) });
    }
    if (m === 'DELETE') {
      if (!mayChange(auth, x)) return send(res, 403, { error: 'Only they, or an owner or admin, delete their time.' });
      delete all()[x.id];
      save();
      tell(ws, x.recordId);
      return send(res, 200, { ok: true });
    }
    return send(res, 405, { error: 'Method not allowed' });
  }
  return { route, jobMinutes, running: (ws, memberId) => { const r = running(ws.id, memberId); return r ? pub(ws, r) : null; } };
}
