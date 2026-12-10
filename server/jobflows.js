// Job Flows (the owner, 2026-11-24; docs/jobflows/CONTRACTS.md): a team names the way a kind of job goes (a flow,
// steps from a fixed menu) and every job runs on one. A flow is a draft its owners and admins edit and publish as
// versions that never change. A job's run is a campaign of kind 'job' whose steps are goals of kind 'step'; the
// one sweep that moves every job (jobSteps in index.js) finishes them, and each step is finished only by what it
// stands for really being true on the job (a client, its fields, a visit, the checklist, the signature, an invoice
// sent or paid, its tasks, a Done button). A run is never a campaign to anyone: it lives behind the job.
import crypto from 'node:crypto';
import { TRADES, FAMILIES, tradeType } from './trades.js';
import { TEMPLATES, openIssues, jobHooks } from './projects.js';

export const STEP_KINDS = ['client', 'details', 'book', 'remind', 'omw', 'work', 'signoff', 'quote', 'invoice', 'payment', 'review', 'tasks', 'campaign', 'gearOut', 'gearIn', 'custom'];
// Steps Kloomie does by itself (PHASE3.md §1): who they're for doesn't matter.
const AUTO_KINDS = ['remind', 'review'];
// Money steps: for owners and admins whatever a flow says (docs/jobflows/PHASE2.md §1.2, §4).
const MONEY_KINDS = ['quote', 'invoice', 'payment'];
const BILLING = ['hand', 'quote', 'auto'];
// 'steps' (the builder, 2026-11-29: billing out of the flow, "written way simpler … in money settings"): a flow with a
// Send the quote step is quote first; otherwise the team's Money setting says whether the invoice goes by itself.
const BILLING_IN = [...BILLING, 'steps'];
const MAX_DEFAULT_ITEMS = 50, MAX_ITEMS = 2000;
// What a customer sees and pays on a set of price lines, and nothing else: each row's description, quantity, unit,
// price and whether it's taxed, in order, plus the tax rate and discount. Row ids, cost and where a row came from
// are left out, so a job's lines and an invoice made from them (new row ids, no cost) compare equal
// (docs/jobflows/PHASE2.md §1.3).
export function priceKey(lines) {
  const rows = (Array.isArray(lines?.rows) ? lines.rows : []).filter((r) => !r?.optional || r.on).map((r) => [String(r?.desc ?? ''), Number(r?.qty) || 0, String(r?.unit ?? ''), Number(r?.price) || 0, r?.taxable === false ? 0 : 1]);
  const d = lines?.discount ? [lines.discount.type === 'percent' ? 'percent' : 'amount', Number(lines.discount.value) || 0] : null;
  return crypto.createHash('sha256').update(JSON.stringify([rows, Number(lines?.taxRate) || 0, d])).digest('hex').slice(0, 32);
}
const KIND_NAME = { remind: 'Visit reminder', omw: 'On my way', review: 'Review request', client: 'Add client info', details: 'Add job info', book: 'Book a visit', work: 'Do the work', signoff: 'Customer signs off', quote: 'Send the quote', invoice: 'Send the invoice', payment: 'Collect payment', tasks: 'Tasks', campaign: 'Run a campaign', gearOut: 'Gear check-out', gearIn: 'Gear check-in', custom: 'Step' };
const HOW = { remind: 'auto', omw: 'tap', review: 'auto', client: 'tap', details: 'tap', book: 'tap', work: 'tap', signoff: 'tap', quote: 'tap', invoice: 'hand', payment: 'auto', tasks: 'tap', campaign: 'auto', gearOut: 'tap', gearIn: 'tap', custom: 'hand' };
const ACTION = { remind: 'auto', omw: 'on-my-way', review: 'auto', client: 'pick-client', details: 'edit-fields', book: 'book-visit', work: 'checklist', signoff: 'sign', quote: 'quote', invoice: 'invoice', payment: 'payment', tasks: 'tasks', campaign: 'campaign', gearOut: 'gear-out', gearIn: 'gear-in', custom: 'done' };
const WHO = ['anyone', 'admins', 'role', 'member'];
const SENT = ['sent', 'viewed', 'partial', 'paid'];
const WAITING = { held: 'approval', zero: 'zero', owner: 'owner', refused: 'refused' };
const MAX_FLOWS = 50, MAX_STEPS = 30, MAX_COLUMNS = 30, KEY_MS = 10 * 60 * 1000;
// Jobs one Move my jobs here request moves (a test can make it small to see the rest counted).
const MOVE_MAX = (process.env.NODE_ENV !== 'production' && Number(process.env.JOBFLOWS_MOVE_MAX)) || 2000;

export const isJobRun = (c) => c?.kind === 'job';
// The owner's other board templates as flow boards (2026-11-29: "all the templates from the job trades and creative and
// etc."): a template's main list, made a job list (POST /projects { template, flowList }).
const OTHER_FAMILIES = [
  { key: 'creative', name: 'Creative & agencies', about: 'Client work, content and approvals' },
  { key: 'ops', name: 'Business operations', about: 'Projects, sales and the work you repeat' },
  { key: 'tech', name: 'Technology & software', about: 'Building and shipping software' },
  { key: 'start', name: 'Start blank', about: 'Your own phases from scratch' },
];
const OTHER_TPL = [
  { key: 'creative.projects', family: 'creative', name: 'Agency client work', icon: '🎨' },
  { key: 'ugc.content', family: 'creative', name: 'UGC content', icon: '🎬' },
  { key: 'team.projects', family: 'ops', name: 'Team projects', icon: '📋' },
  { key: 'crm.deals', family: 'ops', name: 'Sales deals', icon: '🤝' },
  { key: 'bids.bids', family: 'ops', name: 'Bids', icon: '📐' },
  { key: 'tech.work', family: 'tech', name: 'Software work', icon: '💻' },
  { key: 'jobs.jobs', family: 'start', name: 'Jobs & installs', icon: '🛠️', start: 'install' },
  { key: 'board.jobs', family: 'start', name: 'Blank job board', icon: '🗂️', start: 'service' },
];
const otherType = (key) => { const [tk, lk] = String(key).split('.'); return TEMPLATES[tk]?.types?.find((x) => x.key === lk) || null; };
export const isJobList = (t) => !!t && (t.key === 'jobs' || String(t.key || '').startsWith('trade_'));

export function jobFlowsModule(ctx) {
  const { mayItems = null, db, save, broadcast, rid, cleanText, readJson, send, isAdmin, PJ, toolsOf, goalsInOrder, tasksInOrder, applyTask, publicTask, canSeeTask, stepsSoon, sweepNow = (wsId) => stepsSoon(wsId), visitsOf, needsMet, noteWork = () => {}, invoiceTotals = () => ({ balance: 0, total: 0 }), invoiceUrl = () => null, flowTell = null, flowReach = () => 'No way to reach them', flowMsg = {}, customerOf = () => null, teamClock = () => ({}), teamReviewUrl = () => '', saveNow = async () => {}, sendable = () => true, shareRecord = null, quoteUrlOf = () => null, sendGate = null, custPreview = null, custDigest = null, notifyAdmins = () => {}, notify = () => {}, makeInvoice = null, sendInvoice = null, itemsTotals = () => ({ total: 0 }), priceChanged = () => {}, publicUrl = '', stock = null, geocode = async () => undefined, mapsOn = () => false, presetsOf = () => [], templateFor = () => null, campaignFromSnapshot = null, stockMove = null, memberMay = () => true } = ctx;
  // Test only: a step with this name makes building a run throw, so the failure path can be tested from outside.
  const FAIL_STEP = process.env.NODE_ENV !== 'production' ? process.env.JOBFLOWS_FAIL_STEP || '' : '';
  // Test only: the automatic invoice's send fails after the invoice is made (a crash between the two).
  const FAIL_SEND = process.env.NODE_ENV !== 'production' && process.env.JOBFLOWS_FAIL_SEND === '1';
  // Test only: a shorter day (follow-ups, review delays); the process dies right after a customer message is handed
  // over (before it's marked sent); a route that removes a job's runs from the data.
  const TESTING = process.env.NODE_ENV !== 'production';
  const DAY_MS = (TESTING && Number(process.env.JOBFLOWS_DAY_MS)) || 864e5;
  const CRASH_AFTER_SEND = TESTING && process.env.JOBFLOWS_CRASH_AFTER_SEND === '1';
  const TEST_DROP = TESTING && process.env.JOBFLOWS_TEST_DROP_RUN === '1';
  db.jobFlows ||= {};
  db.jobItems ||= {};
  db.jobFlowVersions ||= {};
  const SEND_KINDS = ['remind', 'review', 'quote', 'invoice', 'payment'];
  const keys = new Map(); // `${wsId}:${memberId}:${key}` → { sig, recordId, at }

  const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
  const copy = (x) => JSON.parse(JSON.stringify(x));
  const memberOf = (ws, id) => ws.members.find((m) => m.id === id);
  const fieldBy = (t, pred) => t?.fields.find(pred) || null;
  const filled = (v) => v != null && v !== '' && !(Array.isArray(v) && !v.length) && !(typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length);

  // ---------- definitions ----------
  function listOf(ws, auth, list) {
    const p = list && db.projects[list.projectId];
    const t = p && p.types.find((x) => x.id === list.typeId);
    if (!p || p.wsId !== ws.id || !PJ.sees(p, auth.memberId) || !isJobList(t)) throw bad('Pick a job list for this flow.');
    return { p, t };
  }
  function stageLabels(t) {
    const f = fieldBy(t, (x) => x.type === 'select' && ['status', 'stage'].includes(x.key)) || fieldBy(t, (x) => x.type === 'select');
    return f ? f.choices.map((c) => c.label) : [];
  }
  // A flow's columns (the owner, 2026-11-29: "the job flow dictates whats on the boards tab … the columns literal titles
  // need to be what was created in the job flow builder"). The flow keeps them, and every board on the flow shows them
  // (PJ.setStages: when it's published, and when a board is switched to it). A flow from before has its board's.
  const stageChoices = (t) => (PJ.stageField(t)?.choices || []).map((c) => ({ id: c.id, label: c.label, color: c.color }));
  function cleanColumns(raw, t) {
    const src = Array.isArray(raw) && raw.length ? raw : stageChoices(t);
    const ids = new Set(), names = new Set(), out = [];
    for (const c of src.slice(0, MAX_COLUMNS)) {
      const label = cleanText(c?.label, 60).trim();
      if (!label) continue;
      if (names.has(label.toLowerCase())) throw bad(`Two phases are called “${label}”.`);
      names.add(label.toLowerCase());
      const id = typeof c.id === 'string' && /^[\w-]{1,16}$/.test(c.id) && !ids.has(c.id) ? c.id : rid(6);
      ids.add(id);
      out.push({ id, label, color: cleanText(String(c.color || ''), 12) });
    }
    if (!out.length) throw bad('Give the flow at least one phase.');
    return out;
  }
  const colsOf = (body) => {
    if (body?.columns?.length) return body.columns;
    const p = db.projects[body?.list?.projectId];
    return stageChoices(p?.types.find((x) => x.id === body?.list?.typeId));
  };
  // A board's live flow (projects.js PATCH flowId): one published and not archived, else none.
  const boardFlow = (p) => { const f = p?.flowId && db.jobFlows[p.flowId]; return f && f.wsId === p.wsId && !f.archived && f.activeVersionId ? f : null; };
  // A flow's version may run on a job list: the one it was built on, or a job list on a board switched to it.
  const runsOn = (flow, version, p, t) => !!(p && t && isJobList(t) && ((version.body.list?.projectId === p.id && version.body.list?.typeId === t.id) || (boardFlow(p)?.id === flow.id && p.types.find(isJobList)?.id === t.id)));
  // The boards a published flow's columns go to: those switched to it, and the board it's built on when that one isn't
  // on another flow (it's put on this one, so a board is on one flow at a time).
  function syncBoards(flow, body) {
    const cols = colsOf(body);
    if (!cols.length) return;
    for (const p of Object.values(db.projects)) {
      if (p.wsId !== flow.wsId || p.archived) continue;
      const home = body.list?.projectId === p.id;
      const on = boardFlow(p);
      if (on ? on.id !== flow.id : !home || p.flowId === null) continue; // a board set to No flow stays so
      const t = home ? p.types.find((x) => x.id === body.list.typeId) : p.types.find(isJobList);
      if (!t || !isJobList(t)) continue;
      if (!on) p.flowId = flow.id;
      PJ.setStages(p, t, cols);
      boardOnFlow(p);
    }
  }
  // A flow's steps, cleaned. Ids stay as they were for steps the flow already had (versions keep their step ids);
  // `fresh` gives every step a new id (a copy). `labels`: the flow's columns' names (else the list's).
  function cleanSteps(ws, t, steps, known, fresh = false, labels = null) {
    if (!Array.isArray(steps) || !steps.length) throw bad('Give the flow at least one step.');
    if (steps.length > MAX_STEPS) throw bad(`A flow can have ${MAX_STEPS} steps.`);
    const stages = labels || stageLabels(t);
    const seen = new Set();
    return steps.map((s) => {
      if (!s || !STEP_KINDS.includes(s.kind)) throw bad(`“${cleanText(s?.kind, 30) || 'That'}” isn’t a step you can add yet.`);
      let id = !fresh && typeof s.id === 'string' && known.has(s.id) && !seen.has(s.id) ? s.id : rid(8);
      seen.add(id);
      const name = cleanText(s.name, 80).trim() || KIND_NAME[s.kind];
      // A money step that names nobody is for owners and admins; one that names anyone else is refused at publish.
      const w = s.who && typeof s.who === 'object' ? s.who : { type: MONEY_KINDS.includes(s.kind) || s.kind === 'campaign' ? 'admins' : 'anyone' };
      if (!WHO.includes(w.type)) throw bad('Pick who does each step.');
      const who = { type: w.type };
      if (w.type === 'role') {
        if (!(ws.roles || []).some((r) => r.id === w.id)) throw bad(`The role for “${name}” isn’t one of your team’s roles.`);
        who.id = w.id;
      }
      if (w.type === 'member') {
        if (!memberOf(ws, w.id)) throw bad(`The person for “${name}” isn’t on your team.`);
        who.id = w.id;
      }
      let stage = null;
      if (s.stage) {
        stage = stages.find((l) => l.toLowerCase() === String(s.stage).trim().toLowerCase()) || null;
        if (!stage) throw bad(`“${cleanText(s.stage, 40)}” isn’t a stage on this job list.`);
      }
      const st = s.settings && typeof s.settings === 'object' ? s.settings : {};
      const settings = {};
      if (s.kind === 'details' && Array.isArray(st.fields)) settings.fields = st.fields.map(String).filter((k) => t.fields.some((f) => f.key === k)).slice(0, 20);
      if (s.kind === 'book' && st.visitKind) settings.visitKind = cleanText(st.visitKind, 40);
      if (s.kind === 'work' && st.photos) settings.photos = true;
      // Phase 4: stock used off Inventory when the work is done (checked at publish).
      if (s.kind === 'work' && st.useStock) { settings.useStock = true; settings.fromPlace = cleanText(String(st.fromPlace ?? ''), 40); }
      if (s.kind === 'tasks') {
        settings.tasks = (Array.isArray(st.tasks) ? st.tasks : []).map((x) => cleanText(x, 200).trim()).filter(Boolean).slice(0, 20);
        // Or a saved bundle's tasks, copied in when the flow is published (PHASE4.md §3).
        if (st.bundleId) settings.bundleId = cleanText(String(st.bundleId), 40);
        if (!settings.tasks.length && !settings.bundleId) throw bad(`Give “${name}” at least one task.`);
      }
      if (s.kind === 'campaign' && st.templateId) settings.templateId = cleanText(String(st.templateId), 40);
      // Phase 3 settings are kept as given on a draft and checked at publish (checkPublish).
      const raw = (k) => (st[k] === undefined ? undefined : typeof st[k] === 'string' ? cleanText(st[k], 300) : Array.isArray(st[k]) ? st[k].slice(0, 10).map(Number) : st[k]);
      if (s.kind === 'remind' || s.kind === 'omw') { if (st.visitKind) settings.visitKind = cleanText(st.visitKind, 40); }
      if (s.kind === 'review') { if (st.delayHours !== undefined) settings.delayHours = Number(st.delayHours); if (st.url) settings.url = raw('url'); }
      if (s.kind === 'quote') { if (st.email !== undefined) settings.email = st.email !== false; if (st.followUpDays !== undefined) settings.followUpDays = Number(st.followUpDays); }
      if (s.kind === 'invoice' && st.email !== undefined) settings.email = st.email !== false;
      if (s.kind === 'payment' && st.reminders !== undefined) settings.reminders = Array.isArray(st.reminders) ? st.reminders.slice(0, 10).map(Number) : [];
      // PHASE3B.md §2: each message an automatic step sends is 'auto' or 'ask'; left out (every version before) = ask.
      if (SEND_KINDS.includes(s.kind) && st.send !== undefined) settings.send = typeof st.send === 'string' ? st.send.slice(0, 10) : 'bad';
      // Phase 4 (PHASE4.md §5b): the gear a check-out needs, kept as given on a draft and checked at publish.
      if (s.kind === 'gearOut') settings.items = (Array.isArray(st.items) ? st.items : []).slice(0, 20).map((x) => ({ itemId: cleanText(String(x?.itemId ?? ''), 40), qty: Number(x?.qty) }));
      if (s.kind === 'custom') {
        settings.text = cleanText(st.text, 2000);
        settings.checklist = (Array.isArray(st.checklist) ? st.checklist : []).map((x) => cleanText(x, 120).trim()).filter(Boolean).slice(0, 20);
      }
      return { id, kind: s.kind, name, who, how: HOW[s.kind], canSkip: s.canSkip === true, stage, settings };
    });
  }
  // What the flow asks for in each phase, on top of the board's (docs/jobflows/PHASE-FIELDS.md): stage label → fields
  // by key, each required or not. Stages take the list's spelling; fields the list doesn't have are dropped.
  function cleanPhases(t, raw, labels = null) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const stages = labels || stageLabels(t), out = {};
    for (const [k, l] of Object.entries(raw).slice(0, 40)) {
      const stage = stages.find((x) => x.toLowerCase() === String(k).trim().toLowerCase());
      if (!stage) throw bad(`“${cleanText(k, 40)}” isn’t a stage on this job list.`);
      const seen = new Set();
      const fields = (Array.isArray(l) ? l : []).slice(0, 30).map((x) => ({ key: String(x?.key ?? ''), req: x?.req === true }))
        .filter((x) => t.fields.some((f) => f.key === x.key) && !seen.has(x.key) && seen.add(x.key));
      if (fields.length) out[stage] = [...(out[stage] || []), ...fields].slice(0, 30);
    }
    return out;
  }
  const knownIds = (flow) => new Set([...(flow?.draft?.steps || []), ...Object.values(db.jobFlowVersions).filter((v) => v.flowId === flow?.id).flatMap((v) => v.body.steps)].map((s) => s.id));
  function cleanBody(ws, auth, input, flow) {
    const prev = flow?.draft || {};
    const list = input.list !== undefined ? input.list : prev.list;
    const { t } = listOf(ws, auth, list);
    const pick = (k, dflt) => (input[k] !== undefined ? input[k] : prev[k] !== undefined ? prev[k] : dflt);
    // Billing, default items and due days are kept as given on a draft (within size limits) and checked at publish.
    const billing = cleanText(String(pick('billing', 'hand') ?? 'hand'), 20) || 'hand';
    const items = (Array.isArray(pick('items', [])) ? pick('items', []) : []).slice(0, MAX_DEFAULT_ITEMS + 50).map((x) => ({ itemId: cleanText(String(x?.itemId ?? ''), 40), qty: Number(x?.qty) }));
    const dd = pick('dueDays', null);
    // A draft with no columns yet (from before) takes its board's; a new board for it keeps the ones it had.
    const columns = cleanColumns(input.columns !== undefined ? input.columns : input.list !== undefined && prev.list?.projectId !== list.projectId ? null : prev.columns, t);
    const labels = columns.map((c) => c.label);
    const body = {
      list: { projectId: list.projectId, typeId: list.typeId },
      columns,
      whoCreates: pick('whoCreates', 'admins') === 'everyone' ? 'everyone' : 'admins',
      billing, items, dueDays: dd === null || dd === '' ? null : Number(dd), stack: pick('stack', false) === true,
      steps: cleanSteps(ws, t, input.steps !== undefined ? input.steps : prev.steps, knownIds(flow), false, labels),
      phases: cleanPhases(t, pick('phases', {}), labels),
    };
    // With automatic billing the (one) Invoice step runs by itself.
    for (const st of body.steps) if (st.kind === 'invoice') st.how = billingOf(body, ws) === 'auto' ? 'auto' : HOW.invoice;
    return body;
  }
  // The team's job billing (Money → Brand & look): { auto, dueDays }. Unset, it's automatic if one of its flows was.
  const jobBillingOf = (ws) => {
    const x = ws?.settings?.jobBilling;
    if (x) return { auto: !!x.auto, dueDays: Number.isInteger(x.dueDays) ? x.dueDays : null };
    return { auto: Object.values(db.jobFlowVersions).some((v) => v.wsId === ws?.id && v.body?.billing === 'auto'), dueDays: null };
  };
  // How a flow's jobs are billed: its own setting (older flows, the API), or from its steps and the team's setting.
  function billingOf(body, ws) {
    const b = body?.billing || 'hand';
    if (b !== 'steps') return b;
    const kinds = (body.steps || []).map((x) => x.kind);
    if (kinds.includes('quote')) return 'quote';
    return jobBillingOf(ws).auto && kinds.filter((k) => k === 'invoice').length === 1 ? 'auto' : 'hand';
  }
  // The checks a draft must pass to be published (PHASE2.md §1.2).
  function checkPublish(ws, body) {
    if (!BILLING_IN.includes(body.billing)) throw bad('Pick how jobs on this flow are billed: by hand, quote first, or automatically.');
    const b = billingOf(body, ws);
    if (!BILLING.includes(b)) throw bad('Pick how jobs on this flow are billed: by hand, quote first, or automatically.');
    const kinds = body.steps.map((x) => x.kind);
    const quotes = kinds.filter((k) => k === 'quote').length, invoices = kinds.filter((k) => k === 'invoice').length;
    if (b === 'quote') {
      if (quotes !== 1) throw bad('A quote-first flow has one Send the quote step.');
      if (!invoices) throw bad('A quote-first flow needs an invoice step after the quote.');
      if (kinds.indexOf('quote') > kinds.indexOf('invoice')) throw bad('The quote comes before the invoice.');
    } else if (quotes) throw bad('Only a quote-first flow has a quote step. Change its billing to Quote first.');
    if (b === 'auto' && invoices !== 1) throw bad('An automatic-billing flow has exactly one invoice step.');
    for (const st of body.steps) if (MONEY_KINDS.includes(st.kind) && st.who?.type !== 'admins') throw bad(`“${st.name}” is for owners and admins: money steps can’t go to anyone else.`);
    if (body.items.length > MAX_DEFAULT_ITEMS) throw bad(`A flow can have ${MAX_DEFAULT_ITEMS} default items.`);
    const seen = new Set();
    for (const x of body.items) {
      const it = db.jobItems[x.itemId];
      if (!it || it.wsId !== ws.id) throw bad('One of the default items isn’t on your Items list.');
      if (it.archived) throw bad(`“${it.name}” was archived. Take it off the default items or restore it.`);
      if (seen.has(x.itemId)) throw bad(`“${it.name}” is in the default items twice. Change its quantity instead.`);
      seen.add(x.itemId);
      if (!(Number.isFinite(x.qty) && x.qty > 0 && x.qty <= 1e6)) throw bad(`Give “${it.name}” a quantity above 0.`);
    }
    if (body.dueDays !== null && !(Number.isInteger(body.dueDays) && body.dueDays >= 0 && body.dueDays <= 120)) throw bad('Invoices are due 0 to 120 days after they’re made.');
    for (const st of body.steps) {
      const x = st.settings || {};
      if (x.send !== undefined && !['auto', 'ask'].includes(x.send)) throw bad(`“${st.name}”: send by itself, or ask first.`);
      if (st.kind === 'review') {
        if (x.delayHours !== undefined && !(Number.isInteger(x.delayHours) && x.delayHours >= 0 && x.delayHours <= 168)) throw bad(`“${st.name}” waits 0 to 168 hours.`);
        if (x.url !== undefined && !/^https:\/\/[^\s]+$/i.test(String(x.url))) throw bad(`“${st.name}”: the review link must start with https://`);
      }
      if (st.kind === 'quote' && x.followUpDays !== undefined && !(Number.isInteger(x.followUpDays) && x.followUpDays >= 0 && x.followUpDays <= 30)) throw bad(`“${st.name}” follows up after 0 to 30 days.`);
      if (st.kind === 'gearOut') {
        const items = x.items || [];
        if (!items.length || items.length > 10) throw bad(`“${st.name}” checks out 1 to 10 kinds of gear.`);
        const seen = new Set();
        for (const it of items) {
          const inv = db.invItems?.[it.itemId];
          if (!inv || inv.wsId !== ws.id || inv.archived) throw bad(`“${st.name}”: one of its gear items isn’t in your Inventory.`);
          if (inv.track !== 'units') throw bad(`“${st.name}”: ${inv.name} is counted stock, not gear tracked one by one.`);
          if (seen.has(it.itemId)) throw bad(`“${st.name}” lists ${inv.name} twice. Change how many instead.`);
          seen.add(it.itemId);
          if (!(Number.isInteger(it.qty) && it.qty >= 1 && it.qty <= 20)) throw bad(`“${st.name}”: check out 1 to 20 of ${inv.name}.`);
        }
      }
      if (st.kind === 'payment' && x.reminders !== undefined) {
        const r = x.reminders;
        if (r.length > 3 || !r.every((d, i) => Number.isInteger(d) && d >= 1 && d <= 60 && (i === 0 || d > r[i - 1]))) throw bad(`“${st.name}”: up to 3 reminders, each 1 to 60 days past due, in order.`);
      }
    }
  }
  // Phase 4 (PHASE4.md §3, §5): what a version copies in when it's published, so a later change to the saved bundle
  // or campaign doesn't change it, and the checks for stock and Campaign steps.
  function snapshotSteps(ws, auth, body) {
    for (const st of body.steps) {
      const x = st.settings || (st.settings = {});
      if (st.kind === 'tasks' && x.bundleId) {
        const all = presetsOf(ws.id);
        const b = all.find((y) => y.id === x.bundleId && y.kind === 'bundle');
        if (!b) throw bad(`The saved bundle for “${st.name}” is gone. Pick another, or write its tasks.`);
        // Saved tasks are the team's (everyone sees the same list). A bundle missing one of its tasks isn't copied in part.
        const picked = (b.steps || []).map((y) => all.find((z) => z.id === y.presetId));
        if (picked.some((z) => !z)) throw bad(`The bundle “${b.name}” uses a saved task that was deleted. Fix the bundle first.`);
        const texts = picked.map((z) => cleanText(z.text || z.name, 200).trim()).filter(Boolean);
        if (!texts.length) throw bad(`The bundle “${b.name}” has no tasks.`);
        if (texts.length > 20) throw bad(`The bundle “${b.name}” has ${texts.length} tasks; a Tasks step holds 20.`);
        x.tasks = texts;
        x.bundleFrom = { id: b.id, name: b.name || 'Bundle' };
      }
      if (st.kind === 'campaign') {
        if (st.who?.type !== 'admins') throw bad(`“${st.name}” makes a campaign in an owner’s or admin’s name, so it’s for owners and admins.`);
        const t = x.templateId && templateFor(ws, auth, x.templateId);
        if (!t) throw bad(`Pick a saved campaign for “${st.name}”.`);
        const { wsId, ...snap } = copy(t);
        x.template = snap;
        x.templateFrom = { id: t.id, name: t.name };
      }
      if (st.kind === 'work' && x.useStock) {
        if (!toolsOf(ws).inventory) throw bad(`“${st.name}” uses stock from Inventory. Turn the Inventory tool on first (Apps & Integrations → Kloomie apps).`);
        const pl = db.invPlaces?.[x.fromPlace];
        if (!pl || pl.wsId !== ws.id) throw bad(`Pick the Inventory place “${st.name}” uses stock from.`);
      }
    }
  }
  // Gear steps pair in order: a check-in needs a check-out before it with no other check-in between; two check-outs
  // in a row are one step with both (PHASE4.md §5b). Both need the Inventory tool.
  function checkGear(ws, body) {
    let open = false;
    for (const st of body.steps) {
      if (st.kind !== 'gearOut' && st.kind !== 'gearIn') continue;
      if (!toolsOf(ws).inventory) throw bad('Gear steps use Inventory. Turn the Inventory tool on first (Apps & Integrations → Kloomie apps).');
      if (st.kind === 'gearOut') { if (open) throw bad(`“${st.name}” comes right after another check-out. Put both in one check-out, or check the gear in between.`); open = true; }
      else { if (!open) throw bad(`“${st.name}” needs a Gear check-out before it.`); open = false; }
    }
  }
  const versionsOf = (flow) => Object.values(db.jobFlowVersions).filter((v) => v.flowId === flow.id).sort((a, b) => a.n - b.n);
  const activeVersion = (flow) => (flow?.activeVersionId ? db.jobFlowVersions[flow.activeVersionId] : null);
  const publicVersion = (v) => v && { id: v.id, n: v.n, body: v.body, publishedAt: v.publishedAt, publishedBy: v.publishedBy };
  const publicFlow = (flow, admin) => ({ id: flow.id, name: flow.name, icon: flow.icon, archived: !!flow.archived, ...(admin && flow.fromStart ? { fromStart: flow.fromStart } : {}), activeVersionId: flow.activeVersionId, version: publicVersion(activeVersion(flow)), ...(admin ? { draft: flow.draft, createdAt: flow.createdAt, updatedAt: flow.updatedAt } : {}) });
  // Who's named on a step now: a person who left or a role that's gone leaves it to owners and admins.
  function whoNow(ws, step) {
    const w = step.who || { type: 'anyone' };
    if (w.type === 'member') { const m = memberOf(ws, w.id); return m ? { type: 'member', id: m.id, name: m.name } : { type: 'member', id: w.id, fallback: 'admins' }; }
    if (w.type === 'role') { const r = (ws.roles || []).find((x) => x.id === w.id); return r ? { type: 'role', id: r.id, name: r.name } : { type: 'role', id: w.id, fallback: 'admins' }; }
    return { type: w.type };
  }
  function mayAct(ws, auth, step) {
    if (isAdmin(auth)) return true;
    const w = whoNow(ws, step);
    if (w.fallback || w.type === 'admins') return false;
    if (w.type === 'member') return w.id === auth.memberId;
    if (w.type === 'role') return (memberOf(ws, auth.memberId)?.roleIds || []).includes(w.id);
    return true; // anyone who may edit the job: the route has already checked the job, its project and the members switch
  }

  // ---------- runs ----------
  const runsOf = (recordId) => Object.values(db.campaigns).filter((c) => isJobRun(c) && c.recordId === recordId).sort((a, b) => a.createdAt - b.createdAt);
  const activeRun = (recordId) => runsOf(recordId).find((c) => c.status === 'active') || null;
  // The run a job shows: the one going, else the last one that wasn't cancelled, else the last.
  const shownRun = (recordId) => { const all = runsOf(recordId); return all.find((c) => c.status === 'active') || all.filter((c) => c.status !== 'cancelled').at(-1) || all.at(-1) || null; };
  const stepGoals = (c) => goalsInOrder(c).filter((g) => g.kind === 'step');
  const recOf = (c) => { const r = c && db.records[c.recordId]; return r && r.wsId === c.wsId ? r : null; };
  const typeOfRec = (rec) => { const p = db.projects[rec.projectId]; return p && p.types.find((x) => x.id === rec.typeId); };
  const runInvoices = (c, rec) => Object.values(db.invoices || {}).filter((i) => i.recordId === rec.id && i.status !== 'void' && (i.createdAt || 0) >= c.createdAt);
  const itemsField = (t) => fieldBy(t, (f) => f.type === 'items');
  const versionOf = (c) => db.jobFlowVersions[c?.versionId] || null;
  // The invoices a run's payment step is about: its invoice step's bound one, else every non-void invoice of the run.
  function payInvoices(c, rec) {
    const ig = stepGoals(c).find((x) => x.step?.kind === 'invoice' && x.invoiceId && db.invoices?.[x.invoiceId]?.status !== 'void');
    return ig ? [db.invoices[ig.invoiceId]] : runInvoices(c, rec).sort((a, b) => a.createdAt - b.createdAt);
  }
  // The quote on a run's job, as the Quote step reads it: the accepted quote is the price (PHASE2.md §1.3).
  function quoteNow(c, rec) {
    const t = typeOfRec(rec);
    const lines = itemsField(t) ? rec.values[itemsField(t).id] : null;
    const a = rec.answer;
    const fresh = a && (a.at || 0) >= c.createdAt;
    let status = rec.share ? (rec.share.viewedAt ? 'viewed' : 'sent') : 'draft';
    let met = false;
    if (a && !fresh) status = 'stale';
    else if (a?.act === 'decline') status = 'declined';
    else if (a?.act === 'accept') {
      const k = priceKey(a.lines);
      met = priceKey(lines) === k || runInvoices(c, rec).some((i) => (i.createdAt || 0) >= a.at && priceKey(i.lines) === k);
      status = met ? 'accepted' : 'changed';
    }
    return { status, met, lines, answer: fresh ? a : null };
  }

  // What a step stands for, true or not, from the job as it is now. Changes nothing.
  function stepCondition(g, rec) {
    const c = db.campaigns[g.campaignId];
    const t = typeOfRec(rec);
    if (!c || !t) return false;
    const v = (f) => (f ? rec.values[f.id] : undefined);
    const s = g.step || {};
    switch (s.kind) {
      case 'client': {
        const id = v(fieldBy(t, (f) => f.type === 'contact'));
        return !!id && db.contacts?.[id]?.wsId === rec.wsId;
      }
      case 'details': {
        const keys = s.settings?.fields || [];
        if (!keys.length) return !!g.marked;
        return keys.every((k) => filled(v(fieldBy(t, (f) => f.key === k))));
      }
      case 'book': {
        const kind = (s.settings?.visitKind || '').toLowerCase();
        return visitsOf(rec.id).some((x) => !kind || String(x.kind || '').toLowerCase() === kind);
      }
      case 'work': {
        const cl = v(fieldBy(t, (f) => f.type === 'checklist'));
        const items = cl?.items || [];
        const ticked = fieldBy(t, (f) => f.type === 'checklist') ? items.length > 0 && items.every((i) => i.done || i.skip) : !!g.marked; // a step not needed counts (tests/job_tasks.mjs)
        const photos = !s.settings?.photos || filled(v(fieldBy(t, (f) => f.key === 'after') || fieldBy(t, (f) => f.type === 'files')));
        // An issue not yet dispo'd holds the work open while it isn't finished; once finished, a new issue doesn't roll it
        // back (forward only, no rollback: tests/job_issues.mjs).
        return ticked && photos && (!!g.finished || !openIssues(rec).length);
      }
      case 'signoff': {
        const sig = v(fieldBy(t, (f) => f.type === 'signature'));
        return !!(sig && sig.name && sig.image);
      }
      case 'quote': return quoteNow(c, rec).met;
      case 'remind': case 'review': return ['sent', 'unsure'].includes(g.msg?.state);
      case 'omw': {
        const kind = (s.settings?.visitKind || '').toLowerCase();
        return Object.values(db.entries || {}).some((e) => e.recordId === rec.id && e.visitId && (e.omw || 0) >= c.createdAt && (!kind || String(e.visit || '').toLowerCase() === kind));
      }
      case 'invoice': {
        const bound = g.invoiceId && db.invoices?.[g.invoiceId];
        if (bound && bound.status !== 'void') return SENT.includes(bound.status);
        return runInvoices(c, rec).some((i) => SENT.includes(i.status));
      }
      case 'payment': {
        const ig = stepGoals(c).find((x) => x.step?.kind === 'invoice' && x.invoiceId && db.invoices?.[x.invoiceId]?.status !== 'void');
        if (ig) return db.invoices[ig.invoiceId].status === 'paid';
        const all = runInvoices(c, rec); // non-void, made since the run started; a draft is still owed
        return all.length > 0 && all.every((i) => i.status === 'paid');
      }
      case 'tasks': return tasksInOrder(g).length > 0;
      case 'campaign': return g.campaign?.state === 'made' && db.campaigns[g.campaign.id]?.status === 'done';
      case 'gearOut': {
        const items = s.settings?.items || [];
        return items.length > 0 && items.every((x) => gotFor(c, g, rec, x.itemId) >= x.qty);
      }
      case 'gearIn': {
        // Once done it stays done (g.inHeld) until reopened: round B's gear going out doesn't undo check-in A.
        if (g.inHeld) return true;
        const out = pairOut(c, g);
        return !!out && metNow(out) && !unitsOnJob(rec).some((u) => u.status === 'out');
      }
      case 'custom': return !!g.marked && (s.settings?.checklist || []).every((_, i) => !!g.checks?.[i]);
      default: return false;
    }
  }
  // ---------- fields per phase (docs/jobflows/PHASE-FIELDS.md) ----------
  // The required fields left empty in the given phases (stage labels) of a job: the board's for every flow, and the
  // flow's own (body: a version's body) when there is one. [{ id, name, stage }].
  function phaseMissing(t, rec, stages, body) {
    const sf = fieldBy(t, (x) => x.type === 'select' && ['status', 'stage'].includes(x.key)) || fieldBy(t, (x) => x.type === 'select');
    if (!sf || !stages.length) return [];
    const out = [], seen = new Set();
    for (const label of stages) {
      const ch = sf.choices.find((c) => c.label.toLowerCase() === String(label).toLowerCase());
      const want = [...(ch ? t.phaseFields?.[ch.id] || [] : []).map((x) => ({ f: t.fields.find((f) => f.id === x.id), req: x.req })),
        ...(body?.phases?.[ch?.label || label] || []).map((x) => ({ f: t.fields.find((f) => f.key === x.key), req: x.req }))];
      for (const { f, req } of want) if (req && f && !seen.has(f.id) && !filled(rec.values[f.id])) { seen.add(f.id); out.push({ id: f.id, name: f.name, stage: ch?.label || label }); }
    }
    return out;
  }
  // The phases a step that sets a stage takes its job out of: from the stage the step before it left the job at
  // (the nearest earlier step with one, else the list's first) up to the one before its own.
  function phasesLeft(c, g, t) {
    const stages = stageLabels(t);
    const to = g.step?.stage ? stages.findIndex((x) => x.toLowerCase() === g.step.stage.toLowerCase()) : -1;
    if (to < 0) return [];
    const before = stepGoals(c).filter((x) => x.order < g.order && x.step?.stage).at(-1);
    const from = before ? stages.findIndex((x) => x.toLowerCase() === before.step.stage.toLowerCase()) : 0;
    return from >= 0 && from < to ? stages.slice(from, to) : [];
  }
  // A step not yet finished that would move its job on waits for what the phases it leaves still need. A finished
  // one stays finished when a phase asks for more later (the jobs past it don't move back).
  function stepPhaseMissing(g, rec) {
    const c = db.campaigns[g.campaignId];
    const t = typeOfRec(rec);
    if (!c || !t || g.finished || !g.step?.stage) return [];
    return phaseMissing(t, rec, phasesLeft(c, g, t), versionOf(c)?.body);
  }
  // The phases a job passes moving from one stage to a later one (from up to the one before to), for stageGate.
  function moveMissing(rec, fromLabel, toLabel) {
    const t = typeOfRec(rec);
    const stages = stageLabels(t);
    const i = stages.findIndex((x) => x.toLowerCase() === String(fromLabel || '').toLowerCase()), j = stages.findIndex((x) => x.toLowerCase() === String(toLabel || '').toLowerCase());
    if (!t || i < 0 || j <= i) return [];
    const run = activeRun(rec.id);
    return phaseMissing(t, rec, stages.slice(i, j), run ? versionOf(run)?.body : null);
  }
  // What the current step waits for: its own condition, then the fields its phase still needs (both, when both).
  const curMissing = (g, rec) => {
    const pm = stepPhaseMissing(g, rec);
    if (!pm.length) return missing(g, rec);
    return stepCondition(g, rec) ? phaseText(pm) : `${missing(g, rec)}. ${phaseText(pm)}`;
  };
  const phaseText = (miss) => { const by = new Map(); for (const x of miss) by.set(x.stage, [...(by.get(x.stage) || []), x.name]); return [...by].map(([st, n]) => `Still to fill in for ${st}: ${n.join(', ')}`).join('; '); };
  // goalMet for a step goal: its condition, its tasks, its needs and its phase's fields. No job → not met.
  function stepMet(g) {
    const c = db.campaigns[g.campaignId];
    const rec = recOf(c);
    if (!rec) return false;
    return stepCondition(g, rec) && tasksInOrder(g).every((t) => t.done || t.skipped) && needsMet(g) && !stepPhaseMissing(g, rec).length;
  }
  const metNow = (g) => !!g.skipped || stepMet(g);
  function missing(g, rec) {
    const s = g.step || {};
    const t = typeOfRec(rec);
    switch (s.kind) {
      case 'client': return 'No client on the job yet';
      case 'details': { const names = (s.settings?.fields || []).map((k) => fieldBy(t, (f) => f.key === k)).filter((f) => f && !filled(rec.values[f.id])).map((f) => f.name); return names.length ? 'Still to fill in: ' + names.join(', ') : 'Waiting for Done'; }
      case 'book': return s.settings?.visitKind ? `No ${s.settings.visitKind} visit booked` : 'No visit booked';
      case 'work': return 'The checklist isn’t all ticked' + (s.settings?.photos ? ', or the after photos are missing' : '');
      case 'signoff': return 'The customer hasn’t signed';
      case 'remind': case 'review': return g.waitReason || 'Kloomie sends it by itself';
      case 'omw': return 'Nobody has tapped On my way yet';
      case 'quote': { const q = quoteNow(db.campaigns[g.campaignId], rec); return q.status === 'declined' ? 'The customer declined: send a new quote' : q.status === 'changed' ? 'The lines changed after it was accepted: send a new quote' : q.status === 'viewed' ? 'The customer opened it: waiting for them to accept' : q.status === 'sent' ? 'Waiting for the customer to accept' : 'Quote not sent yet'; }
      case 'invoice': return 'No invoice sent';
      case 'payment': return 'Not paid yet';
      case 'tasks': { const left = tasksInOrder(g).filter((x) => !x.done && !x.skipped).length; return `${left} task${left === 1 ? '' : 's'} left`; }
      case 'campaign': { const k = g.campaign?.state === 'made' && db.campaigns[g.campaign.id]; return k ? `Waiting for the campaign “${k.name}” to be done` : 'A campaign is made when this step comes up'; }
      case 'gearOut': {
        const c = db.campaigns[g.campaignId];
        const rows = gearSheet(c, g, rec).items.filter((x) => x.got < x.need);
        const short = rows.find((x) => x.free.length < x.need - x.got);
        if (short) return `Only ${short.free.length} ${short.free.length === 1 ? short.name : short.name + 's'} available, ${short.need - short.got} needed`;
        return 'Gear to check out: ' + rows.map((x) => `${x.name} ${x.got} of ${x.need}`).join(' · ');
      }
      case 'gearIn': {
        const c = db.campaigns[g.campaignId];
        const out = pairOut(c, g);
        if (!out || !metNow(out)) return 'Waiting for the gear to go out first';
        return 'Still out: ' + unitsOnJob(rec).filter((u) => u.status === 'out').map((u) => u.name).join(', ');
      }
      case 'custom': { const left = (s.settings?.checklist || []).filter((_, i) => !g.checks?.[i]).length; return !g.marked ? 'Waiting for Done' : `${left} checklist item${left === 1 ? '' : 's'} left`; }
      default: return 'Not done';
    }
  }
  // ---------- gear (PHASE4.md §5b) ----------
  // Inventory is the one home for gear; these only read its units and their ledger. A check-out's round starts when
  // the run did, or at the fixed end (g.roundEnd) of the check-in before it; none yet means the round hasn't started.
  const unitsOnJob = (rec) => Object.values(db.invUnits || {}).filter((u) => u.wsId === rec.wsId && u.jobId === rec.id);
  function roundStart(c, g) {
    const gs = stepGoals(c), i = gs.indexOf(g);
    for (let j = i - 1; j >= 0; j--) if (gs[j].step?.kind === 'gearIn') return gs[j].roundEnd || null;
    return c.createdAt;
  }
  // A check-in's check-out: the nearest one before it (none if another check-in comes first).
  function pairOut(c, g) {
    const gs = stepGoals(c), i = gs.indexOf(g);
    for (let j = i - 1; j >= 0; j--) { if (gs[j].step?.kind === 'gearOut') return gs[j]; if (gs[j].step?.kind === 'gearIn') return null; }
    return null;
  }
  // Where a check-out's round ends: the fixed end of the check-in that closes it, once it has one (else open).
  function roundEndOf(c, g) {
    const gs = stepGoals(c), i = gs.indexOf(g);
    for (let j = i + 1; j < gs.length; j++) { if (gs[j].step?.kind === 'gearIn') return gs[j].roundEnd || null; if (gs[j].step?.kind === 'gearOut') return null; }
    return null;
  }
  // Different units of an item checked out to this job within the round, from the ledger (out, back and out is one).
  function gotFor(c, g, rec, itemId) {
    const from = roundStart(c, g);
    if (from == null) return 0;
    const to = roundEndOf(c, g);
    const seen = new Set();
    for (const m of Object.values(db.invMoves || {})) if (m.kind === 'checkout' && m.wsId === rec.wsId && m.jobId === rec.id && m.itemId === itemId && m.at >= from && (to == null || m.at <= to)) seen.add(m.unitId);
    return seen.size;
  }
  // What a gear step's sheet shows: what's needed (a check-out's), what's out on the job, notes. Never costs.
  function gearSheet(c, g, rec) {
    const byAge = (a, b) => a.createdAt - b.createdAt;
    const items = g.step.kind !== 'gearOut' ? [] : (g.step.settings?.items || []).map((x) => ({
      itemId: x.itemId, name: db.invItems?.[x.itemId]?.name || 'Gear that was deleted', need: x.qty, got: gotFor(c, g, rec, x.itemId),
      free: Object.values(db.invUnits || {}).filter((u) => u.wsId === rec.wsId && u.itemId === x.itemId && u.status === 'available').sort(byAge).map((u) => ({ id: u.id, name: u.name })),
    }));
    const on = unitsOnJob(rec).sort(byAge);
    const out = on.filter((u) => u.status === 'out').map((u) => ({ unitId: u.id, name: u.name, item: db.invItems?.[u.itemId]?.name || '', memberId: u.memberId || null }));
    const notes = g.step.kind !== 'gearIn' ? [] : on.filter((u) => u.status === 'lost' || u.status === 'repair').map((u) => `${u.name} ${u.status === 'lost' ? 'reported lost' : 'in repair'}`);
    return { items, out, notes };
  }
  // The run card's line: what's out on the job now, by item ("Gear out: Pressure washer, Ladder ×3"), or null.
  function gearLine(rec) {
    const n = new Map();
    for (const u of unitsOnJob(rec)) if (u.status === 'out') { const k = db.invItems?.[u.itemId]?.name || 'Gear'; n.set(k, (n.get(k) || 0) + 1); }
    return n.size ? 'Gear out: ' + [...n].map(([k, v]) => (v > 1 ? `${k} ×${v}` : k)).join(', ') : null;
  }

  // The run as the job's page shows it, for this person: no invoice numbers or money, only the tasks they may see.
  function runView(ws, auth, c) {
    if (!c) return null;
    const rec = recOf(c);
    const flow = db.jobFlows[c.flowId];
    const goals = stepGoals(c);
    let current = null;
    const steps = goals.map((g) => {
      const met = rec ? metNow(g) : false;
      const state = g.skipped ? 'skipped' : met ? 'done' : !current ? 'current' : 'waiting';
      if (state === 'current') current = g;
      const s = g.step;
      const out = { id: s.id, goalId: g.id, name: s.name, kind: s.kind, how: s.how, state, who: whoNow(ws, s), mayAct: mayAct(ws, auth, s), canSkip: !!s.canSkip, stage: s.stage || null, cycle: (g.reopens || 0) + (g.finished ? 1 : 0) };
      if (g.skipped) Object.assign(out, { skipReason: g.skipReason || '', skippedAt: g.skippedAt || null });
      if (s.kind === 'custom') Object.assign(out, { text: s.settings?.text || '', checklist: (s.settings?.checklist || []).map((text, i) => ({ text, done: !!g.checks?.[i] })), marked: !!g.marked });
      if (s.kind === 'details') out.fields = s.settings?.fields || [];
      if (['book', 'remind', 'omw'].includes(s.kind) && s.settings?.visitKind) out.visitKind = s.settings.visitKind; // which visit it's about
      if (s.kind === 'quote' && rec) {
        const q = quoteNow(c, rec);
        out.quote = !isAdmin(auth) ? { status: q.status } : {
          status: q.status, total: itemsTotals(q.lines).total || 0, answeredBy: q.answer?.name || null, reason: q.answer?.reason || '',
          url: rec.share?.token ? `${publicUrl}/q/${rec.share.token}` : null, mayRequote: c.status !== 'cancelled' && !runInvoices(c, rec).length,
          ...(rec.quoteLook ? { number: rec.quoteLook.number } : {}),
        };
        // How the customer answered (owners and admins): what they accepted, when, and how (PHASE3B.md §3).
        if (isAdmin(auth) && rec.answer) out.answer = { act: rec.answer.act, method: rec.answer.method || null, name: rec.answer.name || '', at: rec.answer.at, reason: rec.answer.reason || '', ...(rec.answer.lines ? { lines: rec.answer.lines, total: rec.answer.total } : {}), ...(rec.answer.signature ? { signature: true } : {}) };
      }
      if (AUTO_KINDS.includes(s.kind)) {
        out.auto = true;
        out.sent = ['sent', 'unsure'].includes(g.msg?.state) ? { at: g.msg.at, ...(g.msg.state === 'unsure' ? { unsure: true } : {}) } : null;
        if (g.msg?.state === 'unsure') out.note = `May not have gone: ${g.msg.reason || 'the email service failed'}`;
        out.waiting = state === 'current' ? g.waitReason || null : null;
        if (isAdmin(auth) && g.msg?.via) out.sentTo = g.msg.via;
      }
      if (g.skippedBy === 'kloomie') out.skippedBy = 'kloomie';
      if (g.pending && isAdmin(auth)) out.pending = pendingOut(g.pending);
      if (s.kind === 'quote' && (s.settings?.followUpDays || 0) > 0) out.followUp = { days: s.settings.followUpDays, sentAt: ['sent', 'unsure'].includes(g.followed?.state) ? g.followed.at : null };
      if (s.kind === 'quote' && isAdmin(auth) && rec?.share) {
        const tk = rec.share.token;
        if (g.quoteTold?.token === tk) out.told = { state: g.quoteTold.state, ...(g.quoteTold.via ? { via: g.quoteTold.via } : {}), ...(g.quoteTold.reason ? { reason: g.quoteTold.reason } : {}) };
        else if (g.quoteBlocked?.token === tk) out.told = { state: 'blocked', reason: g.quoteBlocked.reason };
      }
      if (s.kind === 'payment' && (s.settings?.reminders || []).length) {
        const inv = rec && payInvoices(c, rec)[0];
        const hist = (inv && g.reminded?.[inv.id]) || {};
        out.reminders = s.settings.reminders.map((d) => ({ days: d, sentAt: ['sent', 'unsure'].includes(hist[d]?.state) ? hist[d].at : null, ...(hist[d]?.state === 'passed' ? { passed: true } : {}) }));
      }
      if (s.kind === 'invoice' && s.how === 'auto') {
        out.auto = true;
        if (isAdmin(auth)) {
          const inv = g.invoiceId && db.invoices?.[g.invoiceId];
          out.waiting = state === 'done' ? null : WAITING[g.auto?.state] || null;
          out.invoice = inv && inv.status !== 'void' ? inv.number : null;
          if (g.auto?.reason) out.reason = g.auto.reason;
        }
      }
      if ((s.kind === 'gearOut' || s.kind === 'gearIn') && rec) out.gear = gearSheet(c, g, rec);
      if (s.kind === 'campaign') { const k = g.campaign?.state === 'made' && db.campaigns[g.campaign.id]; if (k) out.campaign = { id: k.id, name: k.name, status: k.status }; }
      if (s.kind === 'work' && s.settings?.useStock) out.stock = { used: g.stockUsed?.used || [], notes: g.stockUsed?.notes || [] };
      if (s.kind === 'tasks') {
        const all = tasksInOrder(g);
        const seen = all.filter((x) => canSeeTask(auth, x));
        Object.assign(out, { tasks: seen.map((x) => ({ id: x.id, text: x.text, done: !!x.done, skipped: !!x.skipped, assigneeId: x.assigneeId || null })), more: all.length - seen.length });
      }
      return out;
    });
    const cur = current && steps.find((x) => x.goalId === current.id);
    return {
      id: c.id, recordId: c.recordId, flowId: c.flowId, flowName: flow?.name || c.flowName || 'Flow', icon: flow?.icon || '', versionId: c.versionId, versionN: c.versionN,
      status: c.status, startedAt: c.createdAt, gearLine: rec ? gearLine(rec) : null, done: steps.filter((x) => x.state === 'done' || x.state === 'skipped').length, total: steps.length, steps,
      current: cur ? { stepId: cur.id, name: cur.name, kind: cur.kind, action: ACTION[cur.kind], missing: rec ? curMissing(current, rec) : '' } : null,
      phases: versionOf(c)?.body?.phases || {},
      next: cur ? { stepId: cur.id, action: ACTION[cur.kind] } : null,
    };
  }
  const summary = (ws, auth, c) => { const v = runView(ws, auth, c); return v && { id: v.id, flowId: v.flowId, flowName: v.flowName, versionN: v.versionN, status: v.status, done: v.done, total: v.total, current: v.current && { stepId: v.current.stepId, name: v.current.name, kind: v.current.kind, action: v.current.action, mayAct: !!v.steps.find((x) => x.id === v.current.stepId)?.mayAct } }; };
  const tell = (c) => broadcast(c.wsId, { type: 'jobrun', recordId: c.recordId, runId: c.id, campaignId: c.id });

  // A run of a flow's version on a job: the campaign and its step goals (a Tasks step's tasks too). buildRun writes
  // nothing, so a throw leaves nothing behind; commitRun only puts what was built in place.
  function buildRun(ws, auth, rec, flow, version) {
    const now = Date.now();
    const c = {
      id: rid(), wsId: ws.id, kind: 'job', recordId: rec.id, flowId: flow.id, flowName: flow.name, versionId: version.id, versionN: version.n,
      ownerId: auth.memberId, by: auth.member, createdAt: now, name: `${flow.name} · ${PJ.recName(db.projects[rec.projectId], rec) || 'job'}`.slice(0, 80),
      brief: '', start: null, end: null, color: 'teal', status: 'active', private: false, memberIds: [], assigneeId: null, outcomes: [], methods: [], cast: [], inOrder: false, channelId: null, stackId: null, lastReportAt: null,
    };
    const goals = [], tasks = [];
    // The flow's default items: refused if one was archived or is gone; put on the job only if its lines are empty,
    // when the run is kept (commitRun), never with cost (PHASE2.md §2.2).
    let lines = null;
    const defaults = version.body.items || [];
    if (defaults.length) {
      const rows = defaults.map((x) => {
        const it = db.jobItems[x.itemId];
        if (!it || it.wsId !== ws.id || it.archived) throw bad(`“${flow.name}” uses ${it && it.wsId === ws.id ? `“${it.name}”, which was archived` : 'an item that was deleted'}. Update the flow and publish it again.`);
        return { id: rid(6), desc: it.name, qty: x.qty, unit: it.unit || '', price: it.price, ...(it.taxable === false ? { taxable: false } : {}), from: 'item:' + it.id };
      });
      const f = itemsField(typeOfRec(rec));
      if (f && linesEmpty(rec.values[f.id])) lines = { fieldId: f.id, value: { rows, taxRate: 0 } };
    }
    version.body.steps.forEach((step, i) => {
      if (FAIL_STEP && step.name === FAIL_STEP) throw new Error('Job Flows test: the run failed to build');
      const g = { id: rid(), wsId: ws.id, campaignId: c.id, by: auth.member, createdAt: now, title: step.name, due: null, kind: 'step', target: 1, counts: null, order: i + 1, stage: step.stage || null, staged: false, step: copy(step), marked: null, checks: [], needs: [] };
      goals.push(g);
      for (const text of step.kind === 'tasks' ? step.settings?.tasks || [] : []) {
        tasks.push(applyTask({ id: rid(), wsId: ws.id, by: auth.member, memberId: auth.memberId, createdAt: now, text: '', done: false, doneAt: null, due: null, priority: 0, goalId: g.id, assigneeId: null, recordId: rec.id }, { text }));
      }
    });
    return { c, goals, tasks, lines, recordId: rec.id };
  }
  const linesEmpty = (v) => !v || typeof v !== 'object' || !Array.isArray(v.rows) || !v.rows.some((r) => r && (r.desc || r.price));
  function commitRun(run) {
    const rec = db.records[run.recordId];
    if (rec && !rec.onFlowSince) rec.onFlowSince = run.c.createdAt; // never cleared: the team-wide messages stay off (PHASE3.md §4)
    if (run.lines && rec) { rec.values[run.lines.fieldId] = run.lines.value; rec.updatedAt = Date.now(); }
    db.campaigns[run.c.id] = run.c;
    for (const g of run.goals) db.goals[g.id] = g;
    for (const t of run.tasks) db.tasks[t.id] = t;
  }
  // The sweep before the answer, so what a step action answers is what's kept (status, stage, events), as the person.
  const settle = (ws, auth) => sweepNow(ws.id, auth.member, auth.memberId);
  function afterStart(ws, auth, c, tasks) {
    for (const t of tasks) noteWork(t, null);
    save();
    for (const t of tasks) broadcast(ws.id, { type: 'task', task: publicTask(t) });
    tell(c);
    settle(ws, auth);
  }
  // A job a person may see and act on (its project, the members switch is the route's): null if not.
  function jobAt(ws, auth, id) {
    const at = PJ.recordAt(String(id || ''), ws.id, auth.memberId);
    return at && isJobList(at.t) ? at : null;
  }
  // The step a Done/skip names, in the job's going run.
  function stepAt(c, stepId) { return stepGoals(c).find((g) => g.step?.id === stepId) || null; }
  const currentGoal = (c) => stepGoals(c).find((g) => !metNow(g)) || null;
  function note(rec, text, by) { PJ.recordActivity(rec.id, { kind: 'note', note: text, by }); }
  // A new quote (PHASE2.md §1.3), one rule for the route and for a change order's extra work (projects.js, through
  // jobHooks): the last answer goes to the timeline, the old link is turned off, and the quote step is open again,
  // until the run has an invoice.
  function requoteJob(ws, rec, auth) {
    if (!isAdmin(auth)) return { error: 'Only owners and admins send a new quote.', status: 403 };
    const run = activeRun(rec.id);
    const g = run && stepGoals(run).find((x) => x.step?.kind === 'quote');
    if (!g) return { error: 'This job’s flow has no quote step.', status: 404 };
    if (runInvoices(run, rec).length) return { error: 'This job has an invoice. Void the invoice first to send a new quote.', status: 409 };
    const a = rec.answer;
    if (a) note(rec, `New quote. The last one was ${a.act === 'accept' ? 'accepted' : 'declined'} by ${a.name || 'the customer'}${a.reason ? ': ' + a.reason : ''}`, auth.member);
    else note(rec, 'New quote', auth.member);
    rec.answer = null;
    rec.share = null;
    rec.quoteLook = null; // a New quote takes the settings as they are now (PHASE3B.md §3)
    if (g.skipped) Object.assign(g, { skipped: false, skipReason: null, skippedById: null, skippedAt: null });
    rec.updatedAt = Date.now();
    save();
    PJ.recordNews(rec, 'record.updated', auth.member);
    tell(run);
    settle(ws, auth);
    return { ok: true };
  }
  jobHooks.requote = requoteJob;

  // ---------- the Jobs list ----------
  function jobsList(ws, auth, q = {}) {
    const out = [];
    const reach = isAdmin(auth) || memberMay(ws, auth, 'contacts');
    for (const p of Object.values(db.projects)) {
      if (p.wsId !== ws.id || !PJ.sees(p, auth.memberId)) continue;
      const lists = p.types.filter(isJobList);
      if (!lists.length) continue;
      for (const rec of Object.values(db.records)) {
        if (rec.projectId !== p.id) continue;
        const t = lists.find((x) => x.id === rec.typeId);
        if (!t || !PJ.seesJob(rec, auth.memberId, p, t)) continue;
        const run = shownRun(rec.id);
        if (q.flow && run?.flowId !== q.flow) continue;
        const cf = fieldBy(t, (f) => f.type === 'contact');
        const contact = cf && db.contacts?.[rec.values[cf.id]];
        // The list's columns (the owner, 2026-11-29: "like spreadsheet"): the kind of job, its services, who's on it.
        const kf = fieldBy(t, (f) => f.key === 'kind' && f.type === 'select');
        const crew = t.fields.filter((f) => f.type === 'person').flatMap((f) => [].concat(rec.values[f.id] || [])).map((id) => ws.members.find((x) => x.id === id)?.name).filter(Boolean);
        const sf = fieldBy(t, (f) => f.type === 'select' && ['status', 'stage'].includes(f.key));
        const df = fieldBy(t, (f) => f.key === 'scheduled');
        const name = PJ.recName(p, rec) || '';
        if (q.q && !name.toLowerCase().includes(String(q.q).toLowerCase())) continue;
        out.push({
          id: rec.id, projectId: p.id, typeId: t.id, list: t.name, name,
          // Members get the client's name only (PHASE4.md): the phone and email come one job at a time (GET /jobs/:id/client,
          // as the job's card shows them), unless they're owners, admins or may use Contacts.
          client: contact && contact.wsId === ws.id ? { id: contact.id, name: contact.name || contact.company || '', ...(reach ? { phone: contact.phone || '', email: contact.email || '' } : {}) } : null,
          kind: kf ? kf.choices.find((c) => c.id === rec.values[kf.id])?.label || '' : '',
          services: (rec.serviceIds || []).map((id) => db.services?.[id]).filter(Boolean).map((x) => ({ id: x.id, name: x.name, icon: x.icon || '' })),
          crew: [...new Set(crew)],
          dirId: ctx.jobDir?.of(ws, rec)?.id || null,
          stage: sf ? sf.choices.find((c) => c.id === rec.values[sf.id])?.label || '' : '',
          scheduled: df ? rec.values[df.id] || null : null,
          run: run ? summary(ws, auth, run) : null,
          ...(isAdmin(auth) && itemsField(t) ? { total: itemsTotals(rec.values[itemsField(t).id]).total || 0 } : {}),
          legacy: !activeRun(rec.id) && Object.values(db.campaigns).some((c) => !isJobRun(c) && c.type !== 'checklist' && c.recordId === rec.id),
          chatId: rec.chatId || null,
          updatedAt: rec.updatedAt,
        });
        if (out.length >= 2000) break;
      }
    }
    return out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  // ---------- Jobs → Overview and Clients (PHASE5.md §1–2) ----------
  // The pipeline in counts, over exactly the jobs the Jobs list gives this person. No amounts, for anyone.
  const PIPE = ['quote', 'book', 'invoice', 'payment'];
  // A job on a board and not on a flow counts by its stage (the team audit, 2026-11-28, step 3: ten jobs on the boards
  // showed as 0 in every box). To quote: before a quote, with none out waiting. To book: ready, with no visit coming.
  // To invoice: the work's done, with no invoice. Waiting for payment: invoiced, or an invoice not paid yet.
  const PIPE_STAGES = {
    quote: ['lead', 'new lead', 'estimate', 'measure booked', 'measured'],
    book: ['new', 'approved', 'ordered', 'booked', 'call in'],
    invoice: ['done', 'complete', 'completed', 'installed', 'delivered', 'dropped off'],
    payment: ['invoiced'],
  };
  function boardPipe(j, today) {
    const rec = db.records[j.id];
    const s = String(j.stage || '').trim().toLowerCase();
    if (!rec || !s) return null;
    const invs = Object.values(db.invoices || {}).filter((i) => i.recordId === rec.id && i.status !== 'void');
    if (invs.some((i) => ['sent', 'viewed', 'partial', 'overdue'].includes(i.status))) return 'payment';
    if (PIPE_STAGES.payment.includes(s)) return 'payment';
    if (PIPE_STAGES.invoice.includes(s)) return invs.length ? null : 'invoice';
    if (PIPE_STAGES.quote.includes(s)) return rec.share && !rec.answer ? null : 'quote';
    if (PIPE_STAGES.book.includes(s)) return visitsOf(rec.id).some((v) => !v.done && v.date >= today) ? null : 'book';
    return null;
  }
  function overview(ws, auth) {
    const today = teamClock(ws).today;
    const lists = { quote: [], book: [], today: [], invoice: [], payment: [] };
    for (const j of jobsList(ws, auth)) {
      const k = j.run?.status === 'active' ? j.run.current?.kind : j.run ? null : boardPipe(j, today);
      if (PIPE.includes(k)) lists[k].push(j.id);
      if (visitsOf(j.id).some((v) => v.date === today && !v.done)) lists.today.push(j.id);
    }
    return { counts: Object.fromEntries(Object.entries(lists).map(([k, v]) => [k, v.length])), lists };
  }
  // Everyone you work for: the clients of the jobs this person sees, and (owners and admins) the team's client groups,
  // with their jobs; owners and admins also get open quotes, unpaid invoices and the balance owed (members: prices).
  function clients(ws, auth) {
    const admin = isAdmin(auth);
    const by = new Map();
    const row = (c) => by.get(c.id) || by.set(c.id, { id: c.id, name: c.name || c.company || '', company: c.company || '', jobs: 0, open: 0, last: null, ...(admin ? { quotes: 0, invoices: 0, balance: 0 } : {}) }).get(c.id);
    const jobsOf = new Map(); // contact id → its job records this person sees
    for (const p of Object.values(db.projects)) {
      if (p.wsId !== ws.id || !PJ.sees(p, auth.memberId)) continue;
      for (const t of p.types.filter(isJobList)) {
        const cf = fieldBy(t, (f) => f.type === 'contact');
        if (!cf) continue;
        for (const rec of Object.values(db.records)) {
          if (rec.projectId !== p.id || rec.typeId !== t.id || !PJ.seesJob(rec, auth.memberId, p, t)) continue;
          const c = db.contacts?.[rec.values[cf.id]];
          if (!c || c.wsId !== ws.id) continue;
          const r = row(c);
          r.jobs++;
          const run = shownRun(rec.id);
          if (!run || run.status !== 'done') r.open++;
          if (!r.last || rec.createdAt > r.last) r.last = rec.createdAt;
          (jobsOf.get(c.id) || jobsOf.set(c.id, []).get(c.id)).push(rec);
        }
      }
    }
    if (admin) {
      const groups = new Set(Object.values(db.contactGroups || {}).filter((g) => g.wsId === ws.id && /^(clients|customers)$/i.test(String(g.name || '').trim())).map((g) => g.id));
      if (groups.size) for (const c of Object.values(db.contacts || {})) if (c.wsId === ws.id && (c.groups || []).some((g) => groups.has(g))) row(c);
      for (const r of by.values()) {
        for (const rec of jobsOf.get(r.id) || []) if (rec.share && !(rec.share.expiresAt && rec.share.expiresAt < Date.now()) && !rec.answer) r.quotes++;
      }
      for (const inv of Object.values(db.invoices || {})) {
        if (inv.wsId !== ws.id || !['sent', 'viewed', 'partial'].includes(inv.status)) continue;
        const r = by.get(inv.to?.contactId);
        if (!r) continue;
        const bal = invoiceTotals(inv).balance || 0;
        if (bal > 0) { r.invoices++; r.balance += bal; }
      }
    }
    return [...by.values()].sort((x, y) => x.name.localeCompare(y.name));
  }

  // ---------- members see only their own jobs: the run's part (PHASE5.md §5) ----------
  // Who the job's run's current step is for, or null.
  function currentWho(rec) {
    const run = rec && activeRun(rec.id);
    const g = run && currentGoal(run);
    return g?.step?.who || null;
  }
  // After each sweep: a run whose current step (or status) changed may give or take the job from members.
  const runMemo = new Map();
  function reseeRuns(wsId) {
    for (const c of Object.values(db.campaigns)) {
      if (c.wsId !== wsId || !isJobRun(c)) continue;
      const key = `${c.status}:${c.status === 'active' ? currentGoal(c)?.id || '' : ''}`;
      if (runMemo.get(c.id) === key) continue;
      const first = !runMemo.has(c.id);
      runMemo.set(c.id, key);
      if (!first || Date.now() - (c.createdAt || 0) < 60_000) { const rec = recOf(c); if (rec) PJ.reseeJob(rec); }
    }
  }

  // ---------- Move my jobs here (PHASE5.md §6) ----------
  // The ready-made starts (the app's New flow sheet reads them from here).
  const STARTS = {
    blank: { label: 'Blank (one step to start)', steps: [['custom', 'First step', null, { text: '' }]] },
    service: { label: 'Service call', steps: [['client'], ['details', null, null, { fields: ['address'] }], ['book', null, 'Scheduled'], ['work', null, 'Done'], ['signoff'], ['invoice', null, 'Invoiced'], ['payment', null, 'Paid']] },
    install: { label: 'Measure, then install', steps: [['client'], ['book', 'Book the measure', null, { visitKind: 'Measure' }], ['details', null, null, { fields: ['address'] }], ['book', 'Book the install', 'Scheduled', { visitKind: 'Install' }], ['work', null, 'Done'], ['signoff'], ['invoice', null, 'Invoiced'], ['payment', null, 'Paid']] },
    cleaning: { label: 'Cleaning visit', steps: [['client'], ['details', null, null, { fields: ['address'] }], ['book', null, 'Scheduled'], ['work', 'Clean', 'Done'], ['invoice', null, 'Invoiced'], ['payment', null, 'Paid']] },
  };
  // One step per phase (any board, the owner's other templates): each phase's work, moving the job to the next.
  STARTS.phases = { label: 'One step per phase', steps: null };
  const startList = () => Object.entries(STARTS).map(([key, x]) => ({ key, label: x.label }));
  // A start's steps for a list: stages only where the list has them, fields only the list's own.
  function startSteps(key, t, ws = null) {
    const stages = stageLabels(t);
    const keys = new Set((t?.fields || []).map((f) => f.key));
    if (key === 'phases') {
      // The phases in a line: side ones (On hold, Lost, Declined…) aren't where the work goes next.
      const line = stages.filter((l) => !/hold|lost|declin|expired|paus|not a fit|no bid|cancel|retired/i.test(l));
      return line.slice(0, -1).map((l, i) => ({ kind: 'custom', name: l.slice(0, 80), stage: line[i + 1], who: { type: 'anyone' }, canSkip: false, settings: { text: 'What this phase needs done. Tick it when it’s done.' } }));
    }
    const out = STARTS[key].steps.map(([kind, name, stage, settings]) => ({
      kind, name: name || KIND_NAME[kind], stage: stage ? stages.find((l) => l.toLowerCase() === stage.toLowerCase()) || null : null,
      who: { type: MONEY_KINDS.includes(kind) ? 'admins' : 'anyone' }, canSkip: false,
      settings: kind === 'details' ? { fields: (settings?.fields || []).filter((k) => keys.has(k)) } : { ...(settings || {}) },
    }));
    // The team's customer-message switches become steps, asking first (the owner: confirm anything to a customer).
    if (ws?.custMsgs?.reminders) { const i = out.findIndex((x) => x.kind === 'book'); if (i >= 0) out.splice(i + 1, 0, { kind: 'remind', name: KIND_NAME.remind, stage: null, who: { type: 'anyone' }, canSkip: false, settings: { send: 'ask' } }); }
    if (ws?.custMsgs?.reviews) out.push({ kind: 'review', name: KIND_NAME.review, stage: null, who: { type: 'anyone' }, canSkip: false, settings: { send: 'ask' } });
    return out;
  }
  const suggestedStart = (t) => ({ service: 'service', install: 'install', cleaning: 'cleaning' })[TRADES[t?.trade]?.family] || 'service';
  const isLegacy = (rec) => !activeRun(rec.id) && Object.values(db.campaigns).some((c) => !isJobRun(c) && c.type !== 'checklist' && c.recordId === rec.id);
  const stageOfRec = (t, rec) => { const sf = fieldBy(t, (f) => f.type === 'select' && ['status', 'stage'].includes(f.key)); return sf ? sf.choices.find((c) => c.id === rec.values[sf.id])?.label || null : null; };
  function moveInfo(ws, auth) {
    const lists = [];
    for (const p of Object.values(db.projects)) {
      if (p.wsId !== ws.id || p.archived || !PJ.sees(p, auth.memberId)) continue;
      for (const t of p.types.filter(isJobList)) {
        let notOnFlow = 0, legacy = 0;
        const stages = {};
        for (const rec of Object.values(db.records)) {
          if (rec.projectId !== p.id || rec.typeId !== t.id || activeRun(rec.id) || runsOf(rec.id).some((c) => c.status === 'done')) continue;
          notOnFlow++;
          if (isLegacy(rec)) legacy++;
          const st = stageOfRec(t, rec) || '';
          stages[st] = (stages[st] || 0) + 1;
        }
        if (!notOnFlow) continue;
        const flows = Object.values(db.jobFlows).filter((f) => f.wsId === ws.id && !f.archived && activeVersion(f) && runsOn(f, activeVersion(f), p, t)).map((f) => ({ id: f.id, name: f.name, icon: f.icon }));
        lists.push({ projectId: p.id, typeId: t.id, board: p.name, list: t.name, notOnFlow, legacy, stages, flows, suggested: suggestedStart(t) });
      }
    }
    return { lists, starts: startList() };
  }
  // A job moved onto a flow: the run at the step for its stage. Steps before it met or skipped (no events: their kept
  // finished state is set here), nothing sent, nothing made; the landed step waits for a person (c.moved.hold) and a
  // send it would make by itself asks first, this once. Built and kept in one synchronous turn, so overlapping moves
  // can't give a job two runs.
  const MOVE_REASON = 'Before the move to Job Flows';
  // Test only: a job with this name makes its move fail after the run is kept, so the rollback can be tested.
  const FAIL_MOVE = process.env.NODE_ENV !== 'production' ? process.env.JOBFLOWS_FAIL_MOVE || '' : '';
  function moveOne(ws, auth, rec, flow, version) {
    const t = typeOfRec(rec);
    const run = buildRun(ws, auth, rec, flow, version);
    run.tasks = []; // no tasks made by the move: a Tasks step's tasks are made when the job gets there awake (tasksSweep)
    const steps = version.body.steps;
    const stage = stageOfRec(t, rec);
    let at = -1;
    if (stage) steps.forEach((s, i) => { if (s.stage && s.stage.toLowerCase() === stage.toLowerCase()) at = i; });
    const last = at >= 0 && at === steps.length - 1;
    if (at < 0) at = 0;
    const upTo = last ? steps.length : at; // the last stage: every step met or skipped, the run done
    const now = Date.now();
    // Kept first (what a step stands for is read against the kept run), and taken back out whole if anything after
    // fails: the job is then as it was, and reported as not moved.
    const had = { onFlowSince: rec.onFlowSince, lines: run.lines ? { has: Object.hasOwn(rec.values, run.lines.fieldId), v: rec.values[run.lines.fieldId] } : null, updatedAt: rec.updatedAt };
    try {
      commitRun(run);
      if (FAIL_MOVE && PJ.recName(db.projects[rec.projectId], rec) === FAIL_MOVE + ' (keeping)') throw new Error('Job Flows test: the move failed while the run was being kept');
      run.goals.forEach((g, i) => {
        if (g.step.kind === 'tasks' && !(i < upTo)) g.tasksPending = true;
        if (i >= upTo) return;
        const met = stepMetOn(g, rec);
        if (!met) Object.assign(g, { skipped: true, skipReason: MOVE_REASON, skippedAt: now, skippedBy: auth.memberId });
        g.finished = true; g.finishedAt = now; g.finishedById = auth.memberId;
        if (g.step.kind === 'work') g.stockUsed = { moved: true }; // done before the move: no stock taken for it
        if (g.step.kind === 'gearIn') { g.inHeld = true; g.roundEnd = now; }
      });
      run.c.moved = { at: now, by: auth.memberId, stepGoalId: last ? null : run.goals[at]?.id || null, hold: !last };
      if (last) Object.assign(run.c, { status: 'done', doneBySteps: true, doneAt: now });
      if (!last) run.goals[at].askOnce = true;
      if (FAIL_MOVE && PJ.recName(db.projects[rec.projectId], rec) === FAIL_MOVE) throw new Error('Job Flows test: the move failed after the run was kept');
    } catch (e) {
      delete db.campaigns[run.c.id];
      for (const g of run.goals) delete db.goals[g.id];
      rec.onFlowSince = had.onFlowSince;
      if (!had.onFlowSince) delete rec.onFlowSince;
      if (had.lines) { if (had.lines.has) rec.values[run.lines.fieldId] = had.lines.v; else delete rec.values[run.lines.fieldId]; rec.updatedAt = had.updatedAt; }
      throw e;
    }
    // The move is kept. A send the landed step would make by itself is ready now as a pending send, waiting for an OK.
    const g = last ? null : run.goals[at];
    try {
      if (g?.step.kind === 'remind') { const today = teamClock(ws).today; const kind = (g.step.settings?.visitKind || '').toLowerCase(); const v = visitsOf(rec.id).find((x) => !x.done && x.date > today && (!kind || String(x.kind || '').toLowerCase() === kind)); if (v) makePending(run.c, g, { kind: 'remind', visitId: v.id }); }
      if (g?.step.kind === 'review') makePending(run.c, g, { kind: 'review' });
    } catch (e) { console.error('A moved job’s waiting message couldn’t be made:', e.message); }
    try { note(rec, `Moved onto the flow “${flow.name}” at “${last ? 'the end (done)' : steps[at].name}”`, auth.member); } catch (e) { console.error('A moved job’s timeline note couldn’t be written:', e.message); }
    try { ctx.jobChat?.made(rec); } catch (e) { console.error('A moved job’s chat couldn’t be made:', e.message); } // JOBCHAT.md §3
    return run;
  }
  // A job on a board with a job flow is on that flow (the owner, 2026-11-29: "if the job card is on a board with a job
  // flow it should automatically be a part of that job flow, it shouldn't have to JOIN … a blank board with no custom
  // job flow doesn't have those features"). Every way a job is made comes here (projects.js onMade → index.js
  // jobMade): the app, /jobs, the public API, imports, leads. A new job in the board's first column (or none) starts at
  // the flow's first step as any job does; one made further along lands at its column's step without anything earlier
  // sent or made (moveOne, as an existing job does). Whoever made the job starts it.
  const startAuth = (ws, memberId) => { const m = memberOf(ws, memberId) || ws.members.find((x) => x.role === 'owner') || ws.members[0]; return m ? { ws, memberId: m.id, member: m.name, role: m.role } : null; };
  function boardRunFor(rec) {
    const ws = db.workspaces[rec?.wsId], p = db.projects[rec?.projectId], t = p?.types.find((x) => x.id === rec.typeId);
    if (!ws || !p || p.archived || !isJobList(t) || activeRun(rec.id) || runsOf(rec.id).length || isLegacy(rec)) return null;
    const flow = boardFlow(p), version = flow && activeVersion(flow);
    if (!version || !runsOn(flow, version, p, t)) return null;
    return { ws, p, t, flow, version };
  }
  function autoStart(rec) {
    const at = boardRunFor(rec);
    if (!at) return null;
    const { ws, t, flow, version } = at;
    const auth = startAuth(ws, rec.memberId);
    if (!auth) return null;
    const stage = stageOfRec(t, rec), first = stageLabels(t)[0];
    try {
      if (stage && first && stage.toLowerCase() !== first.toLowerCase()) { const run = moveOne(ws, auth, rec, flow, version); run.c.autoStarted = true; save(); tell(run.c); return run; }
      const run = buildRun(ws, auth, rec, flow, version);
      run.c.autoStarted = true;
      commitRun(run);
      if (version.body.stack) ensureStack(ws, rec);
      afterStart(ws, auth, run.c, run.tasks);
      return run;
    } catch (e) {
      try { note(rec, `Couldn’t start on the flow “${flow.name}”: ${e.message}`, 'Kloomie'); } catch {}
      console.error('A job couldn’t start on its board’s flow:', e.message);
      return null;
    }
  }
  // The jobs on a board that aren't on its flow yet (from before, or the board just put on a flow) get on it at their
  // column, nothing sent for the past (moveOne). A job running another flow moves to this one when `others` is set
  // (the board was switched): that run is cancelled, its done steps stay in its history. Finished jobs stay as they are.
  function boardOnFlow(p, { others = false, by = null } = {}) {
    const flow = boardFlow(p), version = flow && activeVersion(flow), ws = db.workspaces[p.wsId];
    if (!version || !ws) return 0;
    let n = 0;
    for (const rec of Object.values(db.records)) {
      if (rec.projectId !== p.id) continue;
      const t = p.types.find((x) => x.id === rec.typeId);
      if (!isJobList(t) || !runsOn(flow, version, p, t)) continue;
      const going = activeRun(rec.id);
      if (going && others && going.flowId !== flow.id) {
        Object.assign(going, { status: 'cancelled', cancelledAt: Date.now(), cancelledBy: by || 'kloomie' });
        tell(going);
        note(rec, `Moved from the flow “${going.flowName}” to “${flow.name}” with its board`, 'Kloomie');
      } else if (going || runsOf(rec.id).length || isLegacy(rec)) continue;
      const auth = startAuth(ws, by || rec.memberId);
      if (!auth) continue;
      try { const run = moveOne(ws, auth, rec, flow, version); run.c.autoStarted = true; tell(run.c); n++; } catch (e) { console.error('A job couldn’t move onto its board’s flow:', e.message); }
    }
    if (n) save();
    return n;
  }
  // From before flows were picked per board: a job board with published flows built on it and none picked takes the
  // one most of its jobs run (else the newest), and its jobs get on it. Run once at start-up; it changes nothing twice.
  function boardsSettle() {
    let n = 0;
    for (const p of Object.values(db.projects)) {
      if (p.archived || !p.types.some(isJobList)) continue;
      if (!boardFlow(p) && p.flowId === undefined) {
        const mine = Object.values(db.jobFlows).filter((f) => f.wsId === p.wsId && !f.archived && f.activeVersionId && activeVersion(f)?.body.list?.projectId === p.id);
        if (!mine.length) continue;
        const runs = (f) => Object.values(db.campaigns).filter((c) => isJobRun(c) && c.flowId === f.id && c.status === 'active').length;
        mine.sort((a, b) => runs(b) - runs(a) || (activeVersion(b).publishedAt || 0) - (activeVersion(a).publishedAt || 0));
        p.flowId = mine[0].id;
        n++;
      }
      n += boardOnFlow(p);
    }
    if (n) save();
    return n;
  }
  // What a step stands for, on the record as it is (the move's own check, before the run is kept).
  const stepMetOn = (g, rec) => { try { return stepCondition(g, rec) && needsMet(g); } catch { return false; } };
  // A moved job wakes on the first real change to it by a person (an edit, a visit, a step action): its landed step
  // runs as any step does from then on, and its Tasks steps get their tasks.
  function wake(recId) {
    const c = recId && activeRun(recId);
    if (!c?.moved?.hold) return false;
    c.moved.hold = false;
    save();
    tell(c);
    stepsSoon(c.wsId);
    return true;
  }
  // A moved job's Tasks step gets its tasks when the job, awake, gets to it (each step's when it's reached, never
  // ahead). Answers whether anything changed.
  function tasksSweep(wsId) {
    const made = [];
    for (const c of Object.values(db.campaigns)) {
      if (c.wsId !== wsId || !isJobRun(c) || c.status !== 'active' || !c.moved || c.moved.hold) continue;
      const g = currentGoal(c);
      if (!g?.tasksPending) continue;
      const ws = db.workspaces[c.wsId];
      const owner = ws && (memberOf(ws, c.ownerId) || ws.members.find((m) => m.role === 'owner'));
      // Each of the step's tasks once, by its place in the step (two the same are two): one already made (a try that
      // failed partway) isn't made again; the marker comes off only when they're all there.
      g.tasksMade ||= [];
      try {
        (g.step.settings?.tasks || []).forEach((text, i) => {
          if (g.tasksMade.includes(i)) return;
          const tk = applyTask({ id: rid(), wsId: c.wsId, by: owner?.name || 'Kloomie', memberId: owner?.id || null, createdAt: Date.now(), text: '', done: false, doneAt: null, due: null, priority: 0, goalId: g.id, assigneeId: null, recordId: c.recordId }, { text });
          db.tasks[tk.id] = tk;
          g.tasksMade.push(i);
          made.push([c, tk]);
        });
        delete g.tasksPending;
      } catch (e) { console.error('A moved job’s tasks couldn’t all be made (tried again on the next look):', e.message); }
    }
    if (!made.length) return false;
    save();
    for (const [c, tk] of made) { noteWork(tk, null); broadcast(c.wsId, { type: 'task', task: publicTask(tk) }); tell(c); }
    return true;
  }
  async function moveJobs(ws, auth, body) {
    const p = db.projects[body.projectId];
    const t = p && p.wsId === ws.id && PJ.sees(p, auth.memberId) && p.types.find((x) => x.id === body.typeId);
    if (!t || !isJobList(t)) return { status: 404, body: { error: 'That job list is gone.' } };
    let flow;
    if (body.start !== undefined) {
      if (!Object.hasOwn(STARTS, String(body.start)) || body.start === 'blank') return { status: 400, body: { error: 'Pick one of the ready-made starts.' } };
      if (Object.values(db.jobFlows).filter((f) => f.wsId === ws.id).length >= MAX_FLOWS) return { status: 400, body: { error: `A team can have ${MAX_FLOWS} job flows.` } };
      const draft = cleanBody(ws, auth, { list: { projectId: p.id, typeId: t.id }, steps: startSteps(body.start, t, ws) }, null);
      flow = { id: rid(), wsId: ws.id, name: cleanText(t.name, 80) || 'Jobs', icon: t.icon || '🧰', draft, activeVersionId: null, archived: false, fromStart: body.start, createdBy: auth.memberId, createdAt: Date.now(), updatedAt: Date.now() };
      checkPublish(ws, draft);
      snapshotSteps(ws, auth, draft);
      const v = { id: rid(), flowId: flow.id, wsId: ws.id, n: 1, body: copy(draft), publishedAt: Date.now(), publishedBy: auth.memberId };
      db.jobFlows[flow.id] = flow;
      db.jobFlowVersions[v.id] = v;
      flow.activeVersionId = v.id;
    } else {
      flow = db.jobFlows[body.flowId];
      if (!flow || flow.wsId !== ws.id || !flow.activeVersionId) return { status: 404, body: { error: 'That flow is gone.' } };
      if (flow.archived) return { status: 400, body: { error: 'That flow is archived.' } };
    }
    const version = activeVersion(flow);
    if (!runsOn(flow, version, p, t)) return { status: 400, body: { error: `“${flow.name}” is for another job list.` } };
    // At most MOVE_MAX jobs a request; what's left over is counted in `more`, so the app moves the rest in turn.
    const eligible = (r) => !activeRun(r.id) && !runsOf(r.id).some((c) => c.status === 'done') && !isLegacy(r);
    let ids;
    if (Array.isArray(body.recordIds)) {
      if (body.recordIds.length > MOVE_MAX) return { status: 400, body: { error: `Move up to ${MOVE_MAX.toLocaleString()} jobs at a time.` } };
      ids = body.recordIds.map(String);
    } else {
      const all = Object.values(db.records).filter((r) => r.projectId === p.id && r.typeId === t.id);
      ids = [...all.filter(eligible), ...all.filter((r) => !eligible(r))].slice(0, MOVE_MAX).map((r) => r.id);
    }
    let moved = 0;
    const skipped = [];
    const started = [];
    for (const id of ids) {
      const rec = db.records[id];
      if (!rec || rec.wsId !== ws.id) { skipped.push({ id, why: 'It’s gone.' }); continue; }
      if (rec.projectId !== p.id || rec.typeId !== t.id) { skipped.push({ id, why: 'It’s on another list.' }); continue; }
      if (activeRun(rec.id) || runsOf(rec.id).some((c) => c.status === 'done')) { skipped.push({ id, why: 'It’s already on a flow.' }); continue; }
      if (isLegacy(rec)) { skipped.push({ id, why: 'It runs on campaign steps; it stays as it is.' }); continue; }
      try { started.push(moveOne(ws, auth, rec, flow, version)); moved++; } catch (e) { skipped.push({ id, why: e.message || 'It couldn’t move.' }); }
    }
    save();
    for (const run of started) { tell(run.c); const rec = db.records[run.recordId]; if (rec) PJ.reseeJob(rec); }
    if (started.length) settle(ws, auth);
    const more = Array.isArray(body.recordIds) ? 0 : Object.values(db.records).filter((r) => r.projectId === p.id && r.typeId === t.id && eligible(r)).length;
    return { status: 200, body: { moved, skipped, flowId: flow.id, more } };
  }

  // A flow a person may read: admins every one; a member only a published, unarchived flow they may start, on a job
  // list they can see.
  function mayRead(ws, auth, admin, f) {
    if (admin) return true;
    const v = !f.archived && activeVersion(f);
    if (!v || v.body.whoCreates !== 'everyone') return false;
    const pr = db.projects[v.body.list?.projectId];
    if (pr && pr.wsId === ws.id && PJ.sees(pr, auth.memberId) && pr.types.some((x) => x.id === v.body.list.typeId)) return true;
    return Object.values(db.projects).some((x) => x.wsId === ws.id && !x.archived && boardFlow(x)?.id === f.id && PJ.sees(x, auth.memberId));
  }
  // ---------- the business's Items (PHASE2.md §1.1, §2.1) ----------
  const publicItem = ({ wsId, ...x }) => x;
  const cents = (v, what, nullable = false) => {
    if (nullable && (v === null || v === '')) return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 1e10) throw bad(`${what} is a whole number of cents, from 0 to 100,000,000 dollars.`);
    return n;
  };
  // An item's fields from a request, checked; `x` is the item being changed (or a blank one).
  function itemFields(ws, body, x) {
    const out = {};
    if (body.name !== undefined || !x.id) { out.name = cleanText(String(body.name ?? ''), 200).trim(); if (!out.name) throw bad('Give the item a name.'); if (out.name.length > 120) throw bad('An item’s name is up to 120 characters.'); }
    if (body.description !== undefined) { out.description = cleanText(String(body.description ?? ''), 1000); if (out.description.length > 500) throw bad('A description is up to 500 characters.'); }
    if (body.unit !== undefined) { out.unit = cleanText(String(body.unit ?? ''), 40).trim(); if (out.unit.length > 20) throw bad('A unit is up to 20 characters, like each, hour or sq ft.'); }
    if (body.price !== undefined || !x.id) out.price = cents(body.price ?? 0, 'The price');
    if (body.cost !== undefined) out.cost = cents(body.cost, 'The cost', true);
    if (body.taxable !== undefined) out.taxable = body.taxable !== false;
    if (body.invItemId !== undefined) {
      const id = body.invItemId ? String(body.invItemId) : null;
      if (id && db.invItems?.[id]?.wsId !== ws.id) throw bad('That Inventory item isn’t one of your team’s.');
      out.invItemId = id;
    }
    return out;
  }
  async function itemsRoute(req, res, parts, auth, ws, admin) {
    const [, b, c] = parts;
    const m = req.method;
    if (!admin) return send(res, 403, { error: 'Only owners and admins see and change Items.' });
    const mine = () => Object.values(db.jobItems).filter((x) => x.wsId === ws.id);
    if (m === 'GET' && !b) return send(res, 200, { items: mine().sort((x, y) => x.name.localeCompare(y.name)).map(publicItem) });
    if (m === 'POST' && !b) {
      if (mine().length >= MAX_ITEMS) return send(res, 400, { error: `A team can have ${MAX_ITEMS} items.` });
      const body = await readJson(req, 20_000);
      const x = { id: rid(), wsId: ws.id, description: '', unit: '', cost: null, taxable: true, invItemId: null, archived: false, fromRecordId: null, createdBy: auth.memberId, createdAt: Date.now(), updatedAt: Date.now() };
      Object.assign(x, itemFields(ws, body, {}));
      db.jobItems[x.id] = x;
      save();
      return send(res, 200, { item: publicItem(x) });
    }
    if (m === 'POST' && b === 'import' && !c) {
      const body = await readJson(req, 5_000);
      const p = db.projects[body.projectId];
      if (!p || p.wsId !== ws.id || !PJ.sees(p, auth.memberId)) return send(res, 404, { error: 'That board is gone.' });
      const have = new Set(mine().map((x) => x.fromRecordId).filter(Boolean));
      let added = 0, skipped = 0, noName = 0;
      for (const r of PJ.priceList(p)) {
        if (have.has(r.id)) { skipped++; continue; }
        const name = String(r.item || '').trim().slice(0, 120);
        if (!name) { noName++; continue; }
        if (mine().length >= MAX_ITEMS) { skipped++; continue; }
        const ok = (v) => Number.isInteger(v) && v >= 0 && v <= 1e10;
        const x = { id: rid(), wsId: ws.id, name, description: String(r.description || '').slice(0, 500), unit: String(r.unit || '').slice(0, 20), price: ok(r.price) ? r.price : 0, cost: ok(r.cost) ? r.cost : null, taxable: true, invItemId: null, archived: false, fromRecordId: r.id, createdBy: auth.memberId, createdAt: Date.now(), updatedAt: Date.now() };
        db.jobItems[x.id] = x;
        added++;
      }
      save();
      return send(res, 200, { added, skipped, noName });
    }
    const x = b && db.jobItems[b];
    if (!x || x.wsId !== ws.id) return send(res, 404, { error: 'That item is gone.' });
    if (m === 'PATCH' && !c) {
      const body = await readJson(req, 20_000);
      const was = x.price;
      Object.assign(x, itemFields(ws, body, x), { updatedAt: Date.now() });
      save();
      if (x.price !== was) priceChanged(ws, auth, { id: 'item:' + x.id, name: x.name, was, now: x.price });
      return send(res, 200, { item: publicItem(x) });
    }
    if (m === 'POST' && (c === 'archive' || c === 'restore')) {
      x.archived = c === 'archive';
      x.updatedAt = Date.now();
      save();
      return send(res, 200, { item: publicItem(x) });
    }
    return send(res, 404, { error: 'Unknown endpoint' });
  }
  // Live Items for the team's price list (owners and admins only; PHASE2.md §2.1).
  const priceListItems = (ws) => Object.values(db.jobItems).filter((x) => x.wsId === ws.id && !x.archived).sort((x, y) => x.name.localeCompare(y.name))
    .map((x) => ({ id: 'item:' + x.id, source: 'items', board: 'Items', name: x.name, description: x.description || '', unit: x.unit || '', price: x.price, cost: x.cost ?? null, ...(x.taxable === false ? { taxable: false } : {}) }));
  const itemPrice = (id, wsId) => { const x = db.jobItems[id]; return x && x.wsId === wsId ? { price: x.price, cost: x.cost ?? null } : null; };

  // ---------- routes ----------
  async function route(req, res, parts, auth, ws) {
    const [a, b, c, d, e] = parts;
    if (a !== 'jobs' && a !== 'job-flows' && a !== 'job-items') return null;
    if (!toolsOf(ws).projects) return send(res, 403, { error: 'Boards are switched off for this team (Apps & Integrations → Kloomie apps).' });
    const m = req.method;
    const admin = isAdmin(auth);
    try {
      // Items, the business's price list, go with Quotes and Invoices (the owner, 2026-11-29): roles that give either use them.
      if (a === 'job-items') return await itemsRoute(req, res, parts, auth, ws, admin || !!mayItems?.(ws, auth));
      if (a === 'job-flows') {
        if (m === 'GET' && !b) {
          const flows = Object.values(db.jobFlows).filter((f) => f.wsId === ws.id && mayRead(ws, auth, admin, f)).sort((x, y) => x.createdAt - y.createdAt);
          return send(res, 200, { flows: flows.map((f) => publicFlow(f, admin)) });
        }
        if (m === 'POST' && !b) {
          if (!admin) return send(res, 403, { error: 'Only owners and admins build job flows.' });
          if (Object.values(db.jobFlows).filter((f) => f.wsId === ws.id).length >= MAX_FLOWS) return send(res, 400, { error: `A team can have ${MAX_FLOWS} job flows.` });
          const body = await readJson(req, 100_000);
          const name = cleanText(body.name, 80).trim();
          if (!name) return send(res, 400, { error: 'Give the flow a name.' });
          const flow = { id: rid(), wsId: ws.id, name, icon: cleanText(body.icon, 8) || '🧰', draft: cleanBody(ws, auth, body, null), activeVersionId: null, archived: false, createdBy: auth.memberId, createdAt: Date.now(), updatedAt: Date.now() };
          db.jobFlows[flow.id] = flow;
          save();
          return send(res, 200, publicFlow(flow, true));
        }
        // The ready-made starts for one job list, as steps for that list (the New flow sheet; PHASE5.md §6).
        if (m === 'GET' && b === 'starts' && !c) {
          if (!admin) return send(res, 403, { error: 'Only owners and admins build job flows.' });
          const sp = new URL(req.url, 'http://x').searchParams;
          const p = db.projects[sp.get('projectId')];
          const t = p && p.wsId === ws.id && PJ.sees(p, auth.memberId) && p.types.find((x) => x.id === sp.get('typeId'));
          if (!t || !isJobList(t)) return send(res, 404, { error: 'That job list is gone.' });
          return send(res, 200, { starts: Object.keys(STARTS).map((key) => ({ key, label: STARTS[key].label, steps: startSteps(key, t) })), suggested: suggestedStart(t) });
        }
        // Board templates in the flow editor (FLOW-TEMPLATES.md): the job board templates by family, and one previewed
        // (its phases, the fields a job has, a start's steps on those phases) before anything is made.
        if (m === 'GET' && b === 'templates') {
          if (!admin) return send(res, 403, { error: 'Only owners and admins build job flows.' });
          const stagesOf = (x) => (x.fields.find((f) => f.type === 'select' && ['status', 'stage'].includes(f.key))?.choices || []).map((ch) => ch.label);
          if (!c) return send(res, 200, { families: [
            ...Object.entries(FAMILIES).map(([key, f]) => ({ key, name: f.name, about: f.about, trades: Object.entries(TRADES).filter(([, x]) => x.family === key).map(([k, x]) => ({ key: k, name: x.name, icon: x.icon, stages: stagesOf(tradeType(k)) })) })).filter((f) => f.trades.length),
            ...OTHER_FAMILIES.map((fm) => ({ ...fm, trades: OTHER_TPL.filter((x) => x.family === fm.key && otherType(x.key)).map((x) => ({ key: x.key, name: x.name, icon: x.icon, stages: stagesOf(otherType(x.key)) })) })).filter((f) => f.trades.length),
          ] });
          const other = OTHER_TPL.find((x) => x.key === c);
          const tt = Object.hasOwn(TRADES, c) ? tradeType(c) : other ? { ...otherType(c), name: other.name, icon: other.icon } : null;
          if (!tt) return send(res, 404, { error: 'That template is gone.' });
          const sf = tt.fields.find((f) => f.type === 'select' && ['status', 'stage'].includes(f.key));
          const want = new URL(req.url, 'http://x').searchParams.get('start');
          const start = Object.hasOwn(STARTS, want || '') ? want : other ? (other.start || 'phases') : suggestedStart(tt);
          return send(res, 200, {
            key: c, name: tt.name, icon: tt.icon, singular: tt.singular, family: other ? other.family : TRADES[c].family, make: other ? { template: other.key.split('.')[0], flowList: other.key.split('.')[1] } : { template: 'trades', trades: [c] },
            stages: sf.choices.map((x) => ({ label: x.label, color: x.color })),
            fields: tt.fields.filter((f) => f !== sf && f.type !== 'link' && !['job', 'checklist', 'signoff', 'before', 'after'].includes(f.key)).map((f) => ({ key: f.key, name: f.name, type: f.type })),
            starts: startList(), suggested: suggestedStart(tt), start, steps: startSteps(start, tt, ws),
          });
        }
        const flow = b && db.jobFlows[b];
        if (!flow || flow.wsId !== ws.id || !mayRead(ws, auth, admin, flow)) return send(res, 404, { error: 'That flow is gone.' });
        if (m === 'GET' && !c) return send(res, 200, publicFlow(flow, admin));
        if (c === 'versions') {
          if (!admin) return send(res, 403, { error: 'Only owners and admins see a flow’s versions.' });
          if (m === 'GET' && !d) return send(res, 200, { versions: versionsOf(flow).map(publicVersion) });
          return send(res, 404, { error: 'A published version doesn’t change. Edit the draft and publish again.' });
        }
        if (!admin) return send(res, 403, { error: 'Only owners and admins change job flows.' });
        if (m === 'PATCH' && !c) {
          const body = await readJson(req, 100_000);
          // Everything checked first; a request that fails changes nothing.
          const n = body.name !== undefined ? cleanText(body.name, 80).trim() : flow.name;
          if (!n) return send(res, 400, { error: 'Give the flow a name.' });
          const draft = ['list', 'steps', 'whoCreates', 'billing', 'items', 'dueDays', 'stack', 'phases', 'columns'].some((k) => body[k] !== undefined) ? cleanBody(ws, auth, body, flow) : flow.draft;
          Object.assign(flow, { name: n, icon: body.icon !== undefined ? cleanText(body.icon, 8) || '🧰' : flow.icon, draft, updatedAt: Date.now() });
          save();
          return send(res, 200, publicFlow(flow, true));
        }
        if (m === 'POST' && c === 'publish') {
          const body = cleanBody(ws, auth, {}, flow); // checked again: the people and roles it names may have changed
          checkPublish(ws, body);
          checkGear(ws, body);
          snapshotSteps(ws, auth, body);
          const v = { id: rid(), flowId: flow.id, wsId: ws.id, n: versionsOf(flow).length + 1, body: copy(body), publishedAt: Date.now(), publishedBy: auth.memberId };
          db.jobFlowVersions[v.id] = v;
          Object.assign(flow, { draft: body, activeVersionId: v.id, updatedAt: Date.now() });
          syncBoards(flow, body); // its boards show its columns now
          save();
          return send(res, 200, publicFlow(flow, true));
        }
        // A board switched to this flow (the owner, 2026-11-29: "when switching the job flow from the job flow icon on the
        // boards page.. the current page should switch (the titles and flow of the columns)"). GET says what would
        // happen to its jobs; POST does it: the board takes the flow's columns and new jobs on it start on the flow.
        if (c === 'use' && !d) {
          const v = activeVersion(flow);
          if (!v || flow.archived) return send(res, 400, { error: 'Publish the flow first, then put a board on it.' });
          const q = m === 'GET' ? Object.fromEntries(new URL(req.url, 'http://x').searchParams) : await readJson(req, 2_000);
          const p = db.projects[String(q.projectId || '')];
          const t = p && (p.types.find((x) => x.id === q.typeId) || p.types.find(isJobList));
          if (!p || p.wsId !== ws.id || p.archived || !PJ.sees(p, auth.memberId) || !isJobList(t)) return send(res, 404, { error: 'That board is gone.' });
          const cols = colsOf(v.body);
          if (m === 'GET') {
            const join = Object.values(db.records).filter((r) => r.projectId === p.id && r.typeId === t.id && !isLegacy(r) && (activeRun(r.id) ? activeRun(r.id).flowId !== flow.id : !runsOf(r.id).length)).length;
            return send(res, 200, { columns: cols, join, ...PJ.setStages(p, t, cols, { dry: true }) });
          }
          if (m !== 'POST') return send(res, 405, { error: 'Use GET or POST.' });
          p.flowId = flow.id;
          const out = PJ.setStages(p, t, cols);
          const onFlow = boardOnFlow(p, { others: true, by: auth.memberId });
          save();
          return send(res, 200, { columns: cols, ...out, onFlow, project: PJ.publicProject(p) });
        }
        if (m === 'POST' && c === 'copy') {
          if (Object.values(db.jobFlows).filter((f) => f.wsId === ws.id).length >= MAX_FLOWS) return send(res, 400, { error: `A team can have ${MAX_FLOWS} job flows.` });
          const src = activeVersion(flow)?.body || flow.draft;
          // Onto another board's job list too ({ list }): its steps keep the phases that list has, and the phase fields
          // the list has (FLOW-TEMPLATES.md).
          const body = await readJson(req, 2_000).catch(() => ({}));
          const to = body?.list && typeof body.list === 'object' ? { projectId: String(body.list.projectId || ''), typeId: String(body.list.typeId || '') } : src.list;
          const { t } = listOf(ws, auth, to);
          const stages = stageLabels(t).map((l) => l.toLowerCase());
          const phases = cleanPhases(t, Object.fromEntries(Object.entries(src.phases || {}).filter(([k]) => stages.includes(k.toLowerCase()))));
          const draft = { ...copy(src), list: { projectId: to.projectId, typeId: to.typeId }, columns: to.projectId === src.list?.projectId && to.typeId === src.list?.typeId ? src.columns : stageChoices(t), phases, steps: cleanSteps(ws, t, src.steps.map((x) => (x.stage && !stages.includes(String(x.stage).toLowerCase()) ? { ...x, stage: null } : x)), new Set(), true) };
          const nf = { id: rid(), wsId: ws.id, name: `${flow.name} (copy)`.slice(0, 80), icon: flow.icon, draft, activeVersionId: null, archived: false, createdBy: auth.memberId, createdAt: Date.now(), updatedAt: Date.now() };
          db.jobFlows[nf.id] = nf;
          // A field made for the flow is the copy's too (PHASE-FIELDS.md).
          for (const f of t.fields) if (f.flows?.includes(flow.id) && !f.flows.includes(nf.id)) f.flows.push(nf.id);
          save();
          return send(res, 200, publicFlow(nf, true));
        }
        if (m === 'POST' && c === 'archive') {
          const body = await readJson(req, 1_000).catch(() => ({}));
          flow.archived = body.archived !== false;
          flow.updatedAt = Date.now();
          save();
          return send(res, 200, publicFlow(flow, true));
        }
        return send(res, 404, { error: 'Unknown endpoint' });
      }

      // a === 'jobs'
      if (m === 'GET' && b === 'overview' && !c) return send(res, 200, overview(ws, auth));
      // Jobs → Map: the same points as Map → Jobs, here with Jobs (not the Map tool) as its switch.
      if (m === 'GET' && b === 'map' && !c) { const out = await mapJobs(ws, auth, new URL(req.url, 'http://x').searchParams); return send(res, out.status || 200, out.body); }
      if (m === 'GET' && b === 'clients' && !c) {
        if (!memberMay(ws, auth, 'contacts')) return send(res, 403, { error: 'Your team’s owners and admins have turned Contacts off for members.' });
        return send(res, 200, { clients: clients(ws, auth) });
      }
      if (b === 'move' && !c) {
        if (!admin) return send(res, 403, { error: 'Only owners and admins move jobs onto flows.' });
        if (m === 'GET') return send(res, 200, moveInfo(ws, auth));
        if (m === 'POST') { const out = await moveJobs(ws, auth, await readJson(req, 100_000)); return send(res, out.status, out.body); }
        return send(res, 405, { error: 'Use GET or POST.' });
      }
      if (m === 'GET' && !b) { const sp = new URL(req.url, 'http://x').searchParams; return send(res, 200, { jobs: jobsList(ws, auth, { flow: sp.get('flow'), q: sp.get('q') }) }); }
      if (m === 'POST' && !b) {
        const body = await readJson(req, 200_000);
        // On a flow (its list), or with no flow on a list (Services, 2026-11-29: a job from services needn't be on a flow;
        // the same checks as adding a record to that list).
        let flow = null, version = null, p, t;
        // Made on a board on a flow: that flow (the owner, 2026-11-29: a job there is on its flow), unless a flow built on
        // that board was asked for by name (a board several flows were built on, from before).
        { const on = body.list && db.projects[String(body.list.projectId || '')], bf = on && on.wsId === ws.id && boardFlow(on); const onT = bf && on.types.find((x) => x.id === body.list.typeId);
          const asked = body.flowId && db.jobFlows[body.flowId], av = asked && asked.wsId === ws.id && activeVersion(asked);
          if (bf && runsOn(bf, activeVersion(bf), on, onT) && !(av && av.body.list?.projectId === on.id && av.body.list?.typeId === onT.id)) body.flowId = bf.id; }
        if (body.flowId || !body.list) {
          flow = db.jobFlows[body.flowId];
          if (!flow || flow.wsId !== ws.id || !flow.activeVersionId) return send(res, 404, { error: 'That flow is gone.' });
          if (flow.archived) return send(res, 400, { error: 'That flow is archived, so new jobs can’t start on it.' });
          version = activeVersion(flow);
          if (version.body.whoCreates !== 'everyone' && !admin) return send(res, 403, { error: 'Only owners and admins start jobs on this flow.' });
          // On a board switched to the flow ({ flowId, list }), or the board it's built on.
          const on = body.list && db.projects[String(body.list.projectId || '')];
          const onT = on && on.types.find((x) => x.id === body.list.typeId);
          if (on && on.wsId === ws.id && runsOn(flow, version, on, onT)) { p = on; t = onT; } else {
            p = db.projects[version.body.list.projectId];
            t = p && p.types.find((x) => x.id === version.body.list.typeId);
          }
          if (!p || p.wsId !== ws.id || !PJ.sees(p, auth.memberId) || !t) return send(res, 404, { error: 'That flow’s job list is gone.' });
        } else {
          p = db.projects[String(body.list.projectId || '')];
          t = p && p.types.find((x) => x.id === body.list.typeId);
          if (!p || p.wsId !== ws.id || p.archived || !PJ.sees(p, auth.memberId) || !isJobList(t)) return send(res, 404, { error: 'That job list is gone.' });
        }
        // A board on a flow runs every job on its flow (the owner, 2026-11-29: no joining). A job asked for on another
        // flow there runs the board's; one with no flow asked starts on it when it's made (autoStart, from jobMade).
        const values = body.values && typeof body.values === 'object' ? { ...body.values } : {};
        if (PJ.pricedWrite(ws.id, auth.memberId, p, t, values)) return send(res, 403, { error: 'Prices are for owners and admins.' }); // docs/jobflows/PRICES.md §4
        if (body.contactId) { const cf = fieldBy(t, (f) => f.type === 'contact'); if (cf) values[cf.key] = String(body.contactId); }
        // Its services (services.js): their lines (the business's prices, so a member may start one) and checklist. The
        // lines being there means a flow's default items aren't added (commitRun only fills empty lines).
        let sv = null;
        try { sv = ctx.services?.jobParts(ws, body.serviceIds) || null; } catch (e) { if (e.status === 400) return send(res, 400, { error: e.message }); throw e; }
        // A retry with the same key gives back the same job; the same key for another job is refused.
        const key = body.key ? `${ws.id}:${auth.memberId}:${cleanText(body.key, 100)}` : null;
        const sig = JSON.stringify({ f: flow?.id || null, l: flow ? null : [p.id, t.id], s: sv?.serviceIds || [], v: body.values || {} });
        for (const [k, x] of keys) if (Date.now() - x.at > KEY_MS) keys.delete(k);
        if (key && keys.has(key)) {
          const x = keys.get(key);
          if (x.sig !== sig) return send(res, 409, { error: 'That request key was used for another job.' });
          const rec = db.records[x.recordId];
          if (rec) return send(res, 200, { job: PJ.publicRecordOf(rec, PJ.viewOf(ws.id, auth.memberId)), run: runView(ws, auth, shownRun(rec.id)) });
        }
        // The run is built against the job before either is kept: a throw keeps neither (nor uses up a job number).
        let run;
        const made = PJ.jobRecord(ws, p, t, auth, values, req, body, (rec) => {
          // Set on the job as a flow's default items are (prices in cents, as Items keep them), before the run is built.
          if (sv) {
            rec.serviceIds = sv.serviceIds;
            const lf = itemsField(t), kf = fieldBy(t, (f) => f.type === 'checklist');
            if (lf && sv.rows.length) rec.values[lf.id] = { rows: sv.rows, taxRate: 0 };
            if (kf && sv.steps.length) rec.values[kf.id] = { items: sv.steps.map((text) => ({ id: rid(6), text, done: false, svc: sv.stepSvc?.[text.trim().toLowerCase()] || sv.serviceIds, ...(sv.stepTools?.[text.trim().toLowerCase()]?.tools?.length ? { tools: sv.stepTools[text.trim().toLowerCase()].tools } : {}), ...(sv.stepTools?.[text.trim().toLowerCase()]?.docs?.length ? { docs: sv.stepTools[text.trim().toLowerCase()].docs } : {}) })) };
          }
          if (flow) run = buildRun(ws, auth, rec, flow, version); });
        if (made.held) return send(res, made.held.status, made.held.body);
        const rec = made.rec;
        if (run) commitRun(run);
        if (version?.body.stack) ensureStack(ws, rec);
        if (key) keys.set(key, { sig, recordId: rec.id, at: Date.now() });
        PJ.announceRecord(rec, auth.member);
        if (run) afterStart(ws, auth, run.c, run.tasks);
        else save();
        return send(res, 200, { job: PJ.publicRecordOf(rec, PJ.viewOf(ws.id, auth.memberId)), run: runView(ws, auth, run ? run.c : shownRun(rec.id)) || null });
      }
      const at = jobAt(ws, auth, b);
      if (!at) return send(res, 404, { error: 'That job is gone.' });
      const { rec } = at;
      // A person's successful change to a moved job wakes it (PHASE5.md §6): its landed step runs as any step from then on.
      if (m !== 'GET') res.once('finish', () => { if (res.statusCode < 300) wake(rec.id); });
      if (c === 'run' && m === 'GET') return send(res, 200, { run: runView(ws, auth, shownRun(rec.id)) });
      // A job's stack for its files (PHASE4.md §1): one, made by an owner or admin, flow or not.
      // The job's own chat (docs/jobflows/JOBCHAT.md §3, §8.11): the job's visibility first (jobAt, above: 404),
      // then the member Chat switch (403). POST makes it if it isn't there yet (one turn); GET has it, archived or not.
      if (c === 'chat' && !d && (m === 'GET' || m === 'POST')) {
        if (!memberMay(ws, auth, 'chat')) return send(res, 403, { error: 'Chat is off for members.' });
        if (m === 'POST') { const feed = ctx.jobChat.ensure(ws, rec); return feed ? send(res, 200, { feed }) : send(res, 409, { error: 'This job’s chat and files are linked to something else. Ask an owner to look.' }); }
        return send(res, 200, ctx.jobChat.get(ws, auth, rec));
      }
      // Getting hold of the job's client (the Jobs list's 📞): their name, phone and email, for whoever sees the job (its
      // card shows them too). One job at a time; the list itself gives members only the name.
      if (c === 'client' && m === 'GET' && !d) {
        const t = typeOfRec(rec), cf = fieldBy(t, (f) => f.type === 'contact');
        const x = cf && db.contacts?.[rec.values[cf.id]];
        if (!x || x.wsId !== ws.id) return send(res, 200, { client: null });
        return send(res, 200, { client: { id: x.id, name: x.name || x.company || '', phone: x.phone || '', email: x.email || '' } });
      }
      // The job's folder in Folders & Docs (made if it isn't there yet), for whoever sees the job and may use Folders & Docs.
      if (c === 'folder' && m === 'POST' && !d) {
        if (!memberMay(ws, auth, 'docs')) return send(res, 403, { error: 'Folders & Docs is off for members.' });
        const dir = ctx.jobDir?.ensure(ws, rec);
        return dir ? send(res, 200, { dirId: dir.id, name: dir.name }) : send(res, 500, { error: 'Couldn’t make the job’s folder.' });
      }
      if (c === 'stack' && m === 'POST' && !d) {
        if (!admin) return send(res, 403, { error: 'Only owners and admins make a job’s files stack.' });
        return send(res, 200, { stack: ensureStack(ws, rec) });
      }
      if (c === 'flow' && m === 'POST' && !d) {
        if (!admin) return send(res, 403, { error: 'Only owners and admins put a job on a flow.' });
        const body = await readJson(req, 10_000);
        const flow = db.jobFlows[body.flowId];
        if (!flow || flow.wsId !== ws.id || !flow.activeVersionId) return send(res, 404, { error: 'That flow is gone.' });
        if (flow.archived) return send(res, 400, { error: 'That flow is archived.' });
        const version = activeVersion(flow);
        if (!runsOn(flow, version, db.projects[rec.projectId], db.projects[rec.projectId]?.types.find((x) => x.id === rec.typeId))) return send(res, 400, { error: `“${flow.name}” is for another job list, so it can’t go on this job.` });
        const going = activeRun(rec.id);
        // A run the board started by itself gives way to one put on by hand (the API; the app has no Put on a flow now).
        if (going && body.replace !== true && !going.autoStarted) return send(res, 409, { error: `This job is already on “${going.flowName}”. Replace it to start over on another flow.` });
        const run = buildRun(ws, auth, rec, flow, version);
        commitRun(run);
        if (version.body.stack) ensureStack(ws, rec);
        if (run.lines) PJ.recordNews(rec, 'record.updated', auth.member);
        if (going) { Object.assign(going, { status: 'cancelled', cancelledAt: Date.now(), cancelledBy: auth.memberId }); tell(going); note(rec, `Moved from the flow “${going.flowName}” to “${flow.name}”`, auth.member); }
        else note(rec, `Put on the flow “${flow.name}”`, auth.member);
        afterStart(ws, auth, run.c, run.tasks);
        return send(res, 200, { run: runView(ws, auth, run.c) });
      }
      if (c === 'flow' && d === 'cancel' && m === 'POST') {
        if (!admin) return send(res, 403, { error: 'Only owners and admins take a job off its flow.' });
        const going = activeRun(rec.id);
        if (!going) return send(res, 404, { error: 'This job isn’t on a flow.' });
        const body = await readJson(req, 10_000).catch(() => ({}));
        const why = cleanText(body.reason, 300).trim();
        if (!why) return send(res, 400, { error: 'Say why it’s coming off its flow.' });
        Object.assign(going, { status: 'cancelled', cancelledAt: Date.now(), cancelledBy: auth.memberId });
        note(rec, `Taken off the flow “${going.flowName}”: ${why}`, auth.member);
        save();
        tell(going);
        settle(ws, auth);
        return send(res, 200, { run: runView(ws, auth, going) });
      }
      // Send the quote (PHASE3.md §3.3): the link (made, or the live one), and the customer told once per link.
      if (c === 'quote' && d === 'send' && m === 'POST') {
        if (!admin) return send(res, 403, { error: 'Only owners and admins send the quote.' });
        const run = activeRun(rec.id);
        const g = run && stepGoals(run).find((x) => x.step?.kind === 'quote');
        if (!g) return send(res, 404, { error: 'This job’s flow has no quote step.' });
        if (rec.answer) return send(res, 409, { error: 'The customer has answered this quote. Send a new quote to change it.' });
        const live = rec.share && !(rec.share.expiresAt && rec.share.expiresAt < Date.now());
        // Asks first when Kloomie would email or text it (PHASE3B.md §1). Until then no link is made and nothing is
        // marked sent; the preview shows where the link will go.
        {
          const body = await readJson(req, 5_000).catch(() => ({}));
          const cust = customerOf(rec);
          const willTell = g.step.settings?.email !== false && !flowReach(cust) && !(live && g.quoteTold?.token === rec.share.token && ['sending', 'sent', 'unsure'].includes(g.quoteTold.state));
          if (willTell && sendGate) {
            const msg = flowMsg.quote(ws, rec, cust, live ? quoteUrlOf(rec) : '(the quote link)', itemsTotals(rec.values[itemsField(typeOfRec(rec))?.id])?.total || 0);
            const gate = sendGate(ws, auth, 'quote', rec.id, custPreview(cust, msg, { admin: true }), custDigest(cust, { ...msg, button: null, lines: msg.lines, text: '' }), body.confirm);
            if (gate) return send(res, gate.status, gate.body);
          }
        }
        if (!live) { shareRecord(rec, auth); save(); PJ.recordNews(rec, 'record.updated', auth.member); }
        const token = rec.share.token;
        let told = null;
        if (g.step.settings?.email !== false) {
          if (g.quoteTold?.token === token && ['sending', 'sent', 'unsure'].includes(g.quoteTold.state)) told = { emailed: g.quoteTold.via === 'email' || g.quoteTold.via === 'both', texted: g.quoteTold.via === 'text' || g.quoteTold.via === 'both', already: true };
          else {
            const cust = customerOf(rec);
            const why = flowReach(cust);
            if (why) { told = { emailed: false, texted: false, reason: why }; g.quoteBlocked = { token, reason: why, at: Date.now() }; save(); }
            else {
              const out = await sendOnce(g, 'quoteTold', { token }, () => flowTell(ws, rec, cust, flowMsg.quote(ws, rec, cust, quoteUrlOf(rec), itemsTotals(rec.values[itemsField(typeOfRec(rec))?.id])?.total || 0), auth.member));
              told = { emailed: out.via === 'email' || out.via === 'both', texted: out.via === 'text' || out.via === 'both', ...(out.outcome !== 'sent' ? { reason: out.reason } : {}) };
              // Not sent for sure: the reason is kept apart from the once-only marker (which is gone, so a later tap
              // may try again), for the job's quote step to show "Not emailed".
              if (out.outcome === 'blocked') g.quoteBlocked = { token, reason: out.reason, at: Date.now() }; else delete g.quoteBlocked;
              save();
            }
          }
        }
        tell(run);
        settle(ws, auth);
        return send(res, 200, { run: runView(ws, auth, run), url: quoteUrlOf(rec), told });
      }
      if (TEST_DROP && c === 'flow' && d === 'test-drop' && m === 'POST') { dropFor(rec); save(); return send(res, 200, { ok: true }); }
      // New quote (PHASE2.md §1.3): the last answer goes to the timeline, the old link is turned off, and the quote
      // step is open again, until the run has an invoice.
      if (c === 'requote' && m === 'POST' && !d) {
        const out = requoteJob(ws, rec, auth);
        if (out.error) return send(res, out.status, { error: out.error });
        const run = activeRun(rec.id);
        return send(res, 200, { run: runView(ws, auth, run) });
      }
      if (c === 'steps' && d && e === 'gear' && m === 'GET') {
        const run = activeRun(rec.id) || runsOf(rec.id).filter((x) => x.status === 'done').at(-1) || null;
        const g = run && stepAt(run, d);
        if (!g || !['gearOut', 'gearIn'].includes(g.step.kind)) return send(res, 404, { error: 'That isn’t a gear step on this job’s flow.' });
        return send(res, 200, gearSheet(run, g, rec));
      }
      if (c === 'steps' && d && m === 'POST') {
        // The going run, or a finished one (reopening a step puts it back to going); never a cancelled one.
        const run = activeRun(rec.id) || runsOf(rec.id).filter((x) => x.status === 'done').at(-1) || null;
        if (!run) return send(res, 404, { error: 'This job isn’t on a flow.' });
        const g = stepAt(run, d);
        if (!g) return send(res, 404, { error: 'That step isn’t on this job’s flow.' });
        const s = g.step;
        const body = await readJson(req, 10_000).catch(() => ({}));
        // Gear (PHASE4.md §5b): check a unit out to this job, or back in, through Inventory's own action.
        if (e === 'gear') {
          if (!['gearOut', 'gearIn'].includes(s.kind) || !stock) return send(res, 404, { error: 'That isn’t a gear step.' });
          if (!toolsOf(ws).inventory) return send(res, 403, { error: 'Inventory is switched off for this team.' });
          if (!mayAct(ws, auth, s)) return send(res, 403, { error: `“${s.name}” is for ${whoNow(ws, s).name || 'owners and admins'}.` });
          const u = db.invUnits?.[String(body.unitId || '')];
          if (!u || u.wsId !== ws.id) return send(res, 404, { error: 'That piece of gear is gone.' });
          const fresh = () => gearSheet(run, g, rec);
          if (body.act === 'checkout') {
            if (s.kind !== 'gearOut') return send(res, 400, { error: 'Check gear out on a check-out step.' });
            if (run.status !== 'active' || currentGoal(run)?.id !== g.id) return send(res, 409, { error: 'Finish the steps before this one first.' });
            if (!(s.settings?.items || []).some((x) => x.itemId === u.itemId)) return send(res, 400, { error: 'That isn’t gear this step needs.' });
            if (u.status !== 'available') return send(res, 409, { error: u.status === 'out' ? 'It’s already out. Pick another one.' : `It’s ${u.status === 'repair' ? 'in repair' : u.status}.`, gear: fresh() });
            stock.unitAct(ws, auth, u, { act: 'checkout', jobId: rec.id, memberId: body.memberId ? String(body.memberId) : undefined });
          } else if (body.act === 'return') {
            if (u.status !== 'out' || u.jobId !== rec.id) return send(res, 409, { error: 'That isn’t out on this job.', gear: fresh() });
            // Back to where it came from, unless a place is named.
            let placeId = body.placeId ? String(body.placeId) : null;
            if (!placeId) {
              const last = Object.values(db.invMoves || {}).filter((x) => x.unitId === u.id && x.kind === 'checkout').sort((a, b) => b.at - a.at || (b.n || 0) - (a.n || 0))[0];
              placeId = (last?.from && db.invPlaces?.[last.from]?.wsId === ws.id ? last.from : null) || stock.placesOf(ws.id)[0]?.id || null;
            }
            stock.unitAct(ws, auth, u, { act: 'return', placeId });
          } else return send(res, 400, { error: 'Check out or check in.' });
          save();
          broadcast(ws.id, { type: 'inventory' });
          tell(run);
          settle(ws, auth);
          return send(res, 200, { run: runView(ws, auth, run), gear: fresh() });
        }
        // A waiting message (PHASE3B.md §2): Send, or Don't send. Owners and admins; the key must be the one shown.
        if (e === 'message') {
          if (!admin) return send(res, 403, { error: 'Only owners and admins send or hold back messages to customers.' });
          const p = g.pending;
          if (!p || typeof body.key !== 'string' || body.key !== p.key) return send(res, 409, { error: 'That message changed or was already handled. Look at it again.', run: runView(ws, auth, run) });
          const n = pendingNow(run, g, p);
          const what = `${PENDING_WHAT[p.kind]} for ${n.cust?.name || 'the customer'}`;
          if (body.action === 'skip') {
            delete g.pending;
            if (n.holder && n.mkey) n.holder[n.mkey] = { ...n.extra, state: 'declined', at: Date.now(), byId: auth.memberId };
            note(rec, `Not sent: ${what} (${auth.member} chose not to send it)`, auth.member);
            if (p.kind === 'remind' || p.kind === 'review') Object.assign(g, { skipped: true, skipReason: 'Not sent', skippedBy: null, skippedById: auth.memberId, skippedAt: Date.now(), waitReason: null });
            save();
            tell(run);
            settle(ws, auth);
            return send(res, 200, { run: runView(ws, auth, run), outcome: 'declined' });
          }
          if (body.action !== 'send') return send(res, 400, { error: 'Send it, or don’t.' });
          // Only a finished run's invoice email may still go (§8); a cancelled run sends nothing.
          if (run.status !== 'active' && !(run.status === 'done' && p.kind === 'invoice')) n.late ||= run.status === 'cancelled' ? 'the job came off its flow' : 'the job’s flow is finished';
          if (n.late) {
            dropPending(run, g, n.late);
            return send(res, 409, { error: `Too late: ${n.late}. It wasn’t sent.`, outcome: 'dropped', run: runView(ws, auth, run) });
          }
          const dg = custDigest(n.cust, n.msg);
          if (dg !== p.digest) {
            Object.assign(p, { key: rid(), preview: custPreview(n.cust, n.msg, { admin: true }), digest: dg });
            save();
            tell(run);
            return send(res, 409, { error: 'It changed since you saw it. Look at it again.', pending: pendingOut(p), run: runView(ws, auth, run) });
          }
          // Checked, and handed over, with no wait in between: a second press finds the marker.
          if (n.holder[n.mkey] && n.holder[n.mkey].state !== 'dropped') return send(res, 409, { error: 'That already went.', run: runView(ws, auth, run) });
          if (p.kind === 'remind') g.msgFor = { visitId: p.visitId, date: visitsOf(rec.id).find((x) => x.id === p.visitId)?.date || null };
          const out = await sendOnce(n.holder, n.mkey, n.extra, () => flowTell(ws, rec, n.cust, n.msg, auth.member));
          if (out.outcome === 'blocked') { if (g.pending) g.pending.lastTry = { at: Date.now(), reason: String(out.reason || 'Nothing could be sent.').slice(0, 200) }; }
          else { if (g.pending?.key === p.key) delete g.pending; g.waitReason = null; }
          save();
          tell(run);
          settle(ws, auth);
          return send(res, 200, { run: runView(ws, auth, run), outcome: out.outcome, ...(out.reason ? { reason: out.reason } : {}) });
        }
        if (e === 'done') {
          if (s.kind === 'quote') return send(res, 400, { error: `“${s.name}” finishes when the customer accepts the quote. Skip it with a reason if it was agreed another way.` });
          if (!(s.kind === 'custom' || (s.kind === 'details' && !(s.settings?.fields || []).length))) return send(res, 409, { error: `“${s.name}” finishes by itself when it’s done on the job.` });
          if (!mayAct(ws, auth, s)) return send(res, 403, { error: `“${s.name}” is for ${whoNow(ws, s).name || 'owners and admins'}.` });
          if (!g.marked) {
            if (currentGoal(run)?.id !== g.id) return send(res, 409, { error: 'Finish the steps before this one first.' });
            g.marked = { byId: auth.memberId, at: Date.now() };
            save();
          }
          tell(run);
          settle(ws, auth);
          return send(res, 200, { run: runView(ws, auth, run) });
        }
        if (e === 'check') {
          if (s.kind !== 'custom') return send(res, 409, { error: 'Only your own steps have a checklist here.' });
          if (!mayAct(ws, auth, s)) return send(res, 403, { error: `“${s.name}” is for ${whoNow(ws, s).name || 'owners and admins'}.` });
          const i = Number(body.item);
          if (!Number.isInteger(i) || i < 0 || i >= (s.settings?.checklist || []).length) return send(res, 400, { error: 'That checklist item isn’t there.' });
          // Unticking an item of a finished step reopens it (and a finished run): that's a reopen, so admins only.
          if (body.done === false && g.finished && !admin) return send(res, 403, { error: `“${s.name}” is finished. Only owners and admins reopen it.` });
          g.checks = [...(g.checks || [])];
          g.checks[i] = body.done !== false;
          save();
          tell(run);
          settle(ws, auth);
          return send(res, 200, { run: runView(ws, auth, run) });
        }
        if (e === 'skip') {
          if (!admin && (MONEY_KINDS.includes(s.kind) || AUTO_KINDS.includes(s.kind) || !(s.canSkip && mayAct(ws, auth, s)))) return send(res, 403, { error: `Only owners and admins can skip “${s.name}”.` });
          const why = cleanText(body.reason, 300).trim();
          if (!why) return send(res, 400, { error: 'Say why it’s being skipped.' });
          if (!g.skipped) {
            Object.assign(g, { skipped: true, skipReason: why, skippedById: auth.memberId, skippedAt: Date.now() });
            note(rec, `Skipped “${s.name}”: ${why}`, auth.member);
            save();
          }
          tell(run);
          settle(ws, auth);
          return send(res, 200, { run: runView(ws, auth, run) });
        }
        if (e === 'reopen') {
          if (!admin) return send(res, 403, { error: 'Only owners and admins reopen steps.' });
          // A check-in reopened looks at the job again (its round end stays where it was: PHASE4.md §5b).
          Object.assign(g, { skipped: false, skipReason: null, skippedById: null, skippedAt: null, skippedBy: null, marked: null, ...(AUTO_KINDS.includes(s.kind) ? { msg: null, waitReason: null } : {}), ...(s.kind === 'gearIn' ? { inHeld: false } : {}) });
          note(rec, `Reopened “${s.name}”`, auth.member);
          save();
          tell(run);
          settle(ws, auth);
          return send(res, 200, { run: runView(ws, auth, run) });
        }
      }
      return send(res, 404, { error: 'Unknown endpoint' });
    } catch (err) {
      if (err.status) return send(res, err.status, { error: err.message });
      throw err;
    }
  }

  // An invoice made from a run's Invoice step: that step reads it (a voided one is replaced by the next).
  function bindInvoice(rec, inv, stepId) {
    const run = activeRun(rec.id);
    const g = run && stepAt(run, stepId);
    if (!g || g.step.kind !== 'invoice') return;
    const was = g.invoiceId && db.invoices?.[g.invoiceId];
    if (!was || was.status === 'void') g.invoiceId = inv.id;
  }
  // ---------- customer messages (PHASE3.md §3) ----------
  // Every message: the marker saved (and written to disk) before anything goes; sent, or removed when nothing left
  // Kloomie (blocked: tried again later), or unsure when it may have gone (never sent again by itself).
  async function sendOnce(holder, key, extra, fn) {
    holder[key] = { ...extra, state: 'sending', at: Date.now() };
    save();
    await saveNow();
    let out;
    try { out = await fn(); } catch (e) { out = { outcome: 'unsure', reason: String(e?.message || e).slice(0, 200) }; }
    if (out.outcome === 'sent' && CRASH_AFTER_SEND) process.exit(1); // test only: died before "sent" was kept
    if (out.outcome === 'sent') holder[key] = { ...extra, state: 'sent', at: Date.now(), via: out.via };
    else if (out.outcome === 'unsure') holder[key] = { ...extra, state: 'unsure', at: Date.now(), reason: out.reason };
    else delete holder[key];
    save();
    return out;
  }
  // A marker still "sending" at start: the server stopped mid-send. It may have gone: unsure, never sent again.
  {
    const fix = (m) => { if (m?.state === 'sending') { m.state = 'unsure'; m.reason = 'The server stopped while sending it'; return true; } return false; };
    let any = false;
    for (const g of Object.values(db.goals || {})) {
      if (g.kind !== 'step') continue;
      for (const k of ['msg', 'quoteTold', 'followed', 'invoiceTold']) any = fix(g[k]) || any;
      for (const per of Object.values(g.reminded || {})) for (const m of Object.values(per)) any = fix(m) || any;
    }
    if (any) save();
  }
  function skipByKloomie(c, g, rec, why) {
    Object.assign(g, { skipped: true, skipReason: why, skippedBy: 'kloomie', skippedById: null, skippedAt: Date.now(), waitReason: null });
    note(rec, `Kloomie skipped “${g.step.name}”: ${why}`, 'Kloomie');
    save();
    tell(c);
  }
  const addDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const NINE = 9 * 60;
  // ---------- Ask me first (PHASE3B.md §2) ----------
  // A message due on a step that isn't set to send by itself waits as g.pending (one per step at a time; a newer one
  // waits its turn) for an owner or admin to press Send or Don't send. Its words are rebuilt when it's sent and must be
  // what was shown; when it's too late (the visit day came, the quote was answered, the invoice paid or voided) it's
  // dropped and noted, never sent late.
  const askFirst = (step, g = null) => !!g?.askOnce || step?.settings?.send !== 'auto';
  const PENDING_WHAT = { remind: 'Day-before reminder', review: 'Review request', quoteFollow: 'Quote follow-up', invoice: 'Invoice email', payReminder: 'Payment reminder' };
  function pendingNow(c, g, p) {
    const ws = db.workspaces[c.wsId], rec = recOf(c);
    if (!ws || !rec) return { late: 'The job is gone' };
    const cust = customerOf(rec);
    const clock = teamClock(ws);
    let msg = null, holder = g, mkey = 'msg', extra = {}, late = null;
    if (p.kind === 'remind') {
      const v = visitsOf(rec.id).find((x) => x.id === p.visitId);
      if (currentGoal(c) !== g) late = 'The step isn’t up any more';
      else if (!v || v.done) late = 'The visit is gone';
      else if (v.date <= clock.today) late = v.date === clock.today ? 'the visit is today' : 'the visit has passed';
      else msg = flowMsg.remind(ws, rec, cust, v);
    } else if (p.kind === 'review') {
      if (currentGoal(c) !== g) late = 'The step isn’t up any more';
      else msg = flowMsg.review(ws, rec, cust, g.step.settings?.url || teamReviewUrl(ws));
    } else if (p.kind === 'quoteFollow') {
      mkey = 'followed'; extra = { token: p.token };
      if (rec.answer) late = 'the customer answered the quote';
      else if (!rec.share || rec.share.token !== p.token || (rec.share.expiresAt && rec.share.expiresAt < Date.now())) late = 'the quote link changed';
      else if (g.skipped) late = 'the quote step was skipped';
      else msg = flowMsg.quoteFollow(ws, rec, cust, quoteUrlOf(rec));
    } else if (p.kind === 'invoice') {
      mkey = 'invoiceTold'; extra = { invoiceId: p.invoiceId };
      const inv = db.invoices?.[p.invoiceId];
      if (!inv || inv.status === 'void') late = 'the invoice was voided';
      else if (inv.status === 'paid') late = 'the invoice is paid';
      else if (g.skipped) late = 'the invoice step was skipped';
      else msg = flowMsg.invoice(ws, rec, cust, inv, invoiceUrl(inv), invoiceTotals(inv).total);
    } else if (p.kind === 'payReminder') {
      g.reminded ||= {};
      holder = (g.reminded[p.invoiceId] ||= {}); mkey = String(p.day);
      const inv = db.invoices?.[p.invoiceId];
      if (!inv || inv.status === 'void') late = 'the invoice was voided';
      else if (!['sent', 'viewed', 'partial'].includes(inv.status) || !(invoiceTotals(inv).balance > 0)) late = 'the invoice is paid';
      else if (g.skipped) late = 'the payment step was skipped';
      else msg = flowMsg.payReminder(ws, rec, cust, inv, invoiceUrl(inv), invoiceTotals(inv).balance);
    }
    if (!late) late = flowReach(cust);
    return { ws, rec, cust, msg, holder, mkey, extra, late };
  }
  const pendingOut = (p) => ({ key: p.key, kind: p.kind, preview: p.preview, dueAt: p.dueAt, createdAt: p.createdAt, ...(p.day ? { day: p.day } : {}), ...(p.lastTry ? { lastTry: p.lastTry } : {}) });
  function makePending(c, g, p) {
    const n = pendingNow(c, g, p);
    if (n.late || !n.msg) return false;
    g.pending = { ...p, key: rid(), preview: custPreview(n.cust, n.msg, { admin: true }), digest: custDigest(n.cust, n.msg), dueAt: Date.now(), createdAt: Date.now() };
    g.waitReason = null;
    const ws = n.ws;
    const msg = { title: `${PENDING_WHAT[p.kind]} for ${n.cust?.name || 'the customer'} is ready to send`, text: `On ${PJ.recName(db.projects[n.rec.projectId], n.rec) || 'the job'}: Send it or don’t, from the job.`, kind: 'jobflow', key: `pending:${g.id}` };
    notifyAdmins(ws.id, msg);
    if (c.ownerId && !isAdmin({ memberId: c.ownerId, role: memberOf(ws, c.ownerId)?.role })) notify(ws.id, c.ownerId, msg);
    note(n.rec, `${PENDING_WHAT[p.kind]} ready to send: waiting for an OK`, 'Kloomie');
    save();
    tell(c);
    return true;
  }
  // Too late: dropped for good (its marker is kept as dropped, so it isn't asked again) and noted.
  function dropPending(c, g, why) {
    const p = g.pending;
    if (!p) return;
    const n = pendingNow(c, g, p);
    delete g.pending;
    const rec = recOf(c);
    if (n.holder && n.mkey && !n.holder[n.mkey]) n.holder[n.mkey] = { ...n.extra, state: 'dropped', at: Date.now(), reason: why };
    if (rec) note(rec, `Not sent: ${PENDING_WHAT[p.kind]}, ${why}`, 'Kloomie');
    if ((p.kind === 'remind' || p.kind === 'review') && currentGoal(c) === g && rec) skipByKloomie(c, g, rec, `Not sent: ${why}`);
    save();
    tell(c);
  }
  // Each waiting message checked: too late → dropped; its words changed → the new preview, and a new key.
  function checkPending(c) {
    for (const g of stepGoals(c)) {
      if (!g.pending) continue;
      const n = pendingNow(c, g, g.pending);
      if (n.late) { dropPending(c, g, n.late); continue; }
      const dg = custDigest(n.cust, n.msg);
      if (dg !== g.pending.digest) { Object.assign(g.pending, { key: rid(), preview: custPreview(n.cust, n.msg, { admin: true }), digest: dg }); save(); tell(c); }
    }
  }

  // The automatic invoice, emailed once per invoice, until it's paid or void. The email belongs to the invoice, not
  // the run: it still goes (or asks) after the run finishes, since a flow can end at its Invoice step.
  async function invoiceEmail(c, ws, rec) {
    const ig = stepGoals(c).find((x) => x.step?.kind === 'invoice');
    const inv = ig && !ig.skipped && ig.step.how === 'auto' && ig.step.settings?.email !== false && ig.invoiceId && db.invoices?.[ig.invoiceId];
    if (!inv || ig.pending || !inv.sentAt || ['paid', 'void'].includes(inv.status) || ig.invoiceTold?.invoiceId === inv.id) return;
    const cust = customerOf(rec);
    if (flowReach(cust)) return; // can't be reached: nothing to do, and nothing to tell anyone (this runs every tick)
    if (askFirst(ig.step, ig)) return void makePending(c, ig, { kind: 'invoice', invoiceId: inv.id });
    const out = await sendOnce(ig, 'invoiceTold', { invoiceId: inv.id }, () => flowTell(ws, rec, cust, flowMsg.invoice(ws, rec, cust, inv, invoiceUrl(inv), invoiceTotals(inv).total), 'Kloomie'));
    if (out.outcome !== 'blocked') tell(c); // a blocked try changes nothing and is tried again next tick: no news
  }

  let msgBusy = false;
  async function autoMessages() {
    if (msgBusy || !flowTell) return;
    msgBusy = true;
    try {
      for (const c of Object.values(db.campaigns)) {
        if (!isJobRun(c)) continue;
        // A cancelled run sends nothing more; a finished one sends nothing but its invoice's email (above). Anything
        // else still waiting is dropped.
        if (c.status !== 'active') {
          for (const g of stepGoals(c)) {
            if (!g.pending) continue;
            if (c.status === 'done' && g.pending.kind === 'invoice') checkPending(c);
            else dropPending(c, g, c.status === 'cancelled' ? 'the job came off its flow' : 'the job’s flow is finished');
          }
          const fws = db.workspaces[c.wsId], frec = recOf(c);
          if (c.status === 'done' && fws && frec && sendable(fws)) await invoiceEmail(c, fws, frec);
          continue;
        }
        const ws = db.workspaces[c.wsId];
        const rec = recOf(c);
        if (!ws || !rec || !sendable(ws)) continue;
        const clock = teamClock(ws);
        const cur = currentGoal(c);
        const wait = (g, why) => { if (g.waitReason !== why) { g.waitReason = why; save(); tell(c); } };
        checkPending(c);
        // The current step, when it's one Kloomie does.
        if (cur && AUTO_KINDS.includes(cur.step.kind) && !cur.msg && !cur.pending && !cur.skipped) {
          const cust = customerOf(rec);
          const why = flowReach(cust);
          if (why) { skipByKloomie(c, cur, rec, why); continue; }
          let msg = null;
          if (cur.step.kind === 'remind') {
            const kind = (cur.step.settings?.visitKind || '').toLowerCase();
            const v = visitsOf(rec.id).find((x) => !x.done && x.date >= clock.today && (!kind || String(x.kind || '').toLowerCase() === kind));
            if (!v) { wait(cur, 'No visit booked to remind about'); continue; }
            if (v.date === clock.today) { skipByKloomie(c, cur, rec, 'The visit is today, so there’s nothing to remind about'); continue; }
            if (v.date > clock.tomorrow || clock.min < NINE) {
              const day = addDays(v.date, -1);
              const when = day === clock.today ? 'today' : new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
              wait(cur, `Goes ${when === 'today' ? 'today' : 'on ' + when} at 9am, the day before the visit`);
              continue;
            }
            if (askFirst(cur.step, cur)) { makePending(c, cur, { kind: 'remind', visitId: v.id }); continue; }
            msg = flowMsg.remind(ws, rec, cust, v);
            cur.msgFor = { visitId: v.id, date: v.date };
          } else {
            const url = cur.step.settings?.url || teamReviewUrl(ws);
            if (!url) { wait(cur, 'Add a review link (on the step, or in Settings → Customer messages)'); continue; }
            const due = (cur.currentSince || Date.now()) + (cur.step.settings?.delayHours ?? 1) * (DAY_MS / 24);
            if (Date.now() < due) { wait(cur, `Goes ${cur.step.settings?.delayHours ?? 1} hour(s) after it came up`); continue; }
            if (askFirst(cur.step, cur)) { makePending(c, cur, { kind: 'review' }); continue; }
            msg = flowMsg.review(ws, rec, cust, url);
          }
          const out = await sendOnce(cur, 'msg', {}, () => flowTell(ws, rec, cust, msg, 'Kloomie'));
          // Blocked: the waiting reason says why (and tells, only when it changes); it's tried again next tick.
          if (out.outcome === 'blocked') { wait(cur, out.reason); continue; }
          cur.waitReason = null; save();
          tell(c);
          sweepNow(c.wsId, 'Kloomie', null);
          continue;
        }
        // The quote's follow-up: once per live, unanswered link, while the quote step is open.
        const qg = stepGoals(c).find((x) => x.step?.kind === 'quote');
        const fu = qg?.step.settings?.followUpDays || 0;
        if (qg && fu > 0 && !qg.skipped && !qg.pending && rec.share && !rec.answer && !(rec.share.expiresAt && rec.share.expiresAt < Date.now()) && qg.followed?.token !== rec.share.token && Date.now() >= rec.share.createdAt + fu * DAY_MS) {
          const cust = customerOf(rec);
          // Unreachable: nothing happens and nobody is told (this runs every tick).
          if (!flowReach(cust) && askFirst(qg.step, qg)) makePending(c, qg, { kind: 'quoteFollow', token: rec.share.token });
          else if (!flowReach(cust)) { const out = await sendOnce(qg, 'followed', { token: rec.share.token }, () => flowTell(ws, rec, cust, flowMsg.quoteFollow(ws, rec, cust, quoteUrlOf(rec)), 'Kloomie')); if (out.outcome !== 'blocked') tell(c); }
        }
        await invoiceEmail(c, ws, rec);
        // Payment reminders: calendar days past due on the team's clock, from 9am, while a balance remains.
        const pg = stepGoals(c).find((x) => x.step?.kind === 'payment');
        const days = pg?.step.settings?.reminders || [];
        if (pg && days.length && !pg.skipped && !pg.pending && clock.min >= NINE) {
          for (const pi of payInvoices(c, rec)) {
            if (!pi.due || !['sent', 'viewed', 'partial'].includes(pi.status) || !(invoiceTotals(pi).balance > 0)) continue;
            const reached = days.filter((d) => addDays(pi.due, d) <= clock.today);
            if (!reached.length) continue;
            pg.reminded ||= {};
            const hist = (pg.reminded[pi.id] ||= {});
            const last = reached.at(-1);
            if (hist[last]) continue;
            for (const d of reached.slice(0, -1)) hist[d] ||= { state: 'passed', at: Date.now() };
            const cust = customerOf(rec);
            if (flowReach(cust)) continue;
            if (askFirst(pg.step, pg)) { makePending(c, pg, { kind: 'payReminder', invoiceId: pi.id, day: last }); break; }
            const out = await sendOnce(hist, String(last), {}, () => flowTell(ws, rec, cust, flowMsg.payReminder(ws, rec, cust, pi, invoiceUrl(pi), invoiceTotals(pi).balance), 'Kloomie'));
            if (out.outcome !== 'blocked') tell(c);
          }
        }
      }
    } finally { msgBusy = false; }
  }

  // ---------- Phase 4: a job's stack, the job in chat (PHASE4.md §1, §4) ----------
  // One stack per job: made in one synchronous turn, so two requests at once get the same one.
  function ensureStack(ws, rec) {
    let st = rec.stackId && ws.stacks.find((x) => x.id === rec.stackId);
    if (!st) st = ws.stacks.find((x) => x.recordId === rec.id);
    if (!st) {
      st = { id: rid(8), name: PJ.recName(db.projects[rec.projectId], rec).slice(0, 40), recordId: rec.id };
      ws.stacks.push(st);
      broadcast(ws.id, { type: 'workspace' });
    }
    if (rec.stackId !== st.id) { rec.stackId = st.id; rec.updatedAt = Date.now(); }
    save();
    return { id: st.id, name: st.name, recordId: st.recordId };
  }
  const isJobRecord = (rec) => !!rec && isJobList(typeOfRec(rec));
  // A job pinned to a chat, for someone who sees it: its name, its flow's icon, and the step it's on.
  function pinInfo(rec) {
    const run = rec && shownRun(rec.id);
    const cur = run?.status === 'active' ? currentGoal(run) : null;
    return { label: PJ.recName(db.projects[rec.projectId], rec), icon: (run && db.jobFlows[run.flowId]?.icon) || '🛠️', next: cur?.step?.name || null };
  }
  // A campaign a Campaign step made was deleted: the step is open again and makes a new one next time (§3).
  function campaignGone(k) {
    for (const g of Object.values(db.goals)) if (g.kind === 'step' && g.campaign?.id === k.id && g.campaign.state === 'made') { g.campaign = { id: k.id, state: 'deleted', at: Date.now() }; const c = db.campaigns[g.campaignId]; if (c) tell(c); }
  }

  // ---------- Phase 4: stock used when the work is done (PHASE4.md §5, §5.1) ----------
  // Start to finish with nothing awaited: the moves and the marker (g.stockUsed) are kept together. Lines for one
  // Inventory item are added up; the use is capped at what's at the place; what can't be used is noted, never blocking.
  function useStock(ws, c, g, rec) {
    const owner = memberOf(ws, c.ownerId) || ws.members.find((x) => x.role === 'owner');
    const as = { memberId: owner.id, member: owner.name, role: owner.role, wsId: ws.id };
    const f = itemsField(typeOfRec(rec));
    const rows = (f && rec.values[f.id]?.rows) || [];
    const place = db.invPlaces?.[g.step.settings.fromPlace];
    const key = `${c.id}:${g.id}:${(g.reopens || 0) + 1}`;
    const notes = [], used = [], moves = [];
    const sum = new Map();
    for (const r of rows) {
      const m = /^item:(.+)$/.exec(String(r?.from || ''));
      const it = m && db.jobItems[m[1]];
      if (!it || it.wsId !== ws.id) continue;
      if (!it.invItemId) { notes.push(`${it.name} isn’t linked to Inventory`); continue; }
      const x = db.invItems?.[it.invItemId];
      if (!x || x.wsId !== ws.id || x.archived) { notes.push(`${it.name}: its Inventory item is gone`); continue; }
      if (x.track === 'units') { notes.push(`${x.name} is checked out one by one, not used up`); continue; }
      const iu = String(it.unit || '').trim(), xu = String(x.unit || '').trim();
      if (iu && xu && iu.toLowerCase() !== xu.toLowerCase()) { notes.push(`Units differ: ${iu} vs ${xu}`); continue; }
      const q = Number(r.qty) || 0;
      if (q <= 0) continue;
      const e = sum.get(x.id) || { x, qty: 0 };
      e.qty += q;
      sum.set(x.id, e);
    }
    for (const { x, qty } of sum.values()) {
      const have = place && place.wsId === ws.id ? x.stock?.[place.id] || 0 : 0;
      const n = Math.round(Math.min(qty, have) * 1000) / 1000;
      if (n < qty) notes.push(`Short ${Math.round((qty - n) * 1000) / 1000} × ${x.name} at ${place?.name || 'the place'}`);
      if (n <= 0 || !stockMove) continue;
      try {
        const mv = stockMove(ws, as, { kind: 'use', itemId: x.id, qty: n, from: place.id, jobId: rec.id, goalId: g.id, note: `Used on the job (${g.step.name})` });
        mv.key = key;
        moves.push(mv.id);
        used.push({ itemId: x.id, name: x.name, qty: n });
      } catch (e) { notes.push(`${x.name}: ${e.message}`); }
    }
    g.stockUsed = { at: Date.now(), key, moves, used, notes };
    if (used.length || notes.length) note(rec, `Stock for “${g.step.name}”: ${[used.map((u) => `${u.qty} × ${u.name}`).join(', '), ...notes].filter(Boolean).join('; ')}`, 'Kloomie');
    save();
  }

  // ---------- Phase 4: jobs and clients on the map (PHASE4.md §2) ----------
  // Looked up on request: a memory-only cache per team and address for 10 minutes, never written anywhere.
  const MAP_MS = 10 * 60_000, MAP_MAX = 200;
  const mapCache = new Map(), mapFlying = new Map(); // done lookups; lookups under way (two requests share one)
  const normAddr = (a) => String(a || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d + 'T12:00:00Z')) && new Date(Date.parse(d + 'T12:00:00Z')).toISOString().slice(0, 10) === d;
  async function mapJobs(ws, auth, qs) {
    if (!mapsOn()) return { body: { points: [], more: 0, missing: 0, off: true } };
    const today = teamClock(ws).today;
    const from = qs.get('from') || today;
    const to = qs.get('to') || (isDay(from) ? addDays(from, 30) : '');
    if (!isDay(from) || !isDay(to)) return { status: 400, body: { error: 'Give the days as YYYY-MM-DD.' } };
    if (from > to) return { status: 400, body: { error: 'The first day comes after the last.' } };
    if (Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1 > 366) return { status: 400, body: { error: 'Look at 366 days at most.' } };
    const undated = qs.get('undated') === '1';
    const admin = isAdmin(auth);
    const jobs = [], clientsOnJobs = new Set();
    // The team's job visits in the range, by job, gathered once (a visit is one entry per person on it).
    const byVisit = new Map();
    for (const e of Object.values(db.entries || {})) {
      if (e.wsId !== ws.id || !e.visitId || !e.recordId || !isDay(e.date || '') || e.date < from || e.date > to) continue;
      (byVisit.get(e.visitId) || byVisit.set(e.visitId, []).get(e.visitId)).push(e);
    }
    const visitsIn = new Map();
    for (const list of byVisit.values()) {
      const e = list[0];
      (visitsIn.get(e.recordId) || visitsIn.set(e.recordId, []).get(e.recordId)).push({ id: e.visitId, kind: e.visit || 'Visit', date: e.date, start: e.start ?? null, end: e.end ?? null, done: list.every((x) => x.done), memberIds: [...new Set(list.map((x) => x.memberId))] });
    }
    const nameOf = (id) => memberOf(ws, id)?.name || null;
    for (const p of Object.values(db.projects)) {
      if (p.wsId !== ws.id || !PJ.sees(p, auth.memberId)) continue;
      const lists = p.types.filter(isJobList);
      for (const rec of Object.values(db.records)) {
        if (rec.projectId !== p.id) continue;
        const t = lists.find((x) => x.id === rec.typeId);
        if (!t || !PJ.recordAt(rec.id, ws.id, auth.memberId)) continue; // the job's own visibility, as its stack
        const cf = fieldBy(t, (f) => f.type === 'contact');
        const contact = cf && db.contacts?.[rec.values[cf.id]];
        const af = fieldBy(t, (f) => f.key === 'address');
        const address = String((af && rec.values[af.id]) || (contact?.wsId === ws.id && contact.address) || '').trim();
        if (!address) continue;
        const df = fieldBy(t, (f) => f.key === 'scheduled');
        const sd = String((df && rec.values[df.id]) || '').slice(0, 10);
        const scheduled = isDay(sd) ? sd : null;
        // In the range by its Scheduled day or by a visit in it (a job with visits on several days shows on each).
        const visits = (visitsIn.get(rec.id) || []).sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : (x.start ?? -1) - (y.start ?? -1))).slice(0, 20);
        const inRange = scheduled && scheduled >= from && scheduled <= to;
        if (!inRange && !visits.length && (scheduled || !undated)) continue;
        if (contact) clientsOnJobs.add(contact.id); // a client with a job on this map isn't a point of its own
        const sf = fieldBy(t, (f) => f.type === 'select' && ['status', 'stage'].includes(f.key));
        const run = shownRun(rec.id);
        const cur = run?.status === 'active' ? currentGoal(run) : null;
        // Who's on it: the job's person fields (crew lead, assigned to…) and everyone on its visits in the range.
        const who = new Set(t.fields.filter((f) => f.type === 'person' && rec.values[f.id]).map((f) => rec.values[f.id]));
        for (const v of visits) for (const id of v.memberIds) who.add(id);
        const people = [...who].map((id) => ({ id, name: nameOf(id) })).filter((x) => x.name);
        const client = contact?.wsId === ws.id ? contact.name || contact.company || null : null;
        jobs.push({ kind: 'job', id: rec.id, projectId: p.id, name: PJ.recName(p, rec), address, client, stage: (sf && sf.choices.find((x) => x.id === rec.values[sf.id])?.label) || null, flow: run?.flowName || null, next: cur?.step?.name || null, scheduled, day: (inRange ? scheduled : null) || visits[0]?.date || scheduled, people,
          visits: visits.map((v) => ({ ...v, people: v.memberIds.map(nameOf).filter(Boolean) })) });
      }
    }
    const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    jobs.sort((a, b) => cmp(a.day || '~', b.day || '~') || cmp(a.name, b.name) || cmp(a.id, b.id));
    const clients = !admin || qs.get('clients') === '0' ? [] : Object.values(db.contacts || {}).filter((x) => x.wsId === ws.id && !x.deletedAt && String(x.address || '').trim() && !clientsOnJobs.has(x.id))
      .map((x) => ({ kind: 'client', id: x.id, name: x.name || 'Client', address: String(x.address).trim() })).sort((a, b) => cmp(a.name, b.name) || cmp(a.id, b.id));
    const all = [...jobs, ...clients];
    const shown = all.slice(0, MAP_MAX);
    // One lookup per distinct address (at most 200), 10 at a time, 5 seconds each; a failure leaves its points out.
    const now = Date.now();
    for (const [k, v] of mapCache) if (now - v.at > MAP_MS) mapCache.delete(k);
    const want = [...new Set(shown.map((x) => normAddr(x.address)))].slice(0, MAP_MAX);
    const found = new Map();
    let i = 0;
    const worker = async () => {
      while (i < want.length) {
        const a = want[i++];
        const ck = ws.id + '|' + a;
        const hit = mapCache.get(ck);
        if (hit) { found.set(a, hit.ll); continue; }
        try {
          let fly = mapFlying.get(ck);
          if (!fly) { fly = geocode(a).finally(() => mapFlying.delete(ck)); mapFlying.set(ck, fly); }
          const ll = await fly;
          if (ll === undefined) continue;
          mapCache.set(ck, { at: Date.now(), ll });
          found.set(a, ll);
        } catch { /* failed or slow: left out, counted as missing, tried again next time */ }
      }
    };
    await Promise.all(Array.from({ length: 10 }, worker));
    const points = [];
    let missing = 0;
    for (const x of shown) {
      const ll = found.get(normAddr(x.address));
      if (!ll) { missing++; continue; }
      points.push({ ...x, lat: ll[1], lng: ll[0] });
    }
    return { body: { points, more: all.length - shown.length, missing } };
  }

  // ---------- Phase 4 sweep: what's kept the first time a step is met (PHASE4.md §5, §5b) ----------
  // A check-in's round end is fixed the first time it's done and never moved. Answers whether anything changed.
  function linksSweep(wsId) {
    let changed = false;
    for (const c of Object.values(db.campaigns)) {
      if (c.wsId !== wsId || !isJobRun(c) || c.status === 'cancelled' || !recOf(c)) continue;
      for (const g of stepGoals(c)) {
        if (g.step?.kind === 'gearIn' && !g.inHeld && !g.skipped && stepMet(g)) { g.inHeld = true; if (!g.roundEnd) g.roundEnd = Date.now(); changed = true; }
        // Stock: once, the first time the work is done in this run (kept across reopens: §5).
        if (g.step?.kind === 'work' && g.step.settings?.useStock && !g.stockUsed && !g.skipped && stepMet(g)) { useStock(db.workspaces[wsId], c, g, recOf(c)); changed = true; }
        else if (g.step?.kind === 'gearIn' && g.skipped && !g.roundEnd) { g.roundEnd = Date.now(); changed = true; }
      }
    }
    // A Campaign step that's come up makes its campaign: the id chosen, the marker kept and the campaign made in one
    // synchronous turn (§3, §5.1). Deleted: a new one, with a new id. A marker naming one that never existed (an older
    // backup): made again with the same id, so there's never two.
    const ws = db.workspaces[wsId];
    for (const c of Object.values(db.campaigns)) {
      if (c.wsId !== wsId || !isJobRun(c) || c.status !== 'active' || c.moved?.hold || !campaignFromSnapshot) continue;
      const rec = recOf(c);
      const cur = rec && currentGoal(c);
      if (!cur || cur.step?.kind !== 'campaign' || cur.skipped) continue;
      const mk = cur.campaign;
      if (mk?.state === 'made' && db.campaigns[mk.id]) continue;
      const snap = cur.step.settings?.template;
      if (!snap) continue;
      const id = mk?.state === 'made' ? mk.id : rid();
      const was = cur.campaign;
      cur.campaign = { id, state: 'made', at: Date.now() };
      try {
        campaignFromSnapshot(ws, c.ownerId, snap, { id, name: `${snap.name || 'Campaign'} · ${PJ.recName(db.projects[rec.projectId], rec)}`.slice(0, 80), recordId: rec.id });
        note(rec, `Started the campaign for “${cur.step.name}”`, 'Kloomie');
      } catch (e) {
        // Made but not filled in: it exists, so the marker stays (no second one); not made at all: try again later.
        if (!db.campaigns[id]) cur.campaign = was;
        console.error('A Campaign step couldn’t make its campaign:', e.message);
      }
      changed = true;
      tell(c);
    }
    if (changed) save();
    return changed;
  }

  // ---------- automatic billing (PHASE2.md §1.4) ----------
  // Each going run on an automatic-billing flow whose Invoice step has come up: make its invoice once (as the run's
  // owner, kept before sending), then send it through the same path as the app, the rules' hold included. Waiting
  // states (held, $0, owner can't send, refused) never retry by themselves. Answers whether anything changed.
  function autoBill(wsId) {
    const ws = db.workspaces[wsId];
    if (!ws || !makeInvoice || !sendInvoice) return false;
    let changed = false;
    // When each run's current step came up in this cycle (a Review request's delay counts from then).
    for (const c of Object.values(db.campaigns)) {
      if (c.wsId !== wsId || !isJobRun(c) || c.status !== 'active') continue;
      const cur = currentGoal(c);
      if (cur && cur.currentCycle !== (cur.reopens || 0)) { cur.currentSince = Date.now(); cur.currentCycle = cur.reopens || 0; changed = true; }
    }
    const setAuto = (g, a) => { if (JSON.stringify(g.auto || null) !== JSON.stringify(a)) { g.auto = a; changed = true; } };
    for (const c of Object.values(db.campaigns)) {
      if (c.wsId !== wsId || !isJobRun(c) || c.status !== 'active' || c.moved?.hold || billingOf(versionOf(c)?.body, db.workspaces[c.wsId]) !== 'auto') continue;
      const rec = recOf(c);
      const g = stepGoals(c).find((x) => x.step?.kind === 'invoice');
      if (!rec || !g || g.skipped || currentGoal(c)?.id !== g.id) continue;
      const owner = memberOf(ws, c.ownerId);
      const ownerOk = !!owner && isAdmin({ role: owner.role });
      const as = owner && { member: owner.name, memberId: owner.id, role: owner.role, wsId: ws.id };
      let inv = g.invoiceId && db.invoices?.[g.invoiceId];
      if (inv && inv.status === 'void') inv = null;
      if (!inv) {
        if (g.auto && g.auto.state !== 'owner') setAuto(g, null);
        if (!ownerOk) { setAuto(g, { state: 'owner', invoiceId: null, at: Date.now() }); continue; }
        inv = makeInvoice(ws, as, rec, typeOfRec(rec), g.step.id, versionOf(c)?.body?.dueDays ?? null);
        g.invoiceId = inv.id;
        setAuto(g, { state: 'made', invoiceId: inv.id, at: Date.now() });
        save(); // kept before the send: a crash or restart from here finds this invoice and sends it
      }
      if (inv.sentAt) { setAuto(g, { state: 'sent', invoiceId: inv.id, at: g.auto?.at || Date.now() }); continue; }
      if (g.auto?.state !== 'made' || g.auto.invoiceId !== inv.id) continue; // a draft made by hand, or one that waits
      if (!ownerOk) { setAuto(g, { state: 'owner', invoiceId: inv.id, at: Date.now() }); continue; }
      if (!(itemsTotals(inv.lines).total > 0)) { setAuto(g, { state: 'zero', invoiceId: inv.id, at: Date.now() }); continue; }
      if (FAIL_SEND) continue;
      const out = sendInvoice(ws, as, inv);
      if (out.status === 200) setAuto(g, { state: 'sent', invoiceId: inv.id, at: Date.now() });
      else if (out.status === 202) setAuto(g, { state: 'held', invoiceId: inv.id, at: Date.now(), approvalId: out.body?.approval?.id || null });
      else setAuto(g, { state: 'refused', invoiceId: inv.id, at: Date.now(), reason: String(out.body?.error || 'It couldn’t be sent.').slice(0, 300) });
      tell(c);
    }
    if (changed) save();
    return changed;
  }
  // An invoice changed: an automatic Invoice step follows its bound invoice, whatever sent it (the sweep, the app by
  // hand, an approval's replay); voiding it lets the next sweep make one replacement.
  function invoiceNews(inv) {
    for (const g of Object.values(db.goals)) {
      if (g.kind !== 'step' || g.step?.kind !== 'invoice' || g.wsId !== inv.wsId || (g.invoiceId !== inv.id && g.auto?.invoiceId !== inv.id)) continue;
      const c = db.campaigns[g.campaignId];
      if (!isJobRun(c) || billingOf(versionOf(c)?.body, db.workspaces[c.wsId]) !== 'auto') continue;
      if (inv.status === 'void') { g.auto = null; if (g.invoiceId === inv.id) g.invoiceId = null; }
      else if (inv.sentAt && g.auto?.state !== 'sent') g.auto = { state: 'sent', invoiceId: inv.id, at: Date.now() };
      else continue;
      save();
      tell(c);
    }
  }
  // The due days for an invoice made on a job: its going run's flow's, else none (the invoice's own default).
  const dueDaysFor = (rec) => { const v = versionOf(activeRun(rec.id))?.body; return Number.isInteger(v?.dueDays) ? v.dueDays : jobBillingOf(db.workspaces[rec.wsId]).dueDays; };
  // For the quote link on a job (projects.js): is it on a going run, and does that run have a quote step.
  const jobQuote = (rec) => { const c = rec && activeRun(rec.id); return c ? { onRun: true, quoteStep: stepGoals(c).some((g) => g.step?.kind === 'quote') } : null; };

  // Job deleted: its runs and their steps go; the steps' tasks stay as plain tasks.
  function dropFor(rec) {
    // Gear still out on a deleted job stays out with whoever has it; only the job link goes. The ledger keeps the
    // job's id as history (PHASE4.md §5b).
    for (const u of Object.values(db.invUnits || {})) if (u.jobId === rec.id) u.jobId = null;
    for (const c of runsOf(rec.id)) {
      for (const g of Object.values(db.goals)) if (g.campaignId === c.id) {
        for (const t of Object.values(db.tasks)) if (t.goalId === g.id) t.goalId = null;
        delete db.goals[g.id];
      }
      delete db.campaigns[c.id];
    }
  }

  // A phase renamed on a board (the flow builder's column titles, or the board's own): flows on that list, their
  // versions, and the steps of jobs running on them follow the new name, so nothing is lost by a rename (the choice's
  // id, which jobs keep, doesn't change). renames: [[old label, new label]].
  function stageRenamed(p, t, renames) {
    if (!renames.length) return;
    const to = (l) => { const r = l && renames.find(([a]) => a.toLowerCase() === String(l).toLowerCase()); return r ? r[1] : l; };
    // A step named for its phase (One step per phase) takes the new name too; any other name is the admin's own.
    const named = (n) => { const r = renames.find(([a]) => a === n); return r ? r[1] : n; };
    // The board's own flow's draft follows too, so its next publish keeps the board's new names.
    const own = boardFlow(p);
    const fix = (body, flowId) => {
      if (!body || !((body.list?.projectId === p.id && body.list?.typeId === t.id) || (own && flowId === own.id && body === own.draft))) return false;
      for (const st of body.steps || []) { if (st.stage) st.stage = to(st.stage); if (st.name) st.name = named(st.name); }
      for (const c of body.columns || []) c.label = to(c.label);
      if (body.phases) body.phases = Object.fromEntries(Object.entries(body.phases).map(([k, v]) => [to(k), v]));
      return true;
    };
    const flows = new Set();
    for (const f of Object.values(db.jobFlows)) if (fix(f.draft, f.id)) flows.add(f.id);
    for (const v of Object.values(db.jobFlowVersions)) if (fix(v.body)) flows.add(v.flowId);
    for (const g of Object.values(db.goals)) {
      if (g.kind !== 'step') continue;
      const c = db.campaigns[g.campaignId];
      const rec = c && isJobRun(c) && db.records[c.recordId];
      if (!rec || rec.projectId !== p.id || rec.typeId !== t.id) continue;
      if (g.stage) g.stage = to(g.stage);
      if (g.step?.stage) g.step.stage = to(g.step.stage);
      if (g.step?.name) { const n = named(g.step.name); if (n !== g.step.name) { if (g.title === g.step.name) g.title = n; g.step.name = n; } }
    }
    save();
  }
  return { autoStart, boardsSettle, jobBillingOf, stageRenamed, moveMissing, phaseText, ensureStack, shownRun, currentWho, reseeRuns, wake, tasksSweep, route, linksSweep, mapJobs, pinInfo, isJobRecord, campaignGone, stepMet, activeRun, isJobRun, isJobList, runsOf, bindInvoice, dropFor, tell, runView, autoBill, autoMessages, invoiceNews, dueDaysFor, jobQuote, priceListItems, itemPrice };
}
