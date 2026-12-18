// Projects: the long-lived things a business keeps track of (customers, deals, jobs, bids, quotes), as records
// with fields the team chooses, seen as a table or a board. A record with line items can go to a customer as a
// quote: a page of its own they open from a link, and accept or decline. A project has record types ("Contacts", "Deals"), each
// with fields and views; a record is one row of a type. Templates set a project up in one go; CRM is the first.
//
// Built to be integrated with from day one:
// - Every type and field has a key (contacts, close_date) that never changes when it's renamed, so outside
//   tools can rely on it.
// - The public API (/api/v1) takes an API key made in Settings, reads and writes records by those keys, and
//   matches records by an outside system's id (external_id) so a sync updates instead of duplicating.
// - Webhooks tell other systems when a record is created, changed or deleted, signed so they can check it
//   came from Kloomie, retried when the other end is down.
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import { privateIp, safeFetch } from './safefetch.js';
import { TRADES, KIND_STEPS, tradeType, tradeMenu, companionTypes, COMPANIONS } from './trades.js';
import * as FX from './formula.js';
import { TECH_TEMPLATE, TECH_LATER, techPrefix } from './tech.js';

export const FIELD_TYPES = ['text', 'number', 'money', 'date', 'select', 'multi', 'person', 'email', 'phone', 'url', 'checkbox', 'link', 'items', 'autonumber', 'files',
  // For jobs at a customer's place: who it's for (a contact), what gets done on site, what was measured, the
  // equipment there, materials used, readings taken, the permit, and the customer's sign-off.
  'contact', 'checklist', 'measure', 'equipment', 'materials', 'readings', 'signature', 'permit',
  // For gear that moves between sites (Equipment & assets): where it is now (an address and the spot, every move on
  // the timeline), the job it's at (a record in another project), and a locked field for a lock combo or a code,
  // sealed on the server and kept out of the record itself (rec.secrets), shown only when asked for and allowed.
  'location', 'job', 'secret',
  // Worked out, never typed in: a formula from the record's own fields ({Price} * {Qty}, {Expires} - today()), and a
  // rollup over the records a link field points at (the parts' cost added up). Kept nowhere: the server works them
  // out each time a record goes out, so the app, the API, webhooks and automations all see the same number.
  'formula', 'rollup'];
const CALC = new Set(['formula', 'rollup']);
// What a formula or rollup can read: things that are numbers, or count as one (a date in days, a tick as 1).
const NUMERIC = ['number', 'money', 'date', 'checkbox', 'items', 'formula', 'rollup'];
// Who can see what's in a locked field: everyone who sees the project, or only those who manage it.
const REVEAL = ['team', 'managers'];
const REVEALS_AN_HOUR = 30;
const TAG_RE = /^[A-Za-z0-9]{10}$/;
export const PERMIT_STATUS = ['Not needed', 'To apply', 'Applied', 'Approved', 'Inspection booked', 'Passed', 'Failed'];
const MEASURE_MODES = ['wh', 'area', 'length'];
const COLORS = ['gray', 'blue', 'green', 'amber', 'rose', 'violet', 'teal'];
const MAX_RECORDS = 50_000; // per team
const MAX_TYPES = 20;
const MAX_FIELDS = 60;
const MAX_VIEWS = 20;
const RECORD_EVENTS = ['record.created', 'record.updated', 'record.deleted'];
// Everything a webhook can hear. record.* come from Projects (and can be narrowed to one project); the rest
// come from across the team's Kloomie and go to webhooks set for every project.
export const EVENTS = [...RECORD_EVENTS,
  'contact.created', 'contact.updated', 'contact.deleted',
  'task.created', 'task.done',
  'visit.scheduled', 'visit.changed', 'visit.done', 'visit.cancelled',
  'invoice.created', 'invoice.sent', 'invoice.paid', 'invoice.voided', 'payment.received',
  'file.received', 'document.signed', 'text.received'];

const keyOf = (name) => String(name || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s-]+/g, '_').replace(/^(\d)/, '_$1').slice(0, 40) || 'field';
// A key not used yet among these: "stage", then "stage_2"…
const freeKey = (want, used) => {
  let k = keyOf(want);
  for (let n = 2; used.has(k); n++) k = `${keyOf(want)}_${n}`;
  return k;
};

// ---------- templates ----------
// A job to do once a quote is won: when, who, where, and how far along.
const JOBS_TYPE = { key: 'jobs', name: 'Jobs', singular: 'Job', icon: '🛠️', primary: 'job', fields: [
  { key: 'job', name: 'Job', type: 'text' },
  { key: 'client', name: 'Client', type: 'link', target: 'clients' },
  { key: 'status', name: 'Status', type: 'select', choices: [{ label: 'Scheduled', color: 'gray' }, { label: 'Measured', color: 'blue' }, { label: 'Ordered', color: 'violet' }, { label: 'Installing', color: 'amber' }, { label: 'Installed', color: 'teal' }, { label: 'Invoiced', color: 'rose' }, { label: 'Paid', color: 'green' }] },
  { key: 'install_date', name: 'Install date', type: 'date' },
  { key: 'crew', name: 'Crew lead', type: 'person' },
  { key: 'address', name: 'Address', type: 'text' },
  { key: 'value', name: 'Value', type: 'money' },
  { key: 'quote', name: 'Quote', type: 'link', target: 'quotes' },
  { key: 'materials', name: 'Materials', type: 'text' },
  { key: 'photos', name: 'Photos', type: 'files' },
], views: [{ name: 'Board', kind: 'board', groupBy: 'status' }, { name: 'Schedule', kind: 'table', sortBy: 'install_date' }] };
const CLIENTS_TYPE = { key: 'clients', name: 'Clients', singular: 'Client', icon: '🏢', primary: 'name', fields: [
  { key: 'name', name: 'Name', type: 'text' },
  { key: 'kind', name: 'Kind', type: 'select', choices: [{ label: 'Homeowner', color: 'blue' }, { label: 'Business', color: 'violet' }, { label: 'General contractor', color: 'amber' }, { label: 'Property manager', color: 'teal' }] },
  { key: 'contact', name: 'Contact person', type: 'text' },
  { key: 'email', name: 'Email', type: 'email' },
  { key: 'phone', name: 'Phone', type: 'phone' },
  { key: 'address', name: 'Address', type: 'text' },
], views: [{ name: 'All clients', kind: 'table' }] };
// A template is types with fields and views; ids are made fresh each time it's used. Fields refer to each
// other (links, the primary field, a board's column) by key here, and by id once made.
const choice = (label, color) => ({ label, color });
export const TEMPLATES = {
  tech: TECH_TEMPLATE,
  crm: {
    name: 'CRM', icon: '🤝', about: 'Contacts, companies and deals, with a pipeline board',
    types: [
      { key: 'contacts', name: 'Contacts', singular: 'Contact', icon: '👤', primary: 'name', fields: [
        { key: 'name', name: 'Name', type: 'text' },
        { key: 'email', name: 'Email', type: 'email' },
        { key: 'phone', name: 'Phone', type: 'phone' },
        { key: 'company', name: 'Company', type: 'link', target: 'companies' },
        { key: 'title', name: 'Title', type: 'text' },
        { key: 'stage', name: 'Stage', type: 'select', choices: [choice('Lead', 'gray'), choice('Contacted', 'blue'), choice('Qualified', 'violet'), choice('Customer', 'green'), choice('Lost', 'rose')] },
        { key: 'source', name: 'Source', type: 'select', choices: [choice('Website', 'blue'), choice('Referral', 'green'), choice('Cold call', 'amber'), choice('Event', 'violet'), choice('Other', 'gray')] },
        { key: 'owner', name: 'Owner', type: 'person' },
        { key: 'city', name: 'City', type: 'text' },
        { key: 'last_contacted', name: 'Last contacted', type: 'date' },
      ], views: [{ name: 'All contacts', kind: 'table' }, { name: 'By stage', kind: 'board', groupBy: 'stage' }] },
      { key: 'deals', name: 'Deals', singular: 'Deal', icon: '💰', primary: 'name', fields: [
        { key: 'name', name: 'Deal', type: 'text' },
        { key: 'value', name: 'Value', type: 'money' },
        { key: 'stage', name: 'Stage', type: 'select', choices: [choice('New', 'gray'), choice('Qualified', 'blue'), choice('Proposal', 'violet'), choice('Negotiation', 'amber'), choice('Won', 'green'), choice('Lost', 'rose')] },
        { key: 'close_date', name: 'Close date', type: 'date' },
        { key: 'contact', name: 'Contact', type: 'link', target: 'contacts' },
        { key: 'company', name: 'Company', type: 'link', target: 'companies' },
        { key: 'owner', name: 'Owner', type: 'person' },
      ], views: [{ name: 'Pipeline', kind: 'board', groupBy: 'stage' }, { name: 'All deals', kind: 'table' }] },
      { key: 'companies', name: 'Companies', singular: 'Company', icon: '🏢', primary: 'name', fields: [
        { key: 'name', name: 'Name', type: 'text' },
        { key: 'website', name: 'Website', type: 'url' },
        { key: 'phone', name: 'Phone', type: 'phone' },
        { key: 'industry', name: 'Industry', type: 'select', choices: [] },
        { key: 'city', name: 'City', type: 'text' },
        { key: 'owner', name: 'Owner', type: 'person' },
      ], views: [{ name: 'All companies', kind: 'table' }] },
    ],
  },
  bids: {
    name: 'Bids & Quotes', icon: '📐', about: 'Jobs you bid on, quotes you send, clients and a price list',
    types: [
      { key: 'quotes', name: 'Quotes', singular: 'Quote', icon: '🧾', primary: 'title', fields: [
        { key: 'title', name: 'Quote', type: 'text' },
        { key: 'number', name: 'Number', type: 'autonumber', prefix: 'Q-', start: 1001 },
        { key: 'client', name: 'Client', type: 'link', target: 'clients' },
        { key: 'status', name: 'Status', type: 'select', choices: [choice('Draft', 'gray'), choice('Sent', 'blue'), choice('Viewed', 'violet'), choice('Accepted', 'green'), choice('Declined', 'rose'), choice('Expired', 'amber')] },
        { key: 'items', name: 'Line items', type: 'items' },
        { key: 'issued', name: 'Issued', type: 'date' },
        { key: 'valid_until', name: 'Valid until', type: 'date' },
        { key: 'bid', name: 'Bid', type: 'link', target: 'bids' },
        { key: 'terms', name: 'Terms', type: 'text' },
        { key: 'owner', name: 'Owner', type: 'person' },
        { key: 'accepted_by', name: 'Accepted by', type: 'text' },
        { key: 'accepted_on', name: 'Accepted on', type: 'date' },
      ], views: [{ name: 'By status', kind: 'board', groupBy: 'status' }, { name: 'All quotes', kind: 'table' }] },
      { key: 'bids', name: 'Bids', singular: 'Bid', icon: '📐', primary: 'job', fields: [
        { key: 'job', name: 'Job', type: 'text' },
        { key: 'client', name: 'Client', type: 'link', target: 'clients' },
        { key: 'status', name: 'Status', type: 'select', choices: [choice('Researching', 'gray'), choice('Estimating', 'blue'), choice('Submitted', 'violet'), choice('Won', 'green'), choice('Lost', 'rose'), choice('No bid', 'amber')] },
        { key: 'bid_due', name: 'Bid due', type: 'date' },
        { key: 'site_visit', name: 'Site visit', type: 'date' },
        { key: 'location', name: 'Location', type: 'text' },
        { key: 'estimate', name: 'Estimate', type: 'items' },
        { key: 'scope', name: 'Scope', type: 'text' },
        { key: 'plans', name: 'Plans & specs', type: 'files' },
        { key: 'chance', name: 'Win chance', type: 'select', choices: [choice('Low', 'rose'), choice('Medium', 'amber'), choice('High', 'green')] },
        { key: 'competitors', name: 'Competing', type: 'text' },
        { key: 'result', name: 'Why we won or lost', type: 'text' },
        { key: 'owner', name: 'Estimator', type: 'person' },
      ], views: [{ name: 'Pipeline', kind: 'board', groupBy: 'status' }, { name: 'All bids', kind: 'table', sortBy: 'bid_due' }] },
      JOBS_TYPE,
      CLIENTS_TYPE,
      { key: 'price_list', name: 'Price list', singular: 'Item', icon: '🏷️', primary: 'item', fields: [
        { key: 'item', name: 'Item', type: 'text' },
        { key: 'description', name: 'Description', type: 'text' },
        // Units the trades price in (the team audit, step 6: roofing squares, linear feet and cubic yards were missing).
        { key: 'unit', name: 'Unit', type: 'select', choices: [choice('each', 'gray'), choice('sq ft', 'blue'), choice('lin ft', 'teal'), choice('square', 'rose'), choice('cu yd', 'amber'), choice('window', 'violet'), choice('hour', 'amber'), choice('day', 'teal'), choice('job', 'green')] },
        { key: 'price', name: 'Price', type: 'money' },
        { key: 'cost', name: 'Our cost', type: 'money' },
        { key: 'category', name: 'Category', type: 'select', choices: [] },
      ], views: [{ name: 'All items', kind: 'table' }] },
    ],
  },
  jobs: {
    name: 'Jobs & Installs', icon: '🛠️', about: 'Jobs from scheduled to paid, with crews, dates and photos',
    types: [JOBS_TYPE, CLIENTS_TYPE],
  },
  // Creative & Agencies: client projects, the deliverables in them (with the client's sign-off), and proposals the
  // client accepts online (a proposal has line items, so it gets the same accept page quotes do). Clients are Contacts.
  creative: {
    name: 'Client work', icon: '🎨', about: 'Clients, campaigns, deliverables, approvals',
    types: [
      { key: 'projects', name: 'Projects', singular: 'Project', icon: '🎯', primary: 'name', fields: [
        { key: 'name', name: 'Project', type: 'text' },
        { key: 'customer', name: 'Client', type: 'contact' },
        { key: 'status', name: 'Status', type: 'select', choices: [choice('Brief', 'gray'), choice('In progress', 'blue'), choice('Client review', 'violet'), choice('Approved', 'teal'), choice('Delivered', 'green'), choice('On hold', 'amber')] },
        { key: 'kind', name: 'Kind', type: 'select', choices: [choice('Campaign', 'violet'), choice('Brand', 'blue'), choice('Website', 'teal'), choice('Video', 'amber'), choice('Social', 'rose'), choice('Print', 'gray')] },
        { key: 'lead', name: 'Lead', type: 'person' },
        { key: 'start', name: 'Start', type: 'date' },
        { key: 'due', name: 'Due', type: 'date' },
        { key: 'budget', name: 'Budget', type: 'money' },
        { key: 'brief', name: 'Brief', type: 'text', long: true },
        { key: 'files', name: 'Files', type: 'files' },
      ], views: [{ name: 'Board', kind: 'board', groupBy: 'status' }, { name: 'Timeline', kind: 'timeline', start: 'start', end: 'due' }, { name: 'All projects', kind: 'table', sortBy: 'due' }] },
      { key: 'deliverables', name: 'Deliverables', singular: 'Deliverable', icon: '📦', primary: 'name', fields: [
        { key: 'name', name: 'Deliverable', type: 'text' },
        { key: 'project', name: 'Project', type: 'link', target: 'projects' },
        { key: 'status', name: 'Status', type: 'select', choices: [choice('To do', 'gray'), choice('In progress', 'blue'), choice('Internal review', 'amber'), choice('Client review', 'violet'), choice('Changes asked', 'rose'), choice('Approved', 'green')] },
        { key: 'owner', name: 'Owner', type: 'person' },
        { key: 'due', name: 'Due', type: 'date' },
        { key: 'round', name: 'Revision round', type: 'number' },
        { key: 'feedback', name: 'Client feedback', type: 'text', long: true },
        { key: 'files', name: 'Files', type: 'files' },
        { key: 'signoff', name: 'Client sign-off', type: 'signature' },
      ], views: [{ name: 'Board', kind: 'board', groupBy: 'status' }, { name: 'By due date', kind: 'table', sortBy: 'due' }] },
      { key: 'proposals', name: 'Proposals', singular: 'Proposal', icon: '🧾', primary: 'title', fields: [
        { key: 'title', name: 'Proposal', type: 'text' },
        { key: 'number', name: 'Number', type: 'autonumber', prefix: 'P-', start: 1001 },
        { key: 'customer', name: 'Client', type: 'contact' },
        { key: 'status', name: 'Status', type: 'select', choices: [choice('Draft', 'gray'), choice('Sent', 'blue'), choice('Viewed', 'violet'), choice('Accepted', 'green'), choice('Declined', 'rose'), choice('Expired', 'amber')] },
        { key: 'items', name: 'Line items', type: 'items' },
        { key: 'issued', name: 'Issued', type: 'date' },
        { key: 'valid_until', name: 'Valid until', type: 'date' },
        { key: 'project', name: 'Project', type: 'link', target: 'projects' },
        { key: 'terms', name: 'Terms', type: 'text' },
        { key: 'owner', name: 'Owner', type: 'person' },
        { key: 'accepted_by', name: 'Accepted by', type: 'text' },
        { key: 'accepted_on', name: 'Accepted on', type: 'date' },
      ], views: [{ name: 'By status', kind: 'board', groupBy: 'status' }, { name: 'All proposals', kind: 'table' }] },
    ],
  },
  // UGC (user-generated content): creators, the brand campaigns they make content for, each piece from brief to
  // posted (with the brand's sign-off), and what each creator is owed. Brands are Contacts.
  ugc: {
    name: 'UGC', icon: '🎬', about: 'Creators, brand campaigns, content from brief to posted, payouts',
    types: [
      { key: 'content', name: 'Content', singular: 'Piece', icon: '🎬', primary: 'name', fields: [
        { key: 'name', name: 'Piece', type: 'text' },
        { key: 'creator', name: 'Creator', type: 'link', target: 'creators' },
        { key: 'campaign', name: 'Campaign', type: 'link', target: 'campaigns' },
        { key: 'status', name: 'Status', type: 'select', choices: [choice('Brief sent', 'gray'), choice('Creator accepted', 'blue'), choice('Product shipped', 'teal'), choice('Filming', 'violet'), choice('Draft in', 'amber'), choice('Brand review', 'violet'), choice('Changes asked', 'rose'), choice('Approved', 'green'), choice('Posted', 'teal'), choice('Paid', 'green')] },
        { key: 'format', name: 'Format', type: 'select', choices: [choice('Video', 'violet'), choice('Photo', 'blue'), choice('Testimonial', 'green'), choice('Unboxing', 'amber'), choice('How-to', 'teal'), choice('Hook test', 'rose')] },
        { key: 'platforms', name: 'For', type: 'multi', choices: [choice('TikTok', 'gray'), choice('Instagram', 'rose'), choice('YouTube', 'rose'), choice('Facebook', 'blue'), choice('Paid ads', 'amber'), choice('Website', 'teal')] },
        { key: 'hook', name: 'Hook / angle', type: 'text' },
        { key: 'script', name: 'Script', type: 'text', long: true },
        { key: 'due', name: 'Draft due', type: 'date' },
        { key: 'round', name: 'Revision round', type: 'number' },
        { key: 'feedback', name: 'Brand feedback', type: 'text', long: true },
        { key: 'drafts', name: 'Drafts', type: 'files' },
        { key: 'final', name: 'Final files', type: 'files' },
        { key: 'live_link', name: 'Posted at', type: 'url' },
        { key: 'signoff', name: 'Brand sign-off', type: 'signature' },
      ], views: [{ name: 'Board', kind: 'board', groupBy: 'status' }, { name: 'By due date', kind: 'table', sortBy: 'due' }] },
      { key: 'creators', name: 'Creators', singular: 'Creator', icon: '🤳', primary: 'name', fields: [
        { key: 'name', name: 'Creator', type: 'text' },
        { key: 'handle', name: 'Handle', type: 'text' },
        { key: 'email', name: 'Email', type: 'email' },
        { key: 'phone', name: 'Phone', type: 'phone' },
        { key: 'platforms', name: 'Platforms', type: 'multi', choices: [choice('TikTok', 'gray'), choice('Instagram', 'rose'), choice('YouTube', 'rose'), choice('Facebook', 'blue')] },
        { key: 'niche', name: 'Niche', type: 'multi', choices: [choice('Beauty', 'rose'), choice('Fitness', 'green'), choice('Food', 'amber'), choice('Tech', 'blue'), choice('Home', 'teal'), choice('Pets', 'violet'), choice('Parenting', 'gray')] },
        { key: 'rate', name: 'Rate per piece', type: 'money' },
        { key: 'portfolio', name: 'Portfolio', type: 'url' },
        { key: 'samples', name: 'Samples', type: 'files' },
        { key: 'address', name: 'Ship-to address', type: 'text' },
        { key: 'status', name: 'Status', type: 'select', choices: [choice('Prospect', 'gray'), choice('Active', 'green'), choice('Paused', 'amber'), choice('Not a fit', 'rose')] },
        { key: 'rating', name: 'Rating', type: 'select', choices: [choice('★', 'gray'), choice('★★', 'amber'), choice('★★★', 'amber'), choice('★★★★', 'green'), choice('★★★★★', 'green')] },
      ], views: [{ name: 'All creators', kind: 'table' }, { name: 'By status', kind: 'board', groupBy: 'status' }] },
      { key: 'campaigns', name: 'Campaigns', singular: 'Campaign', icon: '📣', primary: 'name', fields: [
        { key: 'name', name: 'Campaign', type: 'text' },
        { key: 'customer', name: 'Brand', type: 'contact' },
        { key: 'status', name: 'Status', type: 'select', choices: [choice('Pitch', 'gray'), choice('Signed', 'blue'), choice('Casting', 'violet'), choice('In production', 'amber'), choice('Delivered', 'green'), choice('Wrapped', 'teal')] },
        { key: 'product', name: 'Product', type: 'text' },
        { key: 'pieces', name: 'Pieces promised', type: 'number' },
        { key: 'budget', name: 'Budget', type: 'money' },
        { key: 'rights', name: 'Usage rights', type: 'select', choices: [choice('Organic only', 'gray'), choice('Paid ads 30 days', 'blue'), choice('Paid ads 90 days', 'violet'), choice('Paid ads 1 year', 'amber'), choice('Perpetual', 'rose')] },
        { key: 'start', name: 'Start', type: 'date' },
        { key: 'due', name: 'Due', type: 'date' },
        { key: 'brief', name: 'Brief', type: 'text', long: true },
        { key: 'files', name: 'Brand assets', type: 'files' },
        { key: 'lead', name: 'Lead', type: 'person' },
      ], views: [{ name: 'Board', kind: 'board', groupBy: 'status' }, { name: 'Timeline', kind: 'timeline', start: 'start', end: 'due' }] },
      { key: 'payouts', name: 'Payouts', singular: 'Payout', icon: '💸', primary: 'name', fields: [
        { key: 'name', name: 'Payout', type: 'text' },
        { key: 'creator', name: 'Creator', type: 'link', target: 'creators' },
        { key: 'piece', name: 'Piece', type: 'link', target: 'content' },
        { key: 'amount', name: 'Amount', type: 'money' },
        { key: 'status', name: 'Status', type: 'select', choices: [choice('Owed', 'amber'), choice('Paid', 'green'), choice('On hold', 'rose')] },
        { key: 'paid_on', name: 'Paid on', type: 'date' },
        { key: 'method', name: 'How', type: 'select', choices: [choice('PayPal', 'blue'), choice('Bank transfer', 'teal'), choice('Venmo', 'violet'), choice('Check', 'gray')] },
      ], views: [{ name: 'By status', kind: 'board', groupBy: 'status' }, { name: 'All payouts', kind: 'table', sortBy: 'paid_on' }] },
    ],
  },
  // Business operations: team projects, the tasks in them, and the processes the team repeats.
  team: {
    name: 'Team projects', icon: '📋', about: 'Projects, tasks and owners, plus the processes your team repeats',
    types: [
      { key: 'projects', name: 'Projects', singular: 'Project', icon: '📋', primary: 'name', fields: [
        { key: 'name', name: 'Project', type: 'text' },
        { key: 'status', name: 'Status', type: 'select', choices: [choice('Planned', 'gray'), choice('In progress', 'blue'), choice('At risk', 'amber'), choice('Done', 'green'), choice('On hold', 'rose')] },
        { key: 'owner', name: 'Owner', type: 'person' },
        { key: 'team', name: 'Team', type: 'select', choices: [choice('Operations', 'blue'), choice('Sales', 'green'), choice('Finance', 'amber'), choice('People', 'violet'), choice('Admin', 'gray')] },
        { key: 'priority', name: 'Priority', type: 'select', choices: [choice('Low', 'gray'), choice('Medium', 'amber'), choice('High', 'rose')] },
        { key: 'start', name: 'Start', type: 'date' },
        { key: 'due', name: 'Due', type: 'date' },
        { key: 'goal', name: 'Goal', type: 'text', long: true },
      ], views: [{ name: 'Board', kind: 'board', groupBy: 'status' }, { name: 'Timeline', kind: 'timeline', start: 'start', end: 'due' }, { name: 'All projects', kind: 'table', sortBy: 'due' }] },
      { key: 'tasks', name: 'Tasks', singular: 'Task', icon: '✅', primary: 'name', fields: [
        { key: 'name', name: 'Task', type: 'text' },
        { key: 'project', name: 'Project', type: 'link', target: 'projects' },
        { key: 'status', name: 'Status', type: 'select', choices: [choice('To do', 'gray'), choice('Doing', 'blue'), choice('Waiting', 'amber'), choice('Done', 'green')] },
        { key: 'assignee', name: 'Assigned to', type: 'person' },
        { key: 'due', name: 'Due', type: 'date' },
        { key: 'notes', name: 'Notes', type: 'text', long: true },
      ], views: [{ name: 'Board', kind: 'board', groupBy: 'status' }, { name: 'By due date', kind: 'table', sortBy: 'due' }] },
      { key: 'processes', name: 'Processes', singular: 'Process', icon: '🔁', primary: 'name', fields: [
        { key: 'name', name: 'Process', type: 'text' },
        { key: 'owner', name: 'Owner', type: 'person' },
        { key: 'frequency', name: 'How often', type: 'select', choices: [choice('Daily', 'blue'), choice('Weekly', 'violet'), choice('Monthly', 'amber'), choice('Quarterly', 'teal'), choice('As needed', 'gray')] },
        { key: 'steps', name: 'Steps', type: 'checklist', list: [] },
        { key: 'last_done', name: 'Last done', type: 'date' },
        { key: 'notes', name: 'Notes', type: 'text', long: true },
      ], views: [{ name: 'All processes', kind: 'table' }] },
    ],
  },
  // Gear that moves between sites: camera towers, generators, trailers, tools, laptops. Each item has a label (a QR
  // code) that opens it in Kloomie to move it, assign it to a job or report a problem.
  assets: {
    name: 'Equipment & assets', icon: '📦', about: 'Gear that moves between sites: where each item is, the job it’s at, who has it, its lock combo, and a label to scan',
    types: [
      { key: 'assets', name: 'Equipment', singular: 'Item', icon: '📦', primary: 'name', scan: true, fields: [
        { key: 'name', name: 'Item', type: 'text' },
        { key: 'number', name: 'Number', type: 'autonumber', prefix: 'A-', start: 101 },
        { key: 'status', name: 'Status', type: 'select', choices: [choice('At the yard', 'gray'), choice('Deployed', 'blue'), choice('In repair', 'amber'), choice('Lost', 'rose'), choice('Retired', 'violet')] },
        { key: 'kind', name: 'Kind', type: 'select', choices: [choice('Camera tower', 'blue'), choice('Generator', 'amber'), choice('Trailer', 'teal'), choice('Tool', 'gray'), choice('Other', 'violet')] },
        { key: 'location', name: 'Where it is', type: 'location' },
        { key: 'job', name: 'Job it’s at', type: 'job' },
        { key: 'holder', name: 'Who has it', type: 'person' },
        { key: 'serial', name: 'Serial / ID', type: 'text' },
        { key: 'combo', name: 'Lock combo', type: 'secret', reveal: 'team', hint: 'Only shown when someone taps Show, and every look is on the timeline' },
        { key: 'photos', name: 'Photos', type: 'files' },
        { key: 'details', name: 'Details', type: 'text', long: true },
      ], views: [{ name: 'Board', kind: 'board', groupBy: 'status' }, { name: 'All equipment', kind: 'table', sortBy: 'number' }] },
    ],
  },
  // A board to start from: jobs in columns, each with its customer (from Contacts, or new); columns and details are
  // changed where they are (2026-11-19).
  board: {
    name: 'Board', icon: '🗂️', about: 'Jobs in columns, each with its customer; rename, add or move any column',
    types: [{ key: 'jobs', name: 'Jobs', singular: 'Job', icon: '🧰', primary: 'name', fields: [
      { key: 'name', name: 'Job', type: 'text' },
      { key: 'customer', name: 'Customer', type: 'contact' },
      { key: 'stage', name: 'Stage', type: 'select', choices: [choice('New', 'gray'), choice('Scheduled', 'blue'), choice('In progress', 'amber'), choice('Done', 'green')] },
    ], views: [{ name: 'Board', kind: 'board', groupBy: 'stage' }, { name: 'All jobs', kind: 'table' }] }],
  },
  // A task board (2026-11-29): the team's own to-dos in columns.
  tasks: {
    name: 'Tasks', icon: '✅', about: 'To-dos in columns: To do, Doing, Done, with who and when',
    types: [{ key: 'tasks', name: 'Tasks', singular: 'Task', icon: '✅', primary: 'name', fields: [
      { key: 'name', name: 'Task', type: 'text' },
      { key: 'status', name: 'Status', type: 'select', choices: [choice('To do', 'gray'), choice('Doing', 'blue'), choice('Done', 'green')] },
      { key: 'who', name: 'Who', type: 'person' },
      { key: 'due', name: 'Due', type: 'date' },
    ], views: [{ name: 'Board', kind: 'board', groupBy: 'status' }, { name: 'All tasks', kind: 'table' }] }],
  },
  blank: {
    name: 'Blank', icon: '📁', about: 'One list to shape as you like',
    types: [{ key: 'items', name: 'Items', singular: 'Item', icon: '📄', primary: 'name', fields: [{ key: 'name', name: 'Name', type: 'text' }, { key: 'status', name: 'Status', type: 'select', choices: [choice('To do', 'gray'), choice('Doing', 'blue'), choice('Done', 'green')] }], views: [{ name: 'All', kind: 'table' }, { name: 'Board', kind: 'board', groupBy: 'status' }] }],
  },
};

// A job's issues not yet dispo'd (the owner, 2026-12-02): while any is, the flow's Work step isn't met (jobflows.js).
export const openIssues = (rec) => (rec?.issues || []).filter((x) => x.stage !== 'dispod');
// Job Flows' own steps, reachable from here without an import cycle (jobflows.js sets requote: a change order's new quote).
export const jobHooks = {};
// Why items[i] of a job's checklist can't be ticked, or null: one rule on every path (the tick, a whole-list save, the
// API, agents, a step's task; tests/job_issues.mjs, tests/step_tools.mjs). First a hard stop (an earlier unticked,
// needed step with the 'stop' tool), then a stop-work issue not yet dispo'd: it locks from the earliest of its steps
// still on the list; with none of them left (or none named) it locks every step.
export function stepLocked(rec, items, i) {
  const stop = items.slice(0, i).find((y) => !y.done && !y.skip && y.tools?.includes('stop'));
  if (stop) return `Finish “${stop.text}” first: it’s a hard stop.`;
  for (const x of openIssues(rec)) {
    if (!x.stop) continue;
    const at = (x.steps || []).map((id) => items.findIndex((y) => y.id === id)).filter((n) => n >= 0);
    if (!at.length) return `Issue #${x.n} is stopping work on this job. It opens again once it’s dispo’d.`;
    const from = Math.min(...at);
    if (i >= from) return `Issue #${x.n} is stopping work from “${items[from].text}”. It opens again once it’s dispo’d.`;
  }
  return null;
}

export function projectsModule({ onTrades = () => {}, jobService = null, quoteSheet = null, quotePdf = null, quoteFile = null, depositMake = null, depositOf = null, trashRecord = null, mayDo = () => false, onTouch = () => {}, jobCurrentWho = () => null, jobQuote = () => null, seesLinked = () => true, proofUrl = () => null, onEvent = null, onPrice = () => {}, canSeeItem = () => true, seal = (x) => x, unseal = (x) => x, db, save, broadcast, rid, hold = null, cleanText, isDay, readJson, send, badRequest, isOwnerId, escHtml, brandOf, logoUrl, teamDay, offline, makeTask, onRecords, onRecordGone, onRecordNews, onMade = () => {}, onStageRenamed = () => {}, stageGate = null, allowLocalHooks = false, qrSvg = null, publicUrl = '', docsOf = null, bizHtml = () => '', inkedPng = () => null }) {
  const bad = (msg) => badRequest(msg);
  db.projects ||= {};
  db.records ||= {};
  db.apiKeys ||= {};
  db.webhooks ||= {};
  db.projectTemplates ||= {};

  // ---------- seeing a project ----------
  // A private project is seen by whoever made it and its members; the rest by the whole team.
  const sees = (p, memberId) => !!p && (!p.private || p.memberId === memberId || (p.memberIds || []).includes(memberId));
  const canManage = (p, auth) => p.memberId === auth.memberId || ['owner', 'admin'].includes(auth.role);
  // ---------- members see only their own jobs (docs/jobflows/PHASE5.md §5) ----------
  // In a team set to "members see only theirs", a member sees a record in a job list only when it's theirs: they
  // made it, a person field is them, they're on one of its visits, or its run's CURRENT step names them or a role
  // they have. Owners and admins see every job; other lists, and teams set to "all", are unchanged.
  const isJobT = (t) => !!t && (t.key === 'jobs' || String(t.key || '').startsWith('trade_'));
  // Who's on each job's visits, built once per turn of the event loop (visits change in many places; a turn is short).
  let visitors = null;
  const visitorsOf = (recordId) => {
    if (!visitors) {
      visitors = new Map();
      for (const e of Object.values(db.entries || {})) if (e.visitId && e.recordId && e.memberId) (visitors.get(e.recordId) || visitors.set(e.recordId, new Set()).get(e.recordId)).add(e.memberId);
      setImmediate(() => { visitors = null; });
    }
    return visitors.get(recordId);
  };
  const dropVisitors = () => { visitors = null; };
  const memberOf = (wsId, memberId) => db.workspaces[wsId]?.members.find((m) => m.id === memberId);
  // `p` and `t` are filled in from the record when a caller leaves them out; in an "own" team a record whose project or
  // list can't be found, or whose project is another team's, is shown only to owners and admins (fail-closed).
  function seesJob(rec, memberId, p = db.projects[rec?.projectId], t = p && typeOf(p, rec.typeId)) {
    if (!rec) return false;
    const ws = db.workspaces[rec.wsId];
    if ((ws?.settings?.visibility || 'all') !== 'own') return true;
    if (!p || !t || p.wsId !== rec.wsId) return ['owner', 'admin'].includes(memberOf(rec.wsId, memberId)?.role);
    if (!isJobT(t)) return true;
    const me = memberOf(rec.wsId, memberId);
    if (!me) return false;
    if (['owner', 'admin'].includes(me.role) || mayDo(rec.wsId, memberId, 'allJobs')) return true;
    if (rec.memberId === memberId) return true;
    if (t.fields.some((f) => f.type === 'person' && rec.values[f.id] === memberId)) return true;
    if (visitorsOf(rec.id)?.has(memberId)) return true;
    const who = jobCurrentWho(rec);
    return !!who && ((who.type === 'member' && who.id === memberId) || (who.type === 'role' && (me.roleIds || []).includes(who.id)));
  }
  // Who changes or deletes a job (column-fe's crew test, 2026-11-28: an apprentice deleted a $7,400 job): owners and
  // admins, whoever made it, and whoever its person fields name (Assigned to, Crew lead). Everyone else who sees it
  // works it (notes, its chat, their Job Flow step). Lists that aren't jobs are unchanged. `auth` is a person or a key
  // acting as its member: the role is read from the team, not from the caller.
  const JOB_LOCKED = 'Only whoever the job is assigned to, whoever made it, and team admins change or delete it.';
  function mayEditJob(rec, auth, p = db.projects[rec?.projectId], t = p && typeOf(p, rec.typeId)) {
    if (!rec || !isJobT(t)) return true;
    const me = memberOf(rec.wsId, auth?.memberId);
    if (!me) return false;
    if (['owner', 'admin'].includes(me.role) || rec.memberId === me.id) return true;
    if (mayDo(rec.wsId, me.id, 'allJobs')) return true; // a role that gives every job (the team audit, step 2)
    return t.fields.some((f) => f.type === 'person' && rec.values[f.id] === me.id);
  }
  // Who sees a job now (members only; owners and admins always do), and the change since last time: a member who lost
  // it gets record:gone, one who gained it gets the record (as new). Called after anything that can change it.
  const jobSeers = new Map(); // recordId → Set of member ids that saw it when last worked out
  const seersNow = (rec) => {
    const ws = db.workspaces[rec.wsId];
    const p = db.projects[rec.projectId];
    return new Set((ws?.members || []).filter((m) => !['owner', 'admin'].includes(m.role) && sees(p, m.id) && seesJob(rec, m.id, p)).map((m) => m.id));
  };
  function reseeJob(rec) {
    if (!rec || !db.records[rec.id]) return;
    const p = db.projects[rec.projectId];
    if (!isJobT(p && typeOf(p, rec.typeId))) return;
    dropVisitors();
    const was = jobSeers.get(rec.id) || new Set();
    const now = seersNow(rec);
    jobSeers.set(rec.id, now);
    for (const id of was) if (!now.has(id)) broadcast(rec.wsId, { type: 'record:gone', id: rec.id, projectId: rec.projectId, forMember: id });
    for (const id of now) if (!was.has(id)) broadcast(rec.wsId, { type: 'record', record: publicRecord(rec, viewOf(rec.wsId, id)), forMember: id, gained: true });
    // The job's files stack is in the app's state: whoever gained or lost the job loads again, so it comes or goes too.
    if (rec.stackId || rec.chatId) for (const id of new Set([...was, ...now])) if (was.has(id) !== now.has(id)) broadcast(rec.wsId, { type: 'resync', forMember: id });
  }
  // A new job's seers, noted without telling anyone (the record's own broadcast already reached them).
  const noteSeers = (rec) => { const p = db.projects[rec.projectId]; if (isJobT(p && typeOf(p, rec.typeId))) jobSeers.set(rec.id, seersNow(rec)); };
  // Every job's seers: as the server starts, and after a team-wide change (which resyncs everyone anyway).
  const reseeAll = (wsId) => {
    dropVisitors();
    for (const rec of Object.values(db.records)) {
      if (wsId && rec.wsId !== wsId) continue;
      const p = db.projects[rec.projectId];
      if (isJobT(p && typeOf(p, rec.typeId))) jobSeers.set(rec.id, seersNow(rec));
    }
  };
  // A record someone may see: its project, and (a job) the job.
  const seesRec = (rec, memberId) => !!rec && sees(db.projects[rec.projectId], memberId) && seesJob(rec, memberId);
  const reseeWs = (wsId) => { dropVisitors(); for (const rec of Object.values(db.records)) if (rec.wsId === wsId) reseeJob(rec); };
  // For broadcast: a message about a project or its records reaches only those who see the project, and a job's
  // record only those who see the job (§5).
  const seesMsg = (msg, memberId) => {
    const id = msg.projectId || msg.project?.id || msg.record?.projectId;
    if (id && !sees(db.projects[id], memberId)) return false;
    if (msg.type === 'record:gone') return true;
    const recId = msg.record?.id || msg.recordId; // a record, its timeline, its visits, its run
    const rec = recId && db.records[recId];
    return !rec || seesJob(rec, memberId);
  };

  // The GitHub hook's address and secret stay on the server; the app only hears whether it's connected, and to what.
  // Three kinds of board (2026-11-29): job, task, project. A board from before is a job board when it holds a job list.
  const BOARD_KINDS = ['job', 'task', 'project'];
  const kindOf = (p) => (BOARD_KINDS.includes(p.kind) ? p.kind : p.types?.some((t) => t.key === 'jobs' || String(t.key || '').startsWith('trade_')) ? 'job' : p.types?.some((t) => t.key === 'tasks') ? 'task' : 'project');
  // A job board's flow goes out with its name and icon, so members (who may not see the flow) see which one it is.
  const flowBrief = (id) => { const f = id && db.jobFlows?.[id]; return f && !f.archived && f.activeVersionId ? { id: f.id, name: f.name, icon: f.icon || null } : null; };
  const publicProject = ({ wsId, github, ...p }) => ({ ...p, kind: kindOf(p), flow: flowBrief(p.flowId), ...(github ? { github: { connected: true, repo: github.repo || null } } : {}) });
  // A record goes out with the contacts it points at (name and how to reach them), so whoever does the job can
  // call the customer and find the place, even if they can't open Contacts.
  // What's in a locked field (rec.secrets) never goes out with a record: only that one is set ({ set, at } in values).
  // The job an item is at goes out with its name and project, when that project isn't private.
  // Prices (docs/jobflows/PRICES.md): owners and admins see them, by their role now; members never do, on any path.
  // A price is a price line (items), a Price list's money, or a formula or rollup that reads one (past calc's 8
  // levels it counts as one too). Redaction happens only on what goes out: stored values and calc are untouched.
  // Quotes and Invoices need the prices they're made of (a role giving them gives these too).
  const seesPrices = (wsId, memberId) => ['owner', 'admin'].includes(db.workspaces[wsId]?.members.find((m) => m.id === memberId)?.role) || ['prices', 'quotes', 'invoices'].some((k) => mayDo(wsId, memberId, k));
  const FULL = { prices: true };
  // What a reader may see: prices (owners and admins), and who they are, so linked jobs they can't see stay unnamed.
  const viewOf = (wsId, memberId) => ({ prices: seesPrices(wsId, memberId), memberId });
  function isPriced(p, t, f, depth = 0) {
    if (!f || !t) return false;
    if (depth > 8) return true;
    if (f.type === 'items') return true;
    // A job's money (its Value) is a price too (the team audit, step 6: an apprentice saw an $18,400 roof job's Value).
    if (f.type === 'money') return t.key === 'price_list' || isJobT(t);
    if (f.type === 'formula') {
      let ids;
      try { ids = FX.refs(treeOf(f)); } catch { return true; }
      for (const id of ids) if (isPriced(p, t, fieldOf(t, id), depth + 1)) return true;
      return false;
    }
    if (f.type === 'rollup') {
      if (f.fn === 'count' || f.fn === 'checked') return false;
      const lf = fieldOf(t, f.via);
      const to = lf?.type === 'link' && typeOf(p, lf.target);
      return !!to && isPriced(p, to, fieldOf(to, f.of), depth + 1);
    }
    return false;
  }
  const pricedIds = (p, t) => (p && t ? t.fields.filter((f) => isPriced(p, t, f)).map((f) => f.id) : []);
  // A copy of the values without prices: price lines keep what and how many; anything else priced is null and named
  // in hidden. With view.prices, the values as they are.
  // Parts used on a job: what and how many are for everyone (the crew records them), what each cost isn't (step 6).
  const costFields = (t) => (isJobT(t) ? t.fields.filter((f) => f.type === 'materials') : []);
  function redactValues(p, t, values, view) {
    if (view?.prices) return { values, hidden: [] };
    const ids = pricedIds(p, t);
    if (!ids.length && !costFields(t).length) return { values, hidden: [] };
    const out = { ...values }, hidden = [];
    for (const id of ids) {
      const f = fieldOf(t, id);
      if (f.type === 'items') { const x = values[id]; if (x != null) out[id] = { rows: (Array.isArray(x.rows) ? x.rows : []).map((r) => ({ id: r.id, desc: r.desc ?? '', qty: r.qty, unit: r.unit ?? '' })), hidden: true }; }
      else { out[id] = null; hidden.push(id); }
    }
    for (const f of costFields(t)) { const x = values[f.id]; if (x != null) out[f.id] = { rows: (Array.isArray(x.rows) ? x.rows : []).map(({ cost, ...r }) => r), hidden: true }; }
    return { values: out, hidden };
  }
  // A timeline entry as this reader may see it: a change to a price reads "changed". An entry is shown in full only
  // when it's positively not a price: its fieldId is a field that isn't priced, or (older entries, no fieldId) its
  // field name matches exactly one field of the list and that one isn't priced.
  function redactEntry(p, t, e) {
    if (e.kind !== 'change' && e.kind !== 'move') return e;
    let f = null;
    if (e.fieldId) f = t && fieldOf(t, e.fieldId);
    else if (t && e.field) { const m = t.fields.filter((x) => x.name === e.field); f = m.length === 1 ? m[0] : null; }
    if (f && !isPriced(p, t, f) && !costFields(t).includes(f)) return e;
    return { ...e, from: '', to: 'changed' };
  }
  // A write that sets or changes a price, by someone who doesn't see prices: the field's name (the write is refused
  // whole), else null. Sending a price field empty when it's empty is not a change.
  const blank = (v) => v == null || v === '' || (typeof v === 'object' && Array.isArray(v.rows) && !v.rows.length);
  function pricedWrite(wsId, memberId, p, t, values, rec = null) {
    if (!values || typeof values !== 'object' || seesPrices(wsId, memberId)) return null;
    for (const [k, v] of Object.entries(values)) {
      const f = fieldOf(t, k);
      if (f && isPriced(p, t, f) && !(blank(v) && blank(rec?.values[f.id]))) return f.name;
      // Parts used: the crew writes what and how many; each line keeps the cost it had (a new line has none). They
      // never see costs, so what they send is never taken as one.
      if (f && costFields(t).includes(f) && v && typeof v === 'object' && Array.isArray(v.rows)) {
        const had = new Map((rec?.values[f.id]?.rows || []).map((x) => [x.id, x.cost]));
        values[k] = { ...v, rows: v.rows.map((x) => { const { cost, cost_cents, ...rest } = x || {}; const c = had.get(x?.id); return c != null ? { ...rest, cost_cents: c } : rest; }) };
      }
    }
    return null;
  }
  const PRICES_403 = { error: 'Prices are for owners and admins.' };
  // A stored record as a member's export holds it: the same redaction as publicRecord, the timeline included.
  function rawFor(rec, view) {
    if (view?.prices) return rec;
    const p = db.projects[rec.projectId], t = p && typeOf(p, rec.typeId);
    const { share, answer, ...rest } = rec;
    return { ...rest, values: redactValues(p, t, rec.values || {}, view).values, log: (rec.log || []).map((e) => redactEntry(p, t, e)), ...(answer ? { answer: { act: answer.act, name: answer.name, reason: answer.reason, at: answer.at, method: answer.method } } : {}) };
  }
  const publicRecord = ({ wsId, log, secrets, flowStage, stages, chatBroken, ...r }, view = null) => {
    const p = db.projects[r.projectId];
    const t = p?.types.find((x) => x.id === r.typeId);
    if (p && t && t.fields.some((f) => CALC.has(f.type))) r = { ...r, values: { ...r.values, ...calcValues(p, t, { ...r, wsId }) } };
    if (!view?.prices) {
      const { values, hidden } = redactValues(p, t, r.values, view);
      const { share, answer, ...rest } = r;
      r = { ...rest, values, ...(hidden.length ? { hiddenFields: hidden } : {}), ...(answer ? { answer: { act: answer.act, name: answer.name, reason: answer.reason, at: answer.at, method: answer.method } } : {}) };
    }
    const jobIds = (t?.fields || []).filter((f) => f.type === 'job' && r.values[f.id]).map((f) => r.values[f.id]);
    if (jobIds.length) {
      const jobs = {};
      for (const id of jobIds) { const j = jobOk(wsId, p, id); if (j && jobShown(id, view)) jobs[id] = j; }
      r = { ...r, jobs };
    }
    const ids = (t?.fields || []).filter((f) => f.type === 'contact' && r.values[f.id]).map((f) => r.values[f.id]);
    if (!ids.length) return r;
    const people = {};
    for (const id of ids) { const c = db.contacts[id]; if (c) people[id] = { name: c.name || '', company: c.company || '', phone: c.phone || '', email: c.email || '', address: c.address || '', city: c.city || '' }; }
    return { ...r, people };
  };
  // A job an item can be at: a record of the same team, in this project or one that isn't private (everyone who sees
  // the item sees the job's name). Its name, project and list, or null.
  function jobOk(wsId, p, id) {
    const j = db.records[id];
    const jp = j && db.projects[j.projectId];
    if (!jp || j.wsId !== wsId || (jp.private && jp.id !== p?.id)) return null;
    const jt = jp.types.find((x) => x.id === j.typeId);
    return { name: String(j.values[jt?.primary] ?? '').trim() || jt?.singular || 'Job', project: jp.name, projectId: jp.id, typeId: j.typeId };
  }
  // Whether a reader may see the name of the job a record points at (PHASE5.md §5): the reader's own sight (a view
  // with who's reading), everyone's for a full view (owners' and admins' copies, webhooks), and with no view only in a
  // team not set to "members see only theirs" (fail-closed: an unknown reader in an "own" team gets no name).
  function jobShown(id, view) {
    const j = db.records[id];
    if (!j) return false;
    if (view?.memberId) return seesJob(j, view.memberId);
    if (view?.prices) return true;
    return (db.workspaces[j.wsId]?.settings?.visibility || 'all') !== 'own' || !isJobT(db.projects[j.projectId] && typeOf(db.projects[j.projectId], j.typeId));
  }
  // A label's tag: random, unique, and new whenever a label is remade (the old one stops working).
  const TAG_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  function newTag() {
    for (;;) {
      const tag = Array.from(crypto.randomBytes(10), (b) => TAG_CHARS[b % TAG_CHARS.length]).join('');
      if (!Object.values(db.records).some((r) => r.tag === tag)) return tag;
    }
  }
  const labelUrl = (tag) => `${publicUrl}/a/${tag}`;
  const labelQr = (tag) => (qrSvg ? 'data:image/svg+xml;base64,' + Buffer.from(qrSvg(labelUrl(tag), { scale: 8 })).toString('base64') : null);
  // Looks at locked fields, per person, in the last hour.
  const looks = new Map();
  const typeOf = (p, typeId) => p.types.find((t) => t.id === typeId || t.key === typeId);
  const fieldOf = (t, id) => t.fields.find((f) => f.id === id || f.key === id);

  // ---------- formulas and rollups: worked out when a record goes out, never kept ----------
  const trees = new Map();
  const treeOf = (f) => {
    if (!trees.has(f.expr)) { if (trees.size > 5000) trees.clear(); trees.set(f.expr, FX.parse(f.expr, () => true)); }
    return trees.get(f.expr);
  };
  // A list's fields by name (any case) or key, for writing a formula; byId: is this a field of the list?
  const resolver = (t) => (x, byId) => (byId ? t.fields.some((f) => f.id === x) : (t.fields.find((f) => f.name.toLowerCase() === x.toLowerCase()) || t.fields.find((f) => f.key === x))?.id || null);
  // What a rollup comes out as: money if it adds up money, a date for the earliest or latest date, else a number.
  function rollupFormat(p, t, f, depth = 0) {
    if (f.fn === 'count' || f.fn === 'checked' || depth > 8) return 'number';
    const lf = fieldOf(t, f.via);
    const to = lf?.type === 'link' && typeOf(p, lf.target);
    const of = to && fieldOf(to, f.of);
    const k = !of ? 'number' : of.type === 'formula' ? of.format : of.type === 'rollup' ? rollupFormat(p, to, of, depth + 1) : of.type;
    return k === 'money' || k === 'items' ? 'money' : k === 'date' ? 'date' : 'number';
  }
  const calcFormat = (p, t, f) => (f.type === 'formula' ? f.format || 'number' : rollupFormat(p, t, f));
  // A field's value as a formula reads it: money and quote lines in dollars, a date in days, a tick as 1. An empty
  // number or amount is 0; an empty date is nothing (so the formula comes out empty, not as a date in 1970).
  function numOf(p, t, rec, f, depth) {
    if (!f) return null;
    if (CALC.has(f.type)) {
      const v = calcOne(p, t, rec, f, depth + 1);
      if (v == null) return null;
      const k = calcFormat(p, t, f);
      return k === 'money' ? v / 100 : k === 'date' ? FX.dayNum(v) : v;
    }
    const v = rec.values[f.id];
    if (f.type === 'number') return v ?? 0;
    if (f.type === 'money') return v == null ? 0 : v / 100;
    if (f.type === 'date') return v ? FX.dayNum(v) : null;
    if (f.type === 'checkbox') return v ? 1 : 0;
    if (f.type === 'items') return v ? itemsTotals(v).total / 100 : 0;
    return null;
  }
  const asFormat = (k, v) => (v == null || !Number.isFinite(v) ? null : k === 'money' ? Math.round(v * 100) : k === 'date' ? FX.numDay(v) : k === 'days' ? Math.round(v) : Math.round(v * 1e6) / 1e6);
  function calcOne(p, t, rec, f, depth = 0) {
    if (depth > 8) return null; // a chain this long is a loop that got past the check
    if (f.type === 'formula') {
      let tree;
      try { tree = treeOf(f); } catch { return null; }
      return asFormat(f.format || 'number', FX.evaluate(tree, (id) => numOf(p, t, rec, fieldOf(t, id), depth), FX.dayNum(teamDay(rec.wsId))));
    }
    const lf = fieldOf(t, f.via);
    const to = lf?.type === 'link' && typeOf(p, lf.target);
    if (!to) return null;
    // Only records of this project: whoever sees the record sees what it adds up.
    const list = (Array.isArray(rec.values[lf.id]) ? rec.values[lf.id] : []).map((id) => db.records[id]).filter((r) => r && r.projectId === p.id && r.typeId === to.id);
    if (f.fn === 'count') return list.length;
    const of = fieldOf(to, f.of);
    if (!of) return null;
    const nums = list.map((r) => numOf(p, to, r, of, depth)).filter((x) => x != null);
    if (f.fn === 'checked') return nums.filter(Boolean).length;
    const k = rollupFormat(p, t, f);
    if (f.fn === 'sum') return asFormat(k, nums.reduce((a, b) => a + b, 0));
    if (!nums.length) return null;
    const v = f.fn === 'avg' ? nums.reduce((a, b) => a + b, 0) / nums.length : f.fn === 'min' ? Math.min(...nums) : Math.max(...nums);
    return asFormat(k, v);
  }
  function calcValues(p, t, rec) {
    const out = {};
    for (const f of t.fields) if (CALC.has(f.type)) { const v = calcOne(p, t, rec, f); if (v != null) out[f.id] = v; }
    return out;
  }
  // A formula that would read itself, however far round.
  function loops(t, start) {
    const seen = new Set();
    const walk = (f) => {
      if (!f || f.type !== 'formula' || seen.has(f.id)) return false;
      seen.add(f.id);
      let r;
      try { r = FX.refs(treeOf(f)); } catch { return false; }
      return [...r].some((id) => id === start.id || walk(fieldOf(t, id)));
    };
    return walk(start);
  }
  // A formula written by someone: kept with its fields by id, reading only what it can, never itself.
  function setFormula(t, f, text, format) {
    let expr;
    try { expr = FX.store(text, resolver(t)); } catch (e) { throw bad(`${f.name}: ${e.message}`); }
    for (const id of FX.refs(FX.parse(expr, () => true))) {
      const g = fieldOf(t, id);
      if (!g) throw bad(`${f.name}: one of its fields is gone.`);
      if (!NUMERIC.includes(g.type)) throw bad(`${f.name}: ${g.name} isn’t a number, amount, date, tick, total or another formula, so a formula can’t use it.`);
    }
    const was = { expr: f.expr, format: f.format };
    f.expr = expr;
    if (format !== undefined || !f.format) f.format = FX.FORMATS.includes(format) ? format : f.format || 'number';
    if (loops(t, f)) { Object.assign(f, was); if (!was.expr) delete f.expr; throw bad(`${f.name}: that would use itself.`); }
  }
  function setRollup(p, t, f, body) {
    const lf = fieldOf(t, body.via ?? f.via);
    if (lf?.type !== 'link') throw bad('A rollup goes through a link to another list. Add a link field first.');
    const to = typeOf(p, lf.target);
    const fn = FX.ROLLUP_FNS.includes(body.fn ?? f.fn) ? body.fn ?? f.fn : 'count';
    const of = fn === 'count' ? null : to && fieldOf(to, body.of ?? f.of);
    if (fn !== 'count' && !of) throw bad(`Pick which field of ${to?.name || 'the linked list'} to add up.`);
    if (of && fn === 'checked' && of.type !== 'checkbox') throw bad('“How many are ticked” needs a tick box field.');
    if (of && !NUMERIC.includes(of.type)) throw bad(`${of.name} isn’t a number, amount, date or tick, so it can’t be added up.`);
    Object.assign(f, { via: lf.id, fn, of: of ? of.id : null });
  }
  // A linked record changed: the records adding it up go out again with their new totals.
  function rollupsFollow(rec) {
    const p = db.projects[rec.projectId];
    if (!p) return;
    const via = p.types.flatMap((o) => o.fields.filter((f) => f.type === 'rollup').map((f) => ({ o, lf: fieldOf(o, f.via) }))).filter((x) => x.lf?.type === 'link' && x.lf.target === rec.typeId);
    if (!via.length) return;
    for (const r of Object.values(db.records)) {
      if (r.projectId !== p.id || r.id === rec.id) continue;
      if (via.some(({ o, lf }) => r.typeId === o.id && Array.isArray(r.values[lf.id]) && r.values[lf.id].includes(rec.id))) broadcast(r.wsId, { type: 'record', record: publicRecord(r), projectId: r.projectId });
    }
  }
  // A record's date field (or a formula that comes out as a date), as a day: what a date trigger watches.
  function dateOf(p, t, rec, fieldId) {
    const f = fieldOf(t, fieldId);
    if (!f) return null;
    if (f.type === 'date') return rec.values[f.id] || null;
    if (f.type === 'formula' && f.format === 'date') return calcOne(p, t, rec, f) || null;
    return null;
  }

  // ---------- issues on a job (the owner, 2026-12-02) ----------
  const ISSUE_KINDS = ['parts', 'extra', 'damage', 'safety', 'customer', 'other'];
  const ISSUE_STAGES = ['open', 'assigned', 'resolved', 'dispod'];
  const ISSUE_DISPOS = ['fixed', 'use_as_is', 'change_order', 'return_visit', 'declined', 'vendor'];
  const newIssueNo =(rec) => Math.max(0, ...(rec.issues || []).map((i) => i.n || 0)) + 1;

  // ---------- a record's timeline ----------
  // What happened to a record, newest first: made, fields changed, quotes sent and answered, calls and emails
  // (logged here or from a campaign's list), tasks, notes. Kept on the record, the newest 300.
  const ACTS = ['call', 'email', 'meeting', 'note'];
  const OUTCOMES = ['No answer', 'Not interested', 'Interested', 'Booked'];
  function logTo(rec, entry) {
    const e = { id: rid(6), at: Date.now(), ...entry };
    // Quick edits to the same field by the same person are one change.
    const last = rec.log?.[0];
    if (e.kind === 'change' && last?.kind === 'change' && last.field === e.field && last.by === e.by && e.at - last.at < 120_000) {
      last.to = e.to;
      last.at = e.at;
      if (last.from === last.to) rec.log.shift();
    } else rec.log = [e, ...(rec.log || [])].slice(0, 300);
    logNews(rec);
    return e;
  }
  // A record's timeline as one person may read it: a line about a task or a logged call they can't see (a private
  // campaign's) is left out, and so is one whose task or call is gone, since whose it was can't be told. On every path:
  // the route, what's sent live, the public API and recordStory.
  const logFor = (rec, memberId) => {
    const out = (rec.log || []).filter((e) => (!e.taskId || (db.tasks[e.taskId] && seesLinked('task', db.tasks[e.taskId], memberId))) && (!e.attemptId || (db.attempts[e.attemptId] && seesLinked('attempt', db.attempts[e.attemptId], memberId))));
    if (seesPrices(rec.wsId, memberId)) return out;
    const p = db.projects[rec.projectId], t = p && typeOf(p, rec.typeId);
    return out.map((e) => redactEntry(p, t, e));
  };
  // Live, each person who sees the project gets their own copy.
  function logNews(rec) {
    const ws = db.workspaces[rec.wsId];
    for (const mb of ws?.members || []) broadcast(rec.wsId, { type: 'record:log', recordId: rec.id, projectId: rec.projectId, log: logFor(rec, mb.id).slice(0, 50), forMember: mb.id });
  }
  // A value as words, for the timeline.
  function words(ws, p, f, v, view = null) {
    if (v == null || v === '') return '';
    if (!view?.prices) { const t = p?.types.find((x) => x.fields.includes(f)); if (t && isPriced(p, t, f)) return f.type === 'items' ? `${v.rows?.length || 0} line${v.rows?.length === 1 ? '' : 's'}` : 'hidden'; }
    if (f.type === 'money') return '$' + (v / 100).toLocaleString('en-US', { minimumFractionDigits: v % 100 ? 2 : 0 });
    if (f.type === 'select') return f.choices.find((c) => c.id === v)?.label || '';
    if (f.type === 'multi') return v.map((id) => f.choices.find((c) => c.id === id)?.label).filter(Boolean).join(', ');
    if (f.type === 'person') return ws.members.find((m) => m.id === v)?.name || '';
    if (f.type === 'checkbox') return v ? 'yes' : '';
    if (f.type === 'link') { const to = p.types.find((t) => t.id === f.target); return v.map((id) => db.records[id] && to && (!view?.memberId || seesJob(db.records[id], view.memberId)) ? String(db.records[id].values[to.primary] ?? '') : '').filter(Boolean).join(', '); }
    if (f.type === 'items') return '$' + (itemsTotals(v).total / 100).toLocaleString('en-US', { minimumFractionDigits: 2 });
    if (f.type === 'files') return `${v.length} file${v.length === 1 ? '' : 's'}`;
    if (f.type === 'contact') return db.contacts[v]?.name || db.contacts[v]?.company || '';
    if (f.type === 'checklist') return `${v.items.filter((x) => x.done).length} of ${v.items.length} done`;
    if (f.type === 'measure') return measureWords(f, v);
    if (f.type === 'equipment') return v.rows.map((r) => [r.kind, r.brand, r.model].filter(Boolean).join(' ') + (r.serial ? ` (serial ${r.serial})` : '')).join('; ');
    if (f.type === 'materials') { const c = v.rows.reduce((n2, r) => n2 + Math.round((r.qty || 0) * (r.cost || 0)), 0); return v.rows.map((r) => `${r.qty} ${r.unit || ''} ${r.item}`.replace(/\s+/g, ' ').trim()).join(', ') + (c ? ` ($${(c / 100).toFixed(2)})` : ''); }
    if (f.type === 'readings') return v.rows.filter((r) => r.value !== '').map((r) => `${r.label} ${r.value}${r.unit ? ' ' + r.unit : ''}`).join(', ');
    if (f.type === 'signature') return `signed by ${v.name}`;
    if (f.type === 'permit') return [v.status, v.number ? '#' + v.number : '', v.inspection ? 'inspection ' + v.inspection : ''].filter(Boolean).join(' · ');
    if (f.type === 'location') return v.address || (Number.isFinite(v.lat) ? `${v.lat.toFixed(5)}, ${v.lng.toFixed(5)}` : '');
    if (f.type === 'job') return jobShown(v, view) ? jobOk(ws.id, p, v)?.name || '' : 'a job';
    if (f.type === 'secret') return v.set ? 'set' : '';
    return String(v).slice(0, 120);
  }
  // Measurements in words: how many and the total area or length.
  function measureWords(f, v) {
    const rows = v.rows || [];
    const count = rows.reduce((n2, r) => n2 + (r.qty || 1), 0);
    if (f.mode === 'length') return `${rows.length} run${rows.length === 1 ? '' : 's'}, ${Math.round(rows.reduce((n2, r) => n2 + (r.w || 0) * (r.qty || 1), 0) * 10) / 10} ${f.unit}`;
    const area = rows.reduce((n2, r) => n2 + (r.w || 0) * (r.h || 0) * (r.qty || 1), 0);
    const sq = f.unit === 'in' ? area / 144 : f.unit === 'cm' ? area / 10000 : area;
    const sqUnit = f.unit === 'in' || f.unit === 'ft' ? 'sq ft' : 'sq m';
    return f.mode === 'area' ? `${rows.length} area${rows.length === 1 ? '' : 's'}, ${Math.round(sq)} ${sqUnit}` : `${count} opening${count === 1 ? '' : 's'}`;
  }
  // Fields that changed between two sets of values, each logged.
  // more: what goes on each line too ({ auto: true }: an automation's).
  function logChanges(ws, p, t, rec, before, by, more = {}) {
    // A price list item's price changed (Finance step 3): automations hear it (price.changed). Every edit comes here.
    if (t.key === 'price_list') {
      const pf = fieldOf(t, 'price');
      if (pf && (before[pf.id] ?? null) !== (rec.values[pf.id] ?? null)) onPrice(ws, { member: by }, { id: rec.id, name: String(rec.values[t.primary] ?? '') || 'An item', was: before[pf.id] ?? null, now: rec.values[pf.id] ?? null });
    }
    for (const f of t.fields) {
      if (f.type === 'autonumber') continue;
      const a = JSON.stringify(before[f.id] ?? null), b = JSON.stringify(rec.values[f.id] ?? null);
      if (a === b) continue;
      // A locked field: only that it changed, never what it was or is.
      if (f.type === 'secret') { logTo(rec, { kind: 'change', field: f.name, fieldId: f.id, from: '', to: rec.values[f.id] ? 'a new one (hidden)' : 'cleared', by, ...more }); continue; }
      const from = words(ws, p, f, before[f.id], FULL), to = words(ws, p, f, rec.values[f.id], FULL);
      // A move: each one kept (not merged with the last), with the spot, for where the item has been.
      const loc = f.type === 'location' && rec.values[f.id];
      if (loc && (from !== to || loc.lat !== before[f.id]?.lat || loc.lng !== before[f.id]?.lng)) logTo(rec, { kind: 'move', field: f.name, fieldId: f.id, from, to, by, ...more, ...(Number.isFinite(loc.lat) ? { lat: loc.lat, lng: loc.lng } : {}) });
      else if (from !== to) logTo(rec, { kind: 'change', field: f.name, fieldId: f.id, from, to, by, ...more });
    }
  }
  // Activity from elsewhere: a call logged from a campaign's list, a task made or done.
  function recordActivity(recordId, entry) {
    const rec = db.records[recordId];
    if (!rec) return null;
    const e = logTo(rec, entry);
    // A call, email or meeting is contact: the record's "Last contacted" day moves up.
    if (['call', 'email', 'meeting', 'text'].includes(entry.kind)) {
      const p = db.projects[rec.projectId];
      const t = p && typeOf(p, rec.typeId);
      const lc = t && fieldOf(t, 'last_contacted');
      if (lc?.type === 'date') {
        rec.values[lc.id] = teamDay(rec.wsId);
        rec.updatedAt = Date.now();
        broadcast(rec.wsId, { type: 'record', record: publicRecord(rec), projectId: rec.projectId });
      }
    }
    save();
    return e;
  }
  const recName = (p, rec) => { const t = typeOf(p, rec.typeId); return String(rec.values[t?.primary] ?? '').trim() || t?.singular || 'Record'; };
  // A campaign's call list made from a project's records: a row each, kept current as records change.
  function fillFromProject(l) {
    const src = l.fromProject;
    const p = db.projects[src?.projectId];
    const t = p && typeOf(p, src.typeId);
    if (!t) return l;
    const shown = [fieldOf(t, t.primary), ...t.fields.filter((f) => f.id !== t.primary && ['phone', 'email', 'text', 'select', 'link'].includes(f.type) && !f.hidden)].slice(0, 7);
    const ws = db.workspaces[l.wsId];
    const was = new Map((l.rows || []).map((r) => [r.id, r]));
    l.columns = shown.map((f) => f.name);
    l.rows = Object.values(db.records).filter((r) => r.projectId === p.id && r.typeId === t.id && (!src.filter?.field || !src.filter.is?.length || src.filter.is.includes(String(r.values[src.filter.field] ?? ''))))
      .sort((a, b) => a.createdAt - b.createdAt).slice(0, 5000).map((r) => {
        const row = { id: r.id, recordId: r.id, cells: shown.map((f) => words(ws, p, f, r.values[f.id])) };
        const old = was.get(row.id);
        for (const k of ['stage', 'note', 'by', 'at']) if (old?.[k] !== undefined) row[k] = old[k];
        return row;
      });
    l.syncedAt = Date.now();
    return l;
  }
  const fromProjectOk = (ws, auth, v) => {
    const p = db.projects[v?.projectId];
    const t = p && p.wsId === ws.id && sees(p, auth.memberId) && typeOf(p, v.typeId);
    if (!t) return null;
    const f = v.filter?.field && fieldOf(t, v.filter.field);
    return { projectId: p.id, typeId: t.id, ...(f ? { filter: { field: f.id, is: (Array.isArray(v.filter.is) ? v.filter.is : []).slice(0, 50).map(String) } } : {}) };
  };
  // Lists made from a project refill a moment after its records change.
  const refill = new Map();
  function recordsChanged(projectId) {
    clearTimeout(refill.get(projectId));
    refill.set(projectId, setTimeout(() => { refill.delete(projectId); onRecords?.(projectId); }, 400));
  }

  // ---------- making projects from templates ----------
  // A list from its definition. Links find their list by key among `others`; one with nowhere to point is left out.
  function typeFrom(src, typeIdOf) {
    const t = { id: rid(8), key: src.key, name: src.name, singular: src.singular, icon: src.icon, ...(src.trade ? { trade: src.trade } : {}), ...(src.scan ? { scan: true } : {}) };
    t.fields = src.fields.filter((f) => f.type !== 'link' || typeIdOf(f.target)).map((f) => ({ id: rid(8), key: f.key, name: f.name, type: f.type, ...(f.choices ? { choices: f.choices.map((c) => ({ id: rid(6), label: c.label, color: c.color })) } : {}), ...(f.type === 'link' ? { target: typeIdOf(f.target), many: !!f.many } : {}), ...(f.type === 'autonumber' ? { prefix: f.prefix || '', next: f.start || 1, start: f.start || 1 } : {}), ...fieldExtras(f) }));
    t.primary = t.fields.find((f) => f.key === src.primary)?.id || t.fields[0].id;
    // Formulas in a definition name their fields; here they're kept by id.
    for (const f of t.fields) if (f.type === 'formula') { const sf = src.fields.find((x) => x.key === f.key); f.expr = FX.store(sf.expr, resolver(t)); f.format = FX.FORMATS.includes(sf.format) ? sf.format : 'number'; }
    // A new record starts at the first stage, so it never sits in "No status".
    for (const f of t.fields) if ((f.key === 'stage' || f.key === 'status' || f.key === 'result') && f.choices?.length) f.default = f.choices[0].id;
    // A field shown only when another is set a certain way (a bug's steps to reproduce), and views narrowed to
    // some records (Bugs): by key and choice label in the definition, by id here.
    const byKey = (k) => t.fields.find((f) => f.key === k);
    const choiceIds = (f, labels) => (labels || []).map((l) => f?.choices?.find((c) => c.label === l)?.id).filter(Boolean);
    // A checklist's steps for each kind of job: by the kind field's key and choice labels there, by id here.
    for (const f of t.fields) {
      const sk = f.type === 'checklist' && src.fields.find((x) => x.key === f.key)?.kinds;
      const kf = sk && byKey(sk.field);
      if (kf) f.kinds = cleanKinds(t, { field: kf.id, lists: Object.fromEntries(Object.entries(sk.lists || {}).map(([label, l]) => [kf.choices?.find((c) => c.label === label)?.id, l])) });
    }
    for (const f of t.fields) {
      const sf = src.fields.find((x) => x.key === f.key);
      const on = sf?.showIf && byKey(sf.showIf.field);
      if (on) f.showIf = { field: on.id, is: choiceIds(on, sf.showIf.is) };
    }
    t.views = src.views.map((v) => {
      const ff = v.filter && byKey(v.filter.field);
      return { id: rid(8), name: v.name, kind: v.kind, ...(v.groupBy ? { groupBy: byKey(v.groupBy)?.id } : {}), ...(v.start ? { start: byKey(v.start)?.id } : {}), ...(v.end ? { end: byKey(v.end)?.id } : {}), ...(v.sprint ? { sprint: byKey(v.sprint)?.id } : {}), sort: v.sortBy ? { field: byKey(v.sortBy)?.id, dir: 'asc' } : null, ...(ff ? { filter: { field: ff.id, is: choiceIds(ff, v.filter.is) } } : {}) };
    });
    return t;
  }
  // A checklist's steps for each kind of job (tests/kind_steps.mjs): { field: a pick-one field of the same list,
  // lists: { choice id: steps } }. Blank steps, empty lists and choices that aren't there are dropped.
  function cleanKinds(t, k) {
    const kf = k && t.fields.find((x) => x.id === k.field);
    if (!kf || kf.type !== 'select') return undefined;
    const lists = {};
    for (const c of kf.choices || []) {
      const l = Array.isArray(k.lists?.[c.id]) ? k.lists[c.id].map((x) => cleanText(x, 120)).filter(Boolean).slice(0, 60) : [];
      if (l.length) lists[c.id] = l;
    }
    return { field: kf.id, lists };
  }
  // A job list's stage field: Status or Stage, else its first pick-one field (the same rule as the server's stageFieldOf).
  const stageField = (t) => t?.fields.find((x) => x.type === 'select' && ['status', 'stage'].includes(x.key)) || t?.fields.find((x) => x.type === 'select') || null;
  // The steps a record starts with: its kind's, else the checklist's own.
  const startSteps = (f, kind) => (f.kinds && kind && f.kinds.lists?.[kind]) || f.list || [];
  // What a job field carries besides its type: a checklist's or readings' starting lines, how a measurement is
  // taken (width × height, length × width, or length) and in what unit, a hint under the name.
  function fieldExtras(f) {
    const out = {};
    if ((f.type === 'checklist' || f.type === 'readings') && Array.isArray(f.list)) out.list = f.list.map((x) => cleanText(x, 120)).filter(Boolean).slice(0, 60);
    if (f.type === 'measure') {
      out.mode = MEASURE_MODES.includes(f.mode) ? f.mode : 'wh';
      out.unit = ['in', 'ft', 'cm', 'm'].includes(f.unit) ? f.unit : out.mode === 'wh' ? 'in' : 'ft';
    }
    if (f.type === 'secret') out.reveal = REVEAL.includes(f.reveal) ? f.reveal : 'team';
    if (f.hint) out.hint = cleanText(f.hint, 120);
    if (f.type === 'text' && f.long) out.long = true;
    return out;
  }
  // A Jobs project from the trades a team does: a list for each.
  function fromTrades(keys, room = MAX_TYPES) {
    const picked = [...new Set((Array.isArray(keys) ? keys : []).map(String))].filter((k) => TRADES[k]).slice(0, room);
    if (!picked.length) throw bad('Pick at least one kind of work.');
    const extra = companionTypes(picked).slice(0, Math.max(0, room - picked.length));
    return [...picked.map((k) => typeFrom(tradeType(k), () => null)), ...extra.map((x) => typeFrom(x, () => null))];
  }
  // The workspace profile (the owner, 2026-11-19): licenses, insurance, bonds and certifications, kept once for the
  // whole business instead of as a tab on every trades board. It is a project of its own (template 'profile') so its
  // records, copies, days left and date automations work as any list's do. It is never private (the whole team proves
  // it), never deleted or archived, and the app doesn't list it with the boards. Made the first time it's asked for.
  const isProfile = (p) => p?.template === 'profile';
  function profileOf(ws) {
    let p = Object.values(db.projects).find((x) => x.wsId === ws.id && isProfile(x));
    if (p) return p;
    const now = Date.now();
    p = { id: rid(), wsId: ws.id, name: 'Workspace profile', icon: '🪪', template: 'profile', types: [typeFrom(COMPANIONS.licenses, () => null)], private: false, memberIds: [], memberId: null, by: 'Kloomie', createdAt: now, updatedAt: now };
    db.projects[p.id] = p;
    return p;
  }
  const profileList = (p) => p.types.find((t) => t.key === 'licenses') || p.types[0];
  // Boards made before the move had a Licenses & insurance list of their own: its records (copies and all) move into
  // the profile, with any fields added to it; automations on it follow; then the list is taken off the board.
  // A private board's list stays where it is (moving it would show the whole team what only some could see), and so
  // does one another list links to. Running it again finds nothing left to move.
  function moveLicensesOut() {
    let moved = 0, changed = false;
    for (const src of Object.values(db.projects)) {
      if (isProfile(src) || src.private) continue;
      const st = src.types.find((t) => t.key === 'licenses' && t.fields.some((f) => f.key === 'expires'));
      if (!st || src.types.length === 1) continue;
      if (src.types.some((t) => t.fields.some((f) => f.type === 'link' && f.target === st.id))) continue;
      const ws = db.workspaces[src.wsId];
      if (!ws) continue;
      const dp = profileOf(ws);
      const dt = profileList(dp);
      // Each of the old list's fields, matched to the profile's by key; one the team added is added there too.
      const fmap = {};
      for (const f of st.fields) {
        let to = dt.fields.find((x) => x.key && x.key === f.key && x.type === f.type);
        if (!to && CALC.has(f.type)) continue; // a formula of their own reads the old list's fields: not carried over
        if (!to) { to = JSON.parse(JSON.stringify(f)); if (dt.fields.some((x) => x.id === to.id)) to.id = rid(8); dt.fields.push(to); }
        fmap[f.id] = to;
      }
      // Options are kept by id, and each copy of a list has its own: matched by label, added when missing.
      const choiceTo = (f, to, id) => {
        const c = f.choices?.find((x) => x.id === id);
        if (!c || !to.choices) return id;
        let d = to.choices.find((x) => x.label === c.label);
        if (!d) { d = { ...c }; if (to.choices.some((x) => x.id === d.id)) d.id = rid(6); to.choices.push(d); }
        return d.id;
      };
      for (const r of Object.values(db.records)) {
        if (r.projectId !== src.id || r.typeId !== st.id) continue;
        const values = {};
        for (const [fid, v] of Object.entries(r.values || {})) {
          const f = st.fields.find((x) => x.id === fid), to = fmap[fid];
          if (!f || !to || CALC.has(to.type)) continue;
          values[to.id] = f.type === 'select' ? choiceTo(f, to, v) : f.type === 'multi' && Array.isArray(v) ? v.map((id) => choiceTo(f, to, id)) : v;
        }
        Object.assign(r, { projectId: dp.id, typeId: dt.id, values });
        moved++;
      }
      // Automations pointed at the old list (the "license expiring" recipe) point at the profile's.
      const repoint = (o) => {
        if (!o || typeof o !== 'object') return;
        if (Array.isArray(o)) return o.forEach(repoint);
        if (o.projectId === src.id && o.typeId === st.id) {
          Object.assign(o, { projectId: dp.id, typeId: dt.id });
          if (o.fieldId && fmap[o.fieldId]) o.fieldId = fmap[o.fieldId].id;
          if (Array.isArray(o.set)) for (const s of o.set) if (s?.fieldId && fmap[s.fieldId]) s.fieldId = fmap[s.fieldId].id;
        }
        for (const v of Object.values(o)) repoint(v);
      };
      for (const x of Object.values(db.automations || {})) if (x.wsId === src.wsId) { repoint(x.trigger); repoint(x.actions); }
      // Runs waiting partway through (a wait step, a retry) keep the list they were about: theirs move too, or they'd
      // lose the record when they resume (column-02, 2026-11-19).
      for (const w of Object.values(db.flowWaits || {})) {
        const ids = w.wsId === src.wsId && w.ctx?.ids;
        if (ids && ids.project === src.id && ids.list === st.id) Object.assign(ids, { project: dp.id, list: dt.id });
      }
      src.types = src.types.filter((t) => t !== st);
      src.updatedAt = dp.updatedAt = Date.now();
      changed = true;
    }
    if (changed) save();
    return moved;
  }
  // Lists from definitions, with fresh ids and links pointing at each other.
  function buildTypes(srcTypes) {
    const ids = Object.fromEntries(srcTypes.map((t) => [t.key, rid(8)]));
    return srcTypes.map((src) => {
      const t = typeFrom(src, (k) => ids[k]);
      t.id = ids[src.key];
      return t;
    });
  }
  // A project described in words and drafted by the AI (or edited by hand before it's made): kept only to what a
  // template can hold. Lists, fields and choices are capped; field types are the safe everyday ones; links point only
  // at lists in the same draft; the stage field is called status so new records start at the first stage; views are
  // made here (a board by stage, a table, a timeline when there are two dates), not taken from the draft.
  const SPEC_TYPES = ['text', 'number', 'money', 'date', 'select', 'multi', 'person', 'email', 'phone', 'url', 'checkbox', 'link', 'files', 'contact', 'checklist', 'signature', 'items'];
  const SPEC_COLORS = ['gray', 'blue', 'violet', 'amber', 'teal', 'rose', 'green'];
  const slug = (x) => String(x || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30);
  const iconOf = (x, d) => { const v = String(x || '').trim(); return v && [...v].length <= 4 && !/[<>&"'\w]/.test(v) ? v : d; };
  function cleanSpec(spec) {
    const raw = Array.isArray(spec?.types) ? spec.types.slice(0, 8) : [];
    const used = new Set();
    const lists = raw.map((t, i) => {
      let key = slug(t?.name) || 'list' + (i + 1);
      while (used.has(key)) key += '_' + (i + 1);
      used.add(key);
      return { t, key };
    }).filter(({ t }) => cleanText(t?.name, 40));
    const keys = new Set(lists.map((x) => x.key));
    const byName = new Map(lists.map(({ t, key }) => [String(t.name).toLowerCase(), key]));
    const types = lists.map(({ t, key }) => {
      const name = cleanText(t.name, 40);
      const fkeys = new Set();
      const fields = [];
      for (const f of (Array.isArray(t.fields) ? t.fields : []).slice(0, 30)) {
        const fname = cleanText(f?.name, 40);
        if (!fname) continue;
        let type = SPEC_TYPES.includes(f?.type) ? f.type : 'text';
        // Keys come from names, never from the draft; the one exception is the stage field, always status.
        let fk = slug(fname) || 'field';
        if (type === 'select' && (f?.stage === true || f?.key === 'status') && !fkeys.has('status')) fk = 'status';
        while (fkeys.has(fk)) fk += '_2';
        const out = { key: fk, name: fname, type };
        if (type === 'select' || type === 'multi') {
          const labels = [...new Set((Array.isArray(f.choices) ? f.choices : []).map((c) => cleanText(typeof c === 'string' ? c : c?.label, 40)).filter(Boolean))].slice(0, 15);
          if (!labels.length) { out.type = 'text'; } else out.choices = labels.map((label, n) => ({ label, color: SPEC_COLORS[n % SPEC_COLORS.length] }));
        }
        if (type === 'link') {
          const to = keys.has(slug(f.target)) ? slug(f.target) : byName.get(String(f.target || '').toLowerCase());
          if (!to || to === key) { out.type = 'text'; } else out.target = to;
        }
        if (type === 'checklist') out.list = (Array.isArray(f.list) ? f.list : []).map((x) => cleanText(x, 120)).filter(Boolean).slice(0, 30);
        if (type === 'text' && f.long) out.long = true;
        fkeys.add(out.key);
        fields.push(out);
      }
      // The name comes first and is plain text.
      let first = fields.findIndex((f) => f.type === 'text');
      if (first < 0) { fields.unshift({ key: fkeys.has('name') ? 'name_1' : 'name', name: cleanText(t.singular, 40) || 'Name', type: 'text' }); first = 0; }
      else if (first > 0) fields.unshift(...fields.splice(first, 1));
      const stage = fields.find((f) => f.key === 'status' && f.type === 'select') || fields.find((f) => f.type === 'select');
      const dates = fields.filter((f) => f.type === 'date');
      const views = [...(stage ? [{ name: 'Board', kind: 'board', groupBy: stage.key }] : []), { name: 'All ' + name.toLowerCase(), kind: 'table' }, ...(dates.length >= 2 ? [{ name: 'Timeline', kind: 'timeline', start: dates[0].key, end: dates[1].key }] : [])];
      return { key, name, singular: cleanText(t.singular, 40) || name.replace(/s$/, ''), icon: iconOf(t.icon, '📄'), primary: fields[0].key, fields, views };
    });
    return { name: cleanText(spec?.name, 80), icon: iconOf(spec?.icon, '✨'), about: cleanText(spec?.about, 200), types };
  }
  // For teams that bid on work: the Bids & Quotes lists (bids, quotes, clients, price list) beside their trade jobs.
  const BID_LISTS = () => buildTypes(TEMPLATES.bids.types.filter((t) => t.key !== 'jobs'));
  function fromTemplate(key, wsId) {
    // A team's own template: its lists, fields and views, with new ids throughout.
    if (String(key).startsWith('custom:')) {
      const own = db.projectTemplates[String(key).slice(7)];
      if (own && own.wsId === wsId) return { types: cloneTypes(own.types), template: 'custom', icon: own.icon };
    }
    const tpl = TEMPLATES[key] || TEMPLATES.blank;
    return { types: buildTypes(tpl.types), template: tpl === TEMPLATES[key] ? key : 'blank' };
  }
  // Lists copied with every id made new, and everything that points at an id following it.
  function cloneTypes(types) {
    const map = new Map();
    const fresh = (old, n = 8) => { if (!map.has(old)) map.set(old, rid(n)); return map.get(old); };
    const out = JSON.parse(JSON.stringify(types));
    for (const t of out) {
      t.id = fresh(t.id);
      for (const f of t.fields) {
        f.id = fresh(f.id);
        if (f.choices) for (const c of f.choices) c.id = fresh(c.id, 6);
        if (f.type === 'autonumber') f.next = f.start || 1;
      }
    }
    for (const t of out) {
      t.primary = map.get(t.primary) || t.fields[0].id;
      for (const f of t.fields) {
        if (f.target) f.target = map.get(f.target);
        if (f.default) f.default = map.get(f.default);
        if (f.onSigned) { f.onSigned = map.get(f.onSigned); if (!f.onSigned) delete f.onSigned; }
      }
      t.fields = t.fields.filter((f) => f.type !== 'link' || f.target);
      for (const v of t.views) {
        v.id = fresh(v.id);
        if (v.groupBy) v.groupBy = map.get(v.groupBy);
        if (v.sort?.field) v.sort.field = map.get(v.sort.field);
        if (v.filter?.field) v.filter = { field: map.get(v.filter.field), is: (v.filter.is || []).map((x) => map.get(x) || x) };
      }
    }
    return out;
  }

  // ---------- values ----------
  // What line items add up to, in cents: subtotal, discount, tax (on taxable lines, after the discount), total,
  // and when costs are given, our cost and the margin.
  // Optional lines count once the customer takes them (on), and are left out until then.
  function itemsTotals(v) {
    const all = v?.rows || [];
    const rows = all.filter((r) => !r.optional || r.on);
    const line = (r) => Math.round((r.qty || 0) * (r.price || 0));
    const subtotal = rows.reduce((n, r) => n + line(r), 0);
    const discount = !v?.discount ? 0 : v.discount.type === 'percent' ? Math.round((subtotal * v.discount.value) / 100) : Math.min(subtotal, v.discount.value);
    const taxable = rows.filter((r) => r.taxable !== false).reduce((n, r) => n + line(r), 0);
    const share = subtotal ? (subtotal - discount) / subtotal : 0;
    const tax = Math.round(taxable * share * ((v?.taxRate || 0) / 100));
    const total = subtotal - discount + tax;
    const costed = rows.some((r) => r.cost != null);
    const cost = rows.reduce((n, r) => n + Math.round((r.qty || 0) * (r.cost || 0)), 0);
    const options = all.filter((r) => r.optional && !r.on).reduce((n, r) => n + Math.round((r.qty || 0) * (r.price || 0)), 0);
    return { subtotal, discount, tax, total, ...(options ? { options } : {}), ...(costed ? { cost, margin: subtotal - discount - cost, marginPct: subtotal - discount ? Math.round(((subtotal - discount - cost) / (subtotal - discount)) * 1000) / 10 : 0 } : {}) };
  }
  // The biggest discount on a record's price lines, as a percent of what they add up to; and the rules check
  // (rules.js) for a change that raises it.
  const discountPct = (t, values) => Math.max(0, ...t.fields.filter((f) => f.type === 'items').map((f) => { const x = itemsTotals(values[f.id]); return x.subtotal > 0 ? (x.discount / x.subtotal) * 100 : 0; }));
  function holdDiscount(ws, auth, p, t, rec, values, req, body) {
    if (!hold || !values) return null;
    const trial = { ...(rec || { id: null }), values: { ...(rec?.values || {}) } };
    try { applyValues(ws, p, t, trial, values, { addChoices: false }); } catch { return null; }
    const now = discountPct(t, trial.values);
    if (now <= discountPct(t, rec?.values || {}) + 0.01) return null;
    return hold(ws, auth, 'discount', { amount: now, summary: `${Math.round(now * 10) / 10}% discount on ${rec ? recName(p, rec) : t.singular || 'a new record'}`, target: { projectId: p.id, recordId: rec?.id || null }, req: req ? { method: req.method, path: req.url, body } : null });
  }
  // A value made to fit its field, or undefined to clear it. Unknown choices are added when allowed (imports
  // and the API), so a sync never fails on a new stage name.
  function cleanValue(ws, p, t, f, v, { addChoices = false, rec = null, by = null } = {}) {
    if (v === null || v === undefined || v === '') return undefined;
    const str = (n) => cleanText(v, n);
    switch (f.type) {
      case 'text': return str(f.long ? 8000 : 2000) || undefined;
      case 'email': {
        const e = str(200).toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw bad(`${f.name}: “${str(60)}” isn’t an email address.`);
        return e;
      }
      case 'phone': return str(40) || undefined;
      case 'url': {
        let u = str(2000);
        if (u && !/^https?:\/\//i.test(u)) u = 'https://' + u;
        try {
          return new URL(u).protocol.startsWith('http') ? u : undefined;
        } catch {
          throw bad(`${f.name}: “${str(60)}” isn’t a web address.`);
        }
      }
      case 'number': {
        const n = Number(String(v).replace(/[,\s]/g, ''));
        if (!Number.isFinite(n)) throw bad(`${f.name}: “${str(40)}” isn’t a number.`);
        return Math.max(-1e12, Math.min(1e12, n));
      }
      // Money is kept in cents; it comes in as dollars ("1,250.50" or 1250.5).
      case 'money': {
        const n = Number(String(v).replace(/[$,\s]/g, ''));
        if (!Number.isFinite(n)) throw bad(`${f.name}: “${str(40)}” isn’t an amount.`);
        return Math.round(Math.max(-1e10, Math.min(1e10, n)) * 100);
      }
      case 'date': {
        const d = String(v).slice(0, 10);
        if (isDay(d)) return d;
        const t2 = Date.parse(String(v));
        if (Number.isFinite(t2)) return new Date(t2).toISOString().slice(0, 10);
        throw bad(`${f.name}: “${str(40)}” isn’t a date.`);
      }
      case 'checkbox': return v === true || v === 'true' || v === 1 || v === '1' || /^(yes|y|x|✓)$/i.test(String(v)) ? true : undefined;
      case 'person': {
        const id = String(v);
        const m = ws.members.find((x) => x.id === id) || ws.members.find((x) => x.name.toLowerCase() === id.trim().toLowerCase());
        if (!m) throw bad(`${f.name}: nobody on the team called “${str(40)}”.`);
        return m.id;
      }
      case 'select': return choiceFor(f, v, addChoices);
      case 'multi': {
        const list = (Array.isArray(v) ? v : String(v).split(/\s*[,;]\s*/)).filter((x) => x !== '' && x != null);
        const ids = [...new Set(list.slice(0, 50).map((x) => choiceFor(f, x, addChoices)).filter(Boolean))];
        return ids.length ? ids : undefined;
      }
      // Line items: what's being quoted, with quantity, unit and price (and what it costs us, for margin).
      // Prices come in as dollars and are kept in cents. Tax is a percent; a discount is an amount or a percent.
      case 'items': {
        if (typeof v !== 'object') throw bad(`${f.name}: send line items as { rows: [...] }.`);
        const cents = (x) => (x === '' || x == null ? null : Math.round(Number(String(x).replace(/[$,\s]/g, '')) * 100));
        const rows = (Array.isArray(v.rows) ? v.rows : Array.isArray(v) ? v : []).slice(0, 200).map((r) => {
          const qty = Number(String(r?.qty ?? 1).replace(/[,\s]/g, ''));
          const price = cents(r?.price_cents != null ? r.price_cents / 100 : r?.price);
          const cost = cents(r?.cost_cents != null ? r.cost_cents / 100 : r?.cost);
          return {
            id: typeof r?.id === 'string' && /^[\w-]{1,24}$/.test(r.id) ? r.id : rid(6),
            desc: cleanText(r?.desc ?? r?.description, 500),
            qty: Number.isFinite(qty) ? Math.max(-1e6, Math.min(1e6, qty)) : 1,
            unit: cleanText(r?.unit, 20),
            price: Number.isFinite(price) ? Math.max(-1e10, Math.min(1e10, price)) : 0,
            ...(Number.isFinite(cost) ? { cost: Math.max(0, Math.min(1e10, cost)) } : {}),
            ...(r?.taxable === false ? { taxable: false } : {}),
            // An add-on the customer can take on the quote (the team audit: options). Whether they took it (`on`) is
            // set only by their answer, never sent in.
            ...(r?.optional === true ? { optional: true } : {}),
            // Where its price came from (Finance step 3): a price list item on any of the team's boards, or an
            // Inventory item ('inv:<id>'), or one of the business's Items ('item:<id>', Job Flows). The line keeps the
            // price it was given; the source can change later.
            ...(typeof r?.from === 'string' && (db.records[r.from]?.wsId === p.wsId || (r.from.startsWith('inv:') && db.invItems?.[r.from.slice(4)]?.wsId === p.wsId) || (r.from.startsWith('item:') && db.jobItems?.[r.from.slice(5)]?.wsId === p.wsId)) ? { from: r.from } : {}),
          };
        }).filter((r) => r.desc || r.price);
        const tax = Number(v.taxRate ?? v.tax_rate ?? 0);
        const disc = v.discount && typeof v.discount === 'object' ? v.discount : null;
        const dv = Number(String(disc?.value ?? 0).replace(/[$,%\s]/g, ''));
        const out = { rows, taxRate: Number.isFinite(tax) ? Math.max(0, Math.min(100, tax)) : 0 };
        // This quote's own deposit (else the team's, Settings → Quotes & invoices): none, a percent, or an amount.
        if (v.deposit && typeof v.deposit === 'object') {
          const dn = Number(String(v.deposit.value ?? '').replace(/[$,%\s]/g, ''));
          if (v.deposit.none === true) out.deposit = { none: true };
          else if (v.deposit.type === 'percent' && Number.isFinite(dn) && dn > 0) out.deposit = { type: 'percent', value: Math.min(100, Math.round(dn * 100) / 100) };
          else if (v.deposit.type === 'amount' && Number.isFinite(dn) && dn > 0) out.deposit = { type: 'amount', value: Math.round(dn * (v.deposit.cents ? 1 : 100)) };
        }
        if (disc && Number.isFinite(dv) && dv > 0) out.discount = disc.type === 'percent' ? { type: 'percent', value: Math.min(100, dv) } : { type: 'amount', value: Math.round(dv * (disc.cents ? 1 : 100)) };
        // Show the job's photos on the quote (the owner: when it's set to).
        if (v.photos === true) out.photos = true;
        return rows.length || out.discount || out.taxRate || out.deposit || out.photos ? out : undefined;
      }
      // A file in Kloomie: plans, specs, photos.
      case 'files': {
        const ids = [...new Set((Array.isArray(v) ? v : [v]).map(String))].filter((id) => db.items[id]?.wsId === ws.id && db.items[id].type === 'file');
        for (const id of ids) db.items[id].pinned = true;
        return ids.length ? ids.slice(0, 50) : undefined;
      }
      // Numbered by Kloomie; what's sent in is ignored.
      case 'autonumber': return undefined;
      // A person or company in the team's Contacts.
      case 'contact': {
        const c = db.contacts[String(v)];
        if (!c || c.wsId !== ws.id) throw bad(`${f.name}: that contact isn’t in your Contacts.`);
        return c.id;
      }
      // What gets done on site, ticked off as it happens (who and when, for each).
      case 'checklist': {
        const list = Array.isArray(v) ? v : Array.isArray(v?.items) ? v.items : null;
        if (!list) throw bad(`${f.name}: send a checklist as { items: [...] }.`);
        const items = list.slice(0, 100).map((x) => (typeof x === 'string' ? { text: x } : x || {})).map((x) => ({
          id: rowId(x.id), text: cleanText(x.text, 200), done: !!x.done, ...(x.skip ? { skip: true } : {}), // skip: "not needed", kept so the record shows it
        })).filter((x) => x.text);
        // Who ticked a step and when are the server's (the team audit, 2026-11-28): a step already ticked keeps its own;
        // a new tick takes the name of whoever is saving (`by`, from the route) and now, never what was sent.
        const had = new Map((rec?.values?.[f.id]?.items || []).map((x) => [x.id, x]));
        // Which services brought a step is the server's too (services.js): kept from the step it was, never sent.
        for (const x of items) { const was = had.get(x.id); if (Array.isArray(was?.svc) && was.svc.length) x.svc = was.svc; if (was?.hand || (!was && isJobT(t))) x.hand = true; if (Array.isArray(was?.tools) && was.tools.length) x.tools = was.tools; if (Array.isArray(was?.docs) && was.docs.length) x.docs = was.docs; } // tools, docs: the step's, from its saved checklist (checklists.js), never sent
        // A step newly ticked here meets the same lock as the tick route (a hard stop, a stop-work issue): 409.
        items.forEach((x, i) => { const why = x.done && !had.get(x.id)?.done && stepLocked(rec, items, i); if (why) throw Object.assign(bad(why), { status: 409 }); });
        for (const x of items) {
          if (!x.done) continue;
          const was = had.get(x.id);
          if (was?.done) { if (was.by) x.by = was.by; if (was.at) x.at = was.at; } else { if (by) x.by = cleanText(by, 60); x.at = Date.now(); }
        }
        return items.length ? { items } : undefined;
      }
      // Openings (width × height), areas (length × width) or runs (length), each with a label and how many.
      case 'measure': {
        const rows = rowsOf(v, f).map((r) => ({ id: rowId(r.id), label: cleanText(r.label, 80), w: num(r.w), ...(f.mode === 'length' ? {} : { h: num(r.h) }), qty: Math.max(1, Math.min(999, Math.round(num(r.qty) || 1))), ...(r.note ? { note: cleanText(r.note, 200) } : {}) }))
          .filter((r) => r.label || r.w || r.h);
        return rows.length ? { rows } : undefined;
      }
      // Equipment at the customer's place: what it is, make, model, serial, when it went in, the warranty.
      case 'equipment': {
        const rows = rowsOf(v, f).map((r) => ({ id: rowId(r.id), kind: cleanText(r.kind, 60), brand: cleanText(r.brand, 60), model: cleanText(r.model, 60), serial: cleanText(r.serial, 60),
          ...(isDay(String(r.installed || '')) ? { installed: r.installed } : {}), ...(isDay(String(r.warranty || '')) ? { warranty: r.warranty } : {}), ...(r.note ? { note: cleanText(r.note, 200) } : {}) }))
          .filter((r) => r.kind || r.brand || r.model || r.serial);
        return rows.length ? { rows } : undefined;
      }
      // Materials and parts used: what, how many, and what each cost us (in dollars in, kept in cents).
      case 'materials': {
        const rows = rowsOf(v, f).map((r) => {
          const cost = r.cost_cents != null ? Number(r.cost_cents) : r.cost === '' || r.cost == null ? null : Math.round(num(r.cost) * 100);
          return { id: rowId(r.id), item: cleanText(r.item, 120), qty: num(r.qty ?? 1), unit: cleanText(r.unit, 20), ...(Number.isFinite(cost) && cost !== null ? { cost: Math.max(0, Math.min(1e10, cost)) } : {}) };
        }).filter((r) => r.item);
        return rows.length ? { rows } : undefined;
      }
      // Readings taken on site: a label, a value as written, and a unit.
      case 'readings': {
        const rows = rowsOf(v, f).map((r) => ({ id: rowId(r.id), label: cleanText(r.label, 80), value: cleanText(r.value, 40), unit: cleanText(r.unit, 20) })).filter((r) => r.label || r.value);
        return rows.length ? { rows } : undefined;
      }
      // The customer's sign-off: their name, a drawn signature (a small picture), and when.
      case 'signature': {
        if (typeof v !== 'object') throw bad(`${f.name}: send { name, image }.`);
        const nm = cleanText(v.name, 80);
        if (!nm) throw bad(`${f.name}: who’s signing?`);
        const img = typeof v.image === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(v.image) && v.image.length < 120_000 ? v.image : null;
        return { name: nm, ...(img ? { image: img } : {}), at: Number.isFinite(v.at) ? v.at : Date.now() };
      }
      // A permit: its number, where it stands, and the inspection day.
      case 'permit': {
        if (typeof v !== 'object') throw bad(`${f.name}: send { number, status, inspection }.`);
        const status = PERMIT_STATUS.find((x) => x.toLowerCase() === String(v.status || '').toLowerCase()) || (v.number ? 'Applied' : 'To apply');
        return { status, ...(v.number ? { number: cleanText(v.number, 40) } : {}), ...(isDay(String(v.inspection || '')) ? { inspection: v.inspection } : {}) };
      }
      // Where an item is: an address, the spot (from the phone's GPS) or both, and when it got there.
      case 'location': {
        const o = typeof v === 'object' ? v : { address: v };
        const address = cleanText(o.address, 200);
        const has = o.lat != null && o.lat !== '' && o.lng != null && o.lng !== '';
        const lat = Number(o.lat), lng = Number(o.lng);
        if (has && !(Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lng) && Math.abs(lng) <= 180)) throw bad(`${f.name}: that spot isn’t on the map.`);
        if (!address && !has) return undefined;
        const at = Number.isFinite(o.at) && o.at <= Date.now() + 60_000 ? o.at : Date.now();
        return { ...(address ? { address } : {}), ...(has ? { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 } : {}), at };
      }
      // The job an item is at: a record of the team's in this project or one that isn't private, not the item itself.
      case 'job': {
        const id = String(typeof v === 'object' ? v.id ?? '' : v);
        if (id === rec?.id || !jobOk(ws.id, p, id)) throw bad(`${f.name}: pick a job from a project everyone on the team can see.`);
        return id;
      }
      // Kept in rec.secrets by applyValues; never a value of its own.
      case 'secret': return undefined;
      case 'link': {
        const ids = [...new Set((Array.isArray(v) ? v : [v]).map(String))].filter((id) => {
          const r = db.records[id];
          return r && r.projectId === p.id && r.typeId === f.target;
        });
        return ids.length ? ids.slice(0, f.many ? 200 : 1) : undefined;
      }
    }
    return undefined;
  }
  // Rows of a job field, from { rows: [...] } or a plain list.
  const rowsOf = (v, f) => {
    const rows = Array.isArray(v) ? v : Array.isArray(v?.rows) ? v.rows : null;
    if (!rows) throw bad(`${f.name}: send rows as { rows: [...] }.`);
    return rows.slice(0, 200).map((r) => r || {});
  };
  const rowId = (id) => (typeof id === 'string' && /^[\w-]{1,24}$/.test(id) ? id : rid(6));
  const num = (x) => { const n2 = Number(String(x ?? '').replace(/[,\s]/g, '')); return Number.isFinite(n2) ? Math.max(-1e9, Math.min(1e9, n2)) : 0; };
  // A choice by id or label (any case); a new label becomes a new choice when allowed.
  function choiceFor(f, v, add) {
    const s = String(v).trim();
    if (!s) return undefined;
    const c = f.choices.find((x) => x.id === s) || f.choices.find((x) => x.label.toLowerCase() === s.toLowerCase());
    if (c) return c.id;
    if (!add) throw bad(`${f.name}: “${s.slice(0, 40)}” isn’t one of its options.`);
    if (f.choices.length >= 100) throw bad(`${f.name} has too many options.`);
    const n = { id: rid(6), label: s.slice(0, 60), color: COLORS[f.choices.length % COLORS.length] };
    f.choices.push(n);
    return n.id;
  }
  // Values given by field id or key, merged into a record's.
  function applyValues(ws, p, t, rec, values, opts) {
    if (!values || typeof values !== 'object') return rec;
    const before = JSON.stringify(t.fields.map((f) => f.choices?.length || 0));
    const kindWas = new Map(t.fields.filter((f) => f.type === 'checklist' && f.kinds).map((f) => [f.id, rec.values[f.kinds.field]]));
    for (const [k, v] of Object.entries(values)) {
      const f = fieldOf(t, k);
      if (!f || f.type === 'autonumber') continue;
      // A locked field: words in are sealed into rec.secrets; empty clears it; anything else (the { set } marker
      // sent back) leaves it as it is.
      if (f.type === 'secret') {
        if (v === null || v === undefined || v === '') { if (rec.secrets) delete rec.secrets[f.id]; delete rec.values[f.id]; }
        else if (typeof v === 'string' || typeof v === 'number') {
          const s = cleanText(v, 500);
          if (s) { (rec.secrets ||= {})[f.id] = seal({ s }); rec.values[f.id] = { set: true, at: Date.now() }; }
        }
        continue;
      }
      const val = cleanValue(ws, p, t, f, v, { ...opts, rec });
      if (val === undefined) delete rec.values[f.id];
      else rec.values[f.id] = val;
    }
    // A job given its kind (made with it, or picked later) takes that kind's steps, while nobody has touched the
    // ones it has: none ticked, skipped, added, reworded or moved, and none sent with it.
    const sent = new Set(Object.keys(values).map((k) => fieldOf(t, k)?.id));
    for (const [fid, was] of kindWas) {
      const f = t.fields.find((x) => x.id === fid);
      const now = rec.values[f.kinds.field];
      if (now === was || sent.has(fid)) continue;
      const items = rec.values[fid]?.items || [];
      if (items.some((x) => x.done || x.skip) || items.map((x) => x.text).join('\n') !== startSteps(f, was).join('\n')) continue;
      const steps = startSteps(f, now);
      if (steps.length) rec.values[fid] = { items: steps.map((text) => ({ id: rid(6), text, done: false })) };
      else delete rec.values[fid];
    }
    // New choices change the project too.
    if (JSON.stringify(t.fields.map((f) => f.choices?.length || 0)) !== before) projectNews(p);
    // A job for a customer starts at the customer's address, unless it's somewhere else already.
    const cf = t.fields.find((f) => f.type === 'contact' && rec.values[f.id]);
    const af = t.fields.find((f) => f.key === 'address' && f.type === 'text');
    const c = cf && db.contacts[rec.values[cf.id]];
    if (c && af && !rec.values[af.id] && (c.address || c.city)) rec.values[af.id] = [c.address, c.city].filter(Boolean).join(', ');
    return rec;
  }

  // ---------- news ----------
  function projectNews(p) {
    p.updatedAt = Date.now();
    save();
    broadcast(p.wsId, { type: 'project', project: publicProject(p), projectId: p.id });
  }
  // A board takes its job flow's columns (the owner, 2026-11-29: "the columns literal titles need to be what was
  // created in the job flow builder … when switching the job flow … the current page should switch"). Each column of
  // the board becomes the flow's column with the same id or, failing that, the same name: its jobs stay in it, under
  // the flow's name. A job in a column the flow hasn't got goes to the flow's first column, so none is left without
  // one. `dry` only says what would happen. cols: [{ id, label, color }], the flow's (jobflows.js cleanColumns).
  function setStages(p, t, cols, { dry = false } = {}) {
    const sf = stageField(t);
    if (!sf || !cols?.length) return { moved: [], renamed: [], to: null };
    const low = (s) => String(s || '').toLowerCase();
    const next = cols.slice(0, 100).map((c, i) => ({ id: String(c.id), label: cleanText(c.label, 60), color: COLORS.includes(c.color) ? c.color : COLORS[i % COLORS.length] }));
    const to = new Map(), renamed = [];
    for (const o of sf.choices) {
      const n = next.find((c) => c.id === o.id) || next.find((c) => low(c.label) === low(o.label));
      if (!n) continue;
      to.set(o.id, n.id);
      if (n.label !== o.label) renamed.push([o.label, n.label]);
    }
    const moved = new Map();
    const recs = Object.values(db.records).filter((r) => r.projectId === p.id && r.typeId === t.id);
    for (const r of recs) {
      const v = r.values[sf.id];
      if (v == null || to.has(v)) continue;
      const was = sf.choices.find((c) => c.id === v)?.label || '';
      moved.set(was, (moved.get(was) || 0) + 1);
    }
    const out = { moved: [...moved].map(([from, n]) => ({ from, n })), renamed, to: next[0].label };
    if (dry) return out;
    for (const r of recs) {
      const v = r.values[sf.id];
      if (v != null) r.values[sf.id] = to.has(v) ? to.get(v) : next[0].id;
    }
    if (t.phaseFields) {
      const pf = {};
      for (const [k, l] of Object.entries(t.phaseFields)) if (to.has(k)) pf[to.get(k)] = [...(pf[to.get(k)] || []), ...l];
      t.phaseFields = pf;
    }
    if (sf.default) sf.default = to.get(sf.default) || next[0].id; // where a new job starts
    sf.choices = next;
    if (renamed.length) try { onStageRenamed(p, t, renamed); } catch (e) { console.error('Flows didn’t follow a phase rename:', e.message); }
    recordsChanged(p.id);
    projectNews(p);
    broadcast(p.wsId, { type: 'records:refresh', projectId: p.id });
    return out;
  }
  function recordNews(rec, event, by) {
    if (event === 'record.created') onMade(rec); // a job's chat, before anyone hears of the job (JOBCHAT.md §3, §8.13)
    onRecordNews?.(rec);
    recordsChanged(rec.projectId);
    save();
    broadcast(rec.wsId, { type: 'record', record: publicRecord(rec), projectId: rec.projectId });
    // Who sees the job may have changed (a person field): members who lost it are told, those who gained it get it.
    if (jobSeers.has(rec.id)) reseeJob(rec); else noteSeers(rec);
    if (event === 'record.updated' && by && by !== 'Kloomie') onTouch(rec);
    rollupsFollow(rec);
    hooksFire(rec, event, by);
  }
  // quiet: already announced as deleted (a record deleted for good from the trash).
  function recordGone(rec, by, quiet = false) {
    delete db.records[rec.id];
    // Links to it go too.
    for (const r of Object.values(db.records)) {
      if (r.wsId !== rec.wsId) continue;
      let changed = false;
      // Items at it (a job field, from any project) aren't any more.
      const rp = db.projects[r.projectId];
      for (const f of (rp && typeOf(rp, r.typeId)?.fields) || []) if (f.type === 'job' && r.values[f.id] === rec.id) { delete r.values[f.id]; changed = true; }
      if (r.projectId !== rec.projectId && !changed) continue;
      for (const [k, v] of Object.entries(r.projectId === rec.projectId ? r.values : {})) {
        if (Array.isArray(v) && v.includes(rec.id)) {
          const rest = v.filter((x) => x !== rec.id);
          if (rest.length) r.values[k] = rest;
          else delete r.values[k];
          changed = true;
        }
      }
      if (changed) {
        r.updatedAt = Date.now();
        broadcast(r.wsId, { type: 'record', record: publicRecord(r), projectId: r.projectId });
      }
    }
    recordsChanged(rec.projectId);
    save();
    broadcast(rec.wsId, { type: 'record:remove', id: rec.id, projectId: rec.projectId });
    if (!quiet) hooksFire(rec, 'record.deleted', by);
    onRecordGone?.(rec);
  }
  const teamRecords = (wsId) => Object.values(db.records).filter((r) => r.wsId === wsId).length;
  function newRecord(ws, p, t, auth, values, extId, opts) {
    if (teamRecords(ws.id) >= MAX_RECORDS) throw bad(`A team can keep ${MAX_RECORDS.toLocaleString()} records. Delete some first.`);
    const rec = { id: rid(), wsId: ws.id, projectId: p.id, typeId: t.id, values: {}, extId: extId ? cleanText(extId, 200) : null, by: auth.member, memberId: auth.memberId, createdAt: Date.now(), updatedAt: Date.now(), ...(t.scan ? { tag: newTag() } : {}) };
    // Its number is taken only once the record is kept (below), so a record that fails to be made uses none up.
    const numbered = t.fields.filter((f) => f.type === 'autonumber');
    for (const f of numbered) rec.values[f.id] = `${f.prefix || ''}${f.next || 1}`;
    for (const f of t.fields) if (f.default && f.choices?.some((c) => c.id === f.default)) rec.values[f.id] = f.default;
    // A new job starts with its trade's checklist to tick, and the readings it takes, ready to fill in.
    for (const f of t.fields) if (f.type === 'checklist' && f.list?.length) rec.values[f.id] = { items: f.list.map((text) => ({ id: rid(6), text, done: false })) };
    for (const f of t.fields) if (f.type === 'readings' && f.list?.length) rec.values[f.id] = { rows: f.list.map((x) => { const m = /^(.*?)\s+([^\s]*[%°]\w*|psi|ppm|gpm|gpg|A|V|Hz|CFM50|pCi\/L)$/.exec(x); return { id: rid(6), label: m ? m[1] : x, value: '', unit: m ? m[2] : '' }; }) };
    applyValues(ws, p, t, rec, values, opts);
    opts?.before?.(rec); // a caller's own part, built against the record before it's kept (a throw keeps nothing)
    for (const f of numbered) f.next = (f.next || 1) + 1;
    if (numbered.length) projectNews(p);
    db.records[rec.id] = rec;
    rec.log = [{ id: rid(6), at: rec.createdAt, kind: 'created', by: auth.member }];
    return rec;
  }

  // ---------- schema changes ----------
  // One change at a time, so two people editing fields don't overwrite each other's.
  function schemaOp(p, body) {
    const t = body.typeId ? typeOf(p, body.typeId) : null;
    const name = (n) => cleanText(body.name, n);
    switch (body.op) {
      case 'addType': {
        if (p.types.length >= MAX_TYPES) throw bad(`A project can have ${MAX_TYPES} kinds of records.`);
        const nm = name(60) || 'New list';
        const f = { id: rid(8), key: 'name', name: 'Name', type: 'text' };
        const nt = { id: rid(8), key: freeKey(nm, new Set(p.types.map((x) => x.key))), name: nm, singular: cleanText(body.singular, 60) || nm.replace(/s$/, ''), icon: cleanText(body.icon, 8) || '📄', primary: f.id, fields: [f], views: [{ id: rid(8), name: 'All', kind: 'table', sort: null }] };
        p.types.push(nt);
        return nt;
      }
      // A ready-made list (Jobs, Contacts, Price list…), its links pointing at this project's lists by key.
      case 'addTypeFrom': {
        if (p.types.length >= MAX_TYPES) throw bad(`A project can have ${MAX_TYPES} kinds of records.`);
        const src = String(body.key).startsWith('trade_') ? tradeType(String(body.key).slice(6)) : COMPANIONS[body.key] || Object.values(TEMPLATES).flatMap((x) => x.types).find((x) => x.key === body.key);
        if (!src) throw bad('That list isn’t one of the ready-made ones.');
        if (p.types.some((x) => x.key === src.key)) throw bad(`This project already has ${src.name}.`);
        const nt = typeFrom(src, (k) => p.types.find((x) => x.key === k)?.id);
        tradeCategories(p, nt);
        p.types.push(nt);
        return nt;
      }
      case 'updateType': {
        if (!t) throw bad('That list is gone.');
        if (body.name !== undefined) t.name = name(60) || t.name;
        if (body.singular !== undefined) t.singular = cleanText(body.singular, 60) || t.singular;
        if (body.icon !== undefined) t.icon = cleanText(body.icon, 8) || t.icon;
        if (body.primary !== undefined && t.fields.some((f) => f.id === body.primary && f.type === 'text')) t.primary = body.primary;
        return t;
      }
      case 'removeType': {
        if (!t) throw bad('That list is gone.');
        if (isProfile(p) && t === profileList(p)) throw bad('Insurance & licenses is part of the workspace profile: it can’t be removed.');
        if (p.types.length === 1) throw bad('A project needs at least one list.');
        p.types = p.types.filter((x) => x !== t);
        // Each record goes as a deleted one does: its runs, visits, draft invoices and job stack too.
        for (const r of Object.values(db.records)) if (r.projectId === p.id && r.typeId === t.id) { delete db.records[r.id]; onRecordGone?.(r); }
        // Link fields pointing at it go.
        for (const o of p.types) o.fields = o.fields.filter((f) => !(f.type === 'link' && f.target === t.id));
        return null;
      }
      case 'addField': {
        if (!t) throw bad('That list is gone.');
        if (t.fields.length >= MAX_FIELDS) throw bad(`A list can have ${MAX_FIELDS} fields.`);
        const type = FIELD_TYPES.includes(body.type) ? body.type : 'text';
        const nm = name(60) || 'Field';
        const f = { id: rid(8), key: freeKey(nm, new Set(t.fields.map((x) => x.key))), name: nm, type, ...fieldExtras({ type, list: body.list, mode: body.mode, unit: body.unit, reveal: body.reveal }) };
        if (type === 'select' || type === 'multi') f.choices = (Array.isArray(body.choices) ? body.choices : []).slice(0, 100).map((c, i) => ({ id: rid(6), label: cleanText(c?.label ?? c, 60), color: COLORS.includes(c?.color) ? c.color : COLORS[i % COLORS.length] })).filter((c) => c.label);
        if (type === 'autonumber') {
          f.prefix = cleanText(body.prefix, 10);
          f.next = Math.max(1, Math.round(Number(body.start) || 1));
          // Records already here get numbers, oldest first.
          for (const r of Object.values(db.records).filter((x) => x.projectId === p.id && x.typeId === t.id).sort((a, b) => a.createdAt - b.createdAt)) r.values[f.id] = `${f.prefix}${f.next++}`;
        }
        if (type === 'link') {
          const to = typeOf(p, body.target);
          if (!to) throw bad('Pick which list it links to.');
          f.target = to.id;
          f.many = !!body.many;
        }
        if (type === 'formula') setFormula(t, f, body.expr, body.format);
        if (type === 'rollup') setRollup(p, t, f, body);
        // A field one flow asks for (docs/jobflows/PHASE-FIELDS.md): the job card shows it only on that flow's jobs.
        if (body.onlyFlow) {
          const fl = db.jobFlows?.[body.onlyFlow];
          const list = fl && (fl.draft?.list || db.jobFlowVersions?.[fl.activeVersionId]?.body?.list);
          if (!fl || fl.wsId !== p.wsId || list?.projectId !== p.id || list?.typeId !== t.id) throw bad('That flow isn’t one for this list.');
          f.flows = [fl.id];
        }
        t.fields.push(f);
        return f;
      }
      case 'updateField': {
        const f = t && fieldOf(t, body.fieldId);
        if (!f) throw bad('That field is gone.');
        if (body.name !== undefined) f.name = name(60) || f.name;
        if (body.hidden !== undefined) f.hidden = !!body.hidden;
        if (Array.isArray(body.choices) && f.choices) {
          // Choices keep their ids, so records keep their values when a label or color changes. A job list's phase
          // renamed: the flows on it follow (onStageRenamed, jobflows.js stageRenamed).
          const was = f === stageField(t) ? new Map(f.choices.map((c) => [c.id, c.label])) : null;
          f.choices = body.choices.slice(0, 100).map((c, i) => ({ id: f.choices.some((x) => x.id === c?.id) ? c.id : rid(6), label: cleanText(c?.label, 60), color: COLORS.includes(c?.color) ? c.color : COLORS[i % COLORS.length] })).filter((c) => c.label);
          const ids = new Set(f.choices.map((c) => c.id));
          if (was) { const ren = f.choices.filter((c) => was.has(c.id) && was.get(c.id) !== c.label).map((c) => [was.get(c.id), c.label]); if (ren.length) try { onStageRenamed(p, t, ren); } catch (e) { console.error('Flows didn’t follow a phase rename:', e.message); } }
          if (t.phaseFields && f === stageField(t)) for (const k of Object.keys(t.phaseFields)) if (!ids.has(k)) delete t.phaseFields[k];
          for (const r of Object.values(db.records)) {
            if (r.projectId !== p.id || r.typeId !== t.id || r.values[f.id] == null) continue;
            if (f.type === 'select' && !ids.has(r.values[f.id])) delete r.values[f.id];
            if (f.type === 'multi') { const keep = r.values[f.id].filter((x) => ids.has(x)); if (keep.length) r.values[f.id] = keep; else delete r.values[f.id]; }
          }
        }
        if (body.many !== undefined && f.type === 'link') f.many = !!body.many;
        if (f.type === 'formula' && (body.expr !== undefined || body.format !== undefined)) setFormula(t, f, body.expr ?? f.expr, body.format);
        if (f.type === 'rollup' && (body.via !== undefined || body.fn !== undefined || body.of !== undefined)) setRollup(p, t, f, body);
        if (body.reveal !== undefined && f.type === 'secret') f.reveal = REVEAL.includes(body.reveal) ? body.reveal : f.reveal;
        if (Array.isArray(body.list) && (f.type === 'checklist' || f.type === 'readings')) f.list = fieldExtras({ type: f.type, list: body.list }).list;
        // Steps by kind of job; null turns them off (and kept off, so start doesn't bring the trade's back).
        if (body.kinds !== undefined && f.type === 'checklist') {
          if (body.kinds === null) f.kinds = null;
          else { const k = cleanKinds(t, body.kinds); if (!k) throw bad('Steps go by a pick-one field of this list, like Kind of job.'); f.kinds = k; }
        }
        if (body.unit !== undefined && f.type === 'measure') f.unit = fieldExtras({ type: 'measure', mode: f.mode, unit: body.unit }).unit;
        // A sign-off's form (one of the team's, or none for the plain sign-off) and the stage a record moves to once signed.
        if (body.form !== undefined && f.type === 'signature') {
          if (body.form && db.signForms?.[body.form]?.wsId !== p.wsId) throw bad('That form is gone.');
          if (body.form) f.form = String(body.form); else delete f.form;
        }
        if (body.onSigned !== undefined && f.type === 'signature') {
          const st = t.fields.find((x) => x.key === 'status' && x.type === 'select') || t.fields.find((x) => x.type === 'select');
          if (body.onSigned && !st?.choices.some((c) => c.id === body.onSigned)) throw bad('That stage is gone.');
          if (body.onSigned) f.onSigned = String(body.onSigned); else delete f.onSigned;
        }
        return f;
      }
      // What a phase of a job list asks for on every flow (docs/jobflows/PHASE-FIELDS.md): its fields, in order, each
      // required or not. An empty list clears the phase.
      case 'setPhaseFields': {
        if (!t) throw bad('That list is gone.');
        const sf = stageField(t);
        if (!sf || !sf.choices.some((c) => c.id === body.stage)) throw bad('Pick a stage of this list.');
        const seen = new Set();
        const list = (Array.isArray(body.fields) ? body.fields : []).slice(0, 30).map((x) => {
          const fl = fieldOf(t, x?.id);
          if (!fl || fl.id === sf.id) throw bad('Pick fields this list has.');
          return seen.has(fl.id) ? null : (seen.add(fl.id), { id: fl.id, req: x.req === true });
        }).filter(Boolean);
        t.phaseFields ||= {};
        if (list.length) t.phaseFields[body.stage] = list; else delete t.phaseFields[body.stage];
        return t.phaseFields;
      }
      case 'moveField': {
        const f = t && fieldOf(t, body.fieldId);
        if (!f) throw bad('That field is gone.');
        const to = Math.max(0, Math.min(t.fields.length - 1, Math.round(Number(body.to) || 0)));
        t.fields = t.fields.filter((x) => x !== f);
        t.fields.splice(to, 0, f);
        return f;
      }
      case 'removeField': {
        const f = t && fieldOf(t, body.fieldId);
        if (!f) throw bad('That field is gone.');
        if (f.id === t.primary) throw bad('That’s the name of each record. Rename it instead.');
        const wasStage = f === stageField(t);
        t.fields = t.fields.filter((x) => x !== f);
        for (const v of t.views) if (v.groupBy === f.id) { v.kind = 'table'; delete v.groupBy; }
        if (t.phaseFields) {
          if (wasStage) delete t.phaseFields; // the phases were its choices
          else for (const [k, l] of Object.entries(t.phaseFields)) { t.phaseFields[k] = l.filter((x) => x.id !== f.id); if (!t.phaseFields[k].length) delete t.phaseFields[k]; }
        }
        for (const r of Object.values(db.records)) if (r.projectId === p.id && r.typeId === t.id) { delete r.values[f.id]; if (r.secrets) delete r.secrets[f.id]; }
        return null;
      }
      case 'addView':
      case 'updateView': {
        if (!t) throw bad('That list is gone.');
        let v = body.op === 'updateView' ? t.views.find((x) => x.id === body.viewId) : null;
        if (body.op === 'updateView' && !v) throw bad('That view is gone.');
        if (!v) {
          if (t.views.length >= MAX_VIEWS) throw bad(`A list can have ${MAX_VIEWS} views.`);
          v = { id: rid(8), name: 'View', kind: 'table', sort: null };
          t.views.push(v);
        }
        if (body.name !== undefined) v.name = name(60) || v.name;
        if (body.kind !== undefined) v.kind = ['board', 'timeline', 'sprint', 'calendar'].includes(body.kind) ? body.kind : 'table';
        const dateField = (id) => t.fields.some((f) => f.id === id && f.type === 'date');
        if (body.start !== undefined) v.start = dateField(body.start) ? body.start : v.start;
        if (body.end !== undefined) v.end = dateField(body.end) ? body.end : v.end;
        // A calendar: each record on the day in its date field (Scheduled, Due…).
        if (v.kind === 'calendar' && !v.start) {
          const ds = t.fields.find((f) => f.type === 'date');
          if (!ds) { if (body.op === 'addView') t.views.pop(); else v.kind = 'table'; throw bad('A calendar needs a date field, like Scheduled or Due.'); }
          v.start = ds.id;
        }
        if (v.kind === 'timeline' && !v.start && !v.end) {
          const ds = t.fields.filter((f) => f.type === 'date');
          if (!ds.length) throw bad('A timeline needs a date field, like Start or Target date.');
          v.start = ds[0].id;
          v.end = (ds[1] || ds[0]).id;
        }
        if (body.sprint !== undefined) v.sprint = t.fields.some((f) => f.id === body.sprint && f.type === 'link') ? body.sprint : v.sprint;
        if (v.kind === 'sprint' && !v.sprint) {
          const l = t.fields.find((f) => f.type === 'link' && p.types.find((x) => x.id === f.target)?.fields.some((y) => y.type === 'date'));
          if (!l) throw bad('A sprint view needs a link to a list of sprints with dates.');
          v.sprint = l.id;
        }
        if (body.groupBy !== undefined) v.groupBy = t.fields.some((f) => f.id === body.groupBy && f.type === 'select') ? body.groupBy : v.groupBy;
        if (v.kind === 'board' && !v.groupBy) {
          const sel = t.fields.find((f) => f.type === 'select');
          if (!sel) throw bad('A board needs a field with options, like Stage, to make its columns.');
          v.groupBy = sel.id;
        }
        if (body.sort !== undefined) v.sort = body.sort && t.fields.some((f) => f.id === body.sort.field) ? { field: body.sort.field, dir: body.sort.dir === 'desc' ? 'desc' : 'asc' } : null;
        if (body.filter !== undefined) v.filter = cleanFilter(t, body.filter);
        return v;
      }
      case 'removeView': {
        if (!t) throw bad('That list is gone.');
        if (t.views.length === 1) throw bad('A list needs at least one view.');
        t.views = t.views.filter((x) => x.id !== body.viewId);
        return null;
      }
    }
    throw bad('Unknown change.');
  }
  // A view's filter: a field and the values it can have (choices, a person, empty or not).
  function cleanFilter(t, f) {
    if (!f || typeof f !== 'object') return null;
    const field = fieldOf(t, f.field);
    if (!field) return null;
    return { field: field.id, is: (Array.isArray(f.is) ? f.is : []).slice(0, 50).map(String) };
  }

  // ---------- the app's routes: /api/projects… and /api/records… ----------
  async function route(req, res, parts, auth, ws) {
    const [a, b, c, d] = parts;
    const m = req.method;
    // The kinds of work a Jobs project can be set up for, by family.
    if (a === 'project-templates' && b === 'trades' && m === 'GET') return send(res, 200, tradeMenu());
    // A contact's jobs: records anywhere that point at them, in projects this person sees, newest first.
    if (a === 'records' && b === 'for-contact' && c && m === 'GET') {
      const out = [];
      for (const r of Object.values(db.records)) {
        if (r.wsId !== ws.id) continue;
        const p = db.projects[r.projectId];
        if (!p || !sees(p, auth.memberId)) continue;
        const t = typeOf(p, r.typeId);
        if (!seesJob(r, auth.memberId, p, t)) continue;
        if (t?.fields.some((f) => f.type === 'contact' && r.values[f.id] === c)) out.push({ ...publicRecord(r, viewOf(ws.id, auth.memberId)), project: p.name, list: t.singular || t.name, icon: t.icon || '' });
      }
      return send(res, 200, out.sort((x, y) => y.createdAt - x.createdAt).slice(0, 100));
    }
    // Issues across jobs (the owner, 2026-12-02): every issue on the jobs this person sees (the same test as the job list),
    // newest first, each with its job's id, project and name. ?stage= one of open|assigned|resolved|dispod; ?mine=1 is theirs.
    if (a === 'issues' && !b && m === 'GET') {
      const q = new URL(req.url, 'http://x').searchParams;
      const stage = q.get('stage');
      if (stage && !ISSUE_STAGES.includes(stage)) return send(res, 400, { error: 'Open, assigned, resolved or dispod.' });
      const out = [];
      for (const r of Object.values(db.records)) {
        if (r.wsId !== ws.id || !r.issues?.length) continue;
        const p = db.projects[r.projectId];
        if (!p || !sees(p, auth.memberId)) continue;
        const t = typeOf(p, r.typeId);
        if (!isJobT(t) || !seesJob(r, auth.memberId, p, t)) continue;
        for (const i of r.issues) if ((!stage || i.stage === stage) && (q.get('mine') !== '1' || i.assignee === auth.memberId)) out.push({ ...i, recordId: r.id, projectId: p.id, job: recName(p, r) });
      }
      return send(res, 200, out.sort((x, y) => y.at - x.at).slice(0, 1000));
    }
    // A scanned label: the item it's on, for someone on its team who sees its project (anyone else: not found).
    // The item is marked seen, by whom and when, so the team knows what hasn't been checked on in a while.
    if (a === 'records' && b === 'by-tag' && m === 'POST') {
      const rec = TAG_RE.test(c || '') ? Object.values(db.records).find((r) => r.tag === c && r.wsId === ws.id) : null;
      const p = rec && db.projects[rec.projectId];
      if (!p || !sees(p, auth.memberId) || !seesJob(rec, auth.memberId, p)) return send(res, 404, { error: 'That label isn’t one of your team’s, or you can’t see what it’s on.' });
      rec.seenAt = Date.now();
      rec.seenBy = auth.member;
      save();
      broadcast(rec.wsId, { type: 'record', record: publicRecord(rec), projectId: rec.projectId });
      return send(res, 200, { id: rec.id, projectId: p.id, typeId: rec.typeId });
    }
    // The workspace profile: its project (made the first time), with its records, for anyone on the team.
    if (a === 'profile' && !b && m === 'GET') {
      const had = Object.values(db.projects).some((x) => x.wsId === ws.id && isProfile(x));
      const p = profileOf(ws);
      if (!had) { save(); broadcast(ws.id, { type: 'project', project: publicProject(p) }); }
      return send(res, 200, { project: publicProject(p), records: Object.values(db.records).filter((r) => r.projectId === p.id).map((r) => publicRecord(r, viewOf(ws.id, auth.memberId))) });
    }
    if (a === 'projects') {
      if (m === 'GET' && !b) return send(res, 200, Object.values(db.projects).filter((p) => p.wsId === ws.id && sees(p, auth.memberId)).map(publicProject));
      if (m === 'POST' && !b) {
        const body = await readJson(req, 50_000);
        const trades = body.template === 'trades';
        // Setup's Jobs project (the team audit, step 4): running setup again adds the trades newly picked to it, instead of
        // a second Jobs board each time. A Jobs project made any other way is a new one.
        const mine = trades && body.setup === true && db.projects[ws.setup?.jobsProjectId];
        if (mine && mine.wsId === ws.id && sees(mine, auth.memberId)) {
          for (const k of [...new Set(Array.isArray(body.trades) ? body.trades.map(String) : [])]) {
            const src = tradeType(k);
            if (!src || mine.types.some((x) => x.key === src.key) || mine.types.length >= MAX_TYPES) continue;
            mine.types.push(typeFrom(src, (key) => mine.types.find((x) => x.key === key)?.id));
          }
          mine.updatedAt = Date.now();
          save();
          projectNews(mine);
          onTrades(ws, auth, body.trades);
          return send(res, 200, publicProject(mine));
        }
        const tech = body.template === 'tech';
        const described = body.template === 'described' && cleanSpec(body.spec);
        if (described && !described.types.length) throw bad('Describe at least one list.');
        const { types, template, icon } = described ? { types: buildTypes(described.types), template: 'described', icon: described.icon } : trades ? { types: body.bids === true ? [...fromTrades(body.trades, MAX_TYPES - 4), ...BID_LISTS()] : fromTrades(body.trades), template: 'trades', icon: '🛠️' } : fromTemplate(body.template, ws.id);
        // A flow's board from one of the templates (jobflows.js OTHER_TPL): just that list, made a job list with a customer.
        if (body.flowList && !trades && !described && TEMPLATES[template]) {
          const keep = types.find((x) => x.key === String(body.flowList));
          if (!keep) throw bad('That template has no such list.');
          keep.fields = keep.fields.filter((f) => f.type !== 'link');
          if (!keep.fields.some((f) => f.type === 'contact')) keep.fields.splice(1, 0, { id: rid(8), key: 'customer', name: 'Customer', type: 'contact' });
          keep.views = keep.views.filter((v) => !v.groupBy || keep.fields.some((f) => f.id === v.groupBy));
          keep.key = 'jobs';
          types.splice(0, types.length, keep);
          body.kind = 'job';
        }
        const own = template === 'custom' && db.projectTemplates[String(body.template).slice(7)];
        const p = { id: rid(), wsId: ws.id, name: cleanText(body.name, 80) || own?.name || (described ? described.name || 'New project' : trades ? 'Jobs' : TEMPLATES[template].name), icon: cleanText(body.icon, 8) || icon || TEMPLATES[template].icon, template, types, private: !!body.private, memberIds: [], memberId: auth.memberId, by: auth.member, createdAt: Date.now(), updatedAt: Date.now() };
        // A software project's keys start with letters from its name: Atlas → ATL-1.
        if (tech) for (const t of p.types) for (const f of t.fields) if (f.type === 'autonumber') f.prefix = techPrefix(p.name);
        p.kind = BOARD_KINDS.includes(body.kind) ? body.kind : kindOf(p);
        db.projects[p.id] = p;
        if (trades && body.setup === true) (ws.setup ||= {}).jobsProjectId = p.id;
        projectNews(p);
        // A trade's services and their checklists come with its board (the owner, 2026-12-09; services.js loadTrade).
        if (trades) onTrades(ws, auth, body.trades);
        return send(res, 200, publicProject(p));
      }
      // Every team has a Job board and a Task board (2026-11-29): the empty ones it's missing, made once (whoever asks).
      if (m === 'POST' && b === 'defaults' && !c) {
        const have = Object.values(db.projects).filter((x) => x.wsId === ws.id && !x.archived && !isProfile(x)).map(kindOf);
        const made = [];
        for (const [kind, key, name] of [['job', 'board', 'Jobs'], ['task', 'tasks', 'Tasks']]) {
          if (have.includes(kind)) continue;
          const tpl = TEMPLATES[key];
          const x = { id: rid(), wsId: ws.id, name, icon: tpl.icon, template: key, kind, types: buildTypes(tpl.types), private: false, memberIds: [], memberId: auth.memberId, by: auth.member, createdAt: Date.now(), updatedAt: Date.now() };
          db.projects[x.id] = x;
          projectNews(x);
          made.push(publicProject(x));
        }
        if (made.length) save();
        return send(res, 200, { projects: made });
      }
      const p = b && db.projects[b];
      if (!p || p.wsId !== ws.id || !sees(p, auth.memberId)) return send(res, 404, { error: 'That project is gone.' });
      if (m === 'GET' && c === 'records') return send(res, 200, Object.values(db.records).filter((r) => r.projectId === p.id && seesJob(r, auth.memberId, p)).map((r) => publicRecord(r, viewOf(ws.id, auth.memberId))));
      // A new test run: tests (all, or one release's) back to Not run.
      if (m === 'POST' && c === 'test-run') {
        const body = await readJson(req);
        const t = p.types.find((x) => x.key === 'tests');
        const rf = t?.fields.find((f) => f.key === 'result');
        const relF = t?.fields.find((f) => f.key === 'release');
        if (!rf) return send(res, 400, { error: 'This project has no test cases.' });
        const list = Object.values(db.records).filter((r) => r.projectId === p.id && r.typeId === t.id && (!body.releaseId || (r.values[relF?.id] || []).includes(body.releaseId)));
        for (const r of list) if (r.values[rf.id] !== rf.choices[0].id) updateRecord(ws, p, t, r, { [rf.id]: rf.choices[0].id }, auth.member);
        save();
        return send(res, 200, { reset: list.length });
      }
      // Labels to print: a QR code for each item in a list (made for those without one yet), its number and name.
      if (m === 'GET' && c === 'labels') {
        const t = typeOf(p, new URL(req.url, 'http://x').searchParams.get('typeId') || '');
        if (!t) return send(res, 400, { error: 'Pick which list to print labels for.' });
        const num = t.fields.find((f) => f.type === 'autonumber');
        let made = 0;
        const list = Object.values(db.records).filter((r) => r.projectId === p.id && r.typeId === t.id).sort((x, y) => x.createdAt - y.createdAt).slice(0, 500);
        for (const r of list) if (!r.tag) { r.tag = newTag(); made++; }
        if (made) save();
        return send(res, 200, { labels: list.map((r) => ({ id: r.id, name: recName(p, r), number: num ? r.values[num.id] || '' : '', tag: r.tag, url: labelUrl(r.tag), qr: labelQr(r.tag) })) });
      }
      if (m === 'POST' && c === 'template') {
        const body = await readJson(req, 10_000);
        if (Object.values(db.projectTemplates).filter((x) => x.wsId === ws.id).length >= 50) return send(res, 400, { error: 'A team can keep 50 templates. Delete one first.' });
        const x = { id: rid(), wsId: ws.id, name: cleanText(body.name, 80) || p.name, about: cleanText(body.about, 200) || p.types.map((t) => t.name).join(', '), icon: p.icon, types: JSON.parse(JSON.stringify(p.types)), memberId: auth.memberId, by: auth.member, createdAt: Date.now() };
        db.projectTemplates[x.id] = x;
        save();
        return send(res, 200, { id: x.id, name: x.name });
      }
      if (m === 'POST' && c === 'schema') {
        const body = await readJson(req, 200_000);
        // Who sees a locked field is up to those who manage the project.
        if (body.op === 'updateField' && body.reveal !== undefined && !canManage(p, auth)) return send(res, 403, { error: 'Only whoever made the project and team admins can change who sees this.' });
        if (body.op === 'setPhaseFields' && !canManage(p, auth)) return send(res, 403, { error: 'Only whoever made the board and team admins set what each phase asks for.' });
        if (body.op === 'removeType') {
          const t = typeOf(p, body.typeId);
          const n = t ? Object.values(db.records).filter((r) => r.projectId === p.id && r.typeId === t.id).length : 0;
          const held = n ? hold?.(ws, auth, 'deleteRecord', { summary: `Delete the list ${t.name} in ${p.name} and its ${n} record${n === 1 ? '' : 's'}`, target: { projectId: p.id }, req: { method: 'POST', path: req.url, body } }) : null;
          if (held) return send(res, held.status, held.body);
        }
        const out = schemaOp(p, body);
        projectNews(p);
        // A formula or rollup added or changed (or a field one reads): the apps showing it fetch its records again,
        // worked out the new way.
        if (/^(addField|updateField|removeField)$/.test(body.op) && p.types.some((t) => t.fields.some((f) => CALC.has(f.type)))) broadcast(p.wsId, { type: 'records:refresh', projectId: p.id });
        return send(res, 200, { project: publicProject(p), made: out });
      }
      if (m === 'POST' && c === 'records') {
        const body = await readJson(req, 200_000);
        const t = typeOf(p, body.typeId);
        if (!t) return send(res, 400, { error: 'Pick which list it goes in.' });
        if (pricedWrite(ws.id, auth.memberId, p, t, body.values)) return send(res, 403, PRICES_403);
        const held = holdDiscount(ws, auth, p, t, null, body.values, req, body);
        if (held) return send(res, held.status, held.body);
        const rec = newRecord(ws, p, t, auth, body.values, body.extId, { addChoices: false });
        recordNews(rec, 'record.created', auth.member);
        return send(res, 200, publicRecord(rec, viewOf(ws.id, auth.memberId)));
      }
      // Rows from a spreadsheet: each matched to a record by external id or a field (email, say), else added.
      if (m === 'POST' && c === 'import') {
        const body = await readJson(req, 20_000_000);
        const t = typeOf(p, body.typeId);
        if (!t) return send(res, 400, { error: 'Pick which list to import into.' });
        const rows = Array.isArray(body.rows) ? body.rows.slice(0, 20_000) : [];
        if (rows.some((row) => pricedWrite(ws.id, auth.memberId, p, t, row))) return send(res, 403, PRICES_403);
        const match = body.match && fieldOf(t, body.match);
        let added = 0, updated = 0;
        const skipped = [];
        const index = new Map();
        if (match) for (const r of Object.values(db.records)) if (r.projectId === p.id && r.typeId === t.id && r.values[match.id] != null) index.set(String(r.values[match.id]).toLowerCase(), r);
        rows.forEach((row, i) => {
          try {
            let rec = null;
            if (match && row[match.id] != null) {
              const key = cleanValue(ws, p, t, match, row[match.id], { addChoices: true });
              rec = key != null ? index.get(String(key).toLowerCase()) : null;
            }
            if (rec) {
              if (!mayEditJob(rec, auth, p, t)) throw bad(`${recName(p, rec)}: ${JOB_LOCKED}`);
              const before = { ...rec.values };
              applyValues(ws, p, t, rec, row, { addChoices: true, by: auth.member });
              if (quoteLocked(t, rec, before)) rec.values = before; // an accepted quote's lines stay as accepted
              logChanges(ws, p, t, rec, before, auth.member);
              rec.updatedAt = Date.now();
              broadcast(rec.wsId, { type: 'record', record: publicRecord(rec), projectId: p.id });
              hooksFire(rec, 'record.updated', auth.member);
              updated++;
            } else {
              rec = newRecord(ws, p, t, auth, row, null, { addChoices: true });
              if (match && rec.values[match.id] != null) index.set(String(rec.values[match.id]).toLowerCase(), rec);
              onMade(rec); // the bulk import doesn't go through recordNews: its jobs get their chats here (JOBCHAT.md §8.13)
              broadcast(rec.wsId, { type: 'record', record: publicRecord(rec), projectId: p.id });
              hooksFire(rec, 'record.created', auth.member);
              added++;
            }
          } catch (e) {
            if (skipped.length < 50) skipped.push({ row: i + 1, error: e.message });
          }
        });
        projectNews(p);
        return send(res, 200, { added, updated, skipped });
      }
      if (m === 'PATCH' && !c) {
        const body = await readJson(req, 50_000);
        if (isProfile(p) && (body.private || body.archived)) return send(res, 400, { error: 'The workspace profile is the whole team’s: it can’t be made private or archived.' });
        // A job board's flow (Boards step 2, 2026-11-29): the one new jobs added on it start on. Owners and admins.
        if (body.flowId !== undefined) {
          const mb = ws.members.find((x) => x.id === auth.memberId);
          if (!mb || !['owner', 'admin'].includes(mb.role)) return send(res, 403, { error: 'Only owners and admins pick a board’s flow.' });
          if (body.flowId === null || body.flowId === '') p.flowId = null; // no flow, chosen (kept, so start-up never picks one: jobflows.js boardsSettle)
          else if (typeof body.flowId === 'string' && db.jobFlows?.[body.flowId]?.wsId === ws.id) p.flowId = body.flowId;
          else return send(res, 400, { error: 'That isn’t one of the team’s job flows.' });
        }
        if (body.name !== undefined) p.name = cleanText(body.name, 80) || p.name;
        if (body.icon !== undefined) p.icon = cleanText(body.icon, 8) || p.icon;
        if (body.private !== undefined || body.memberIds !== undefined) {
          if (!canManage(p, auth)) return send(res, 403, { error: 'Only whoever made the project and team owners can change who sees it.' });
          if (body.private !== undefined) p.private = !!body.private;
          if (Array.isArray(body.memberIds)) p.memberIds = body.memberIds.filter((id) => ws.members.some((x) => x.id === id));
        }
        // Archived (2026-11-19): off the Projects list, nothing lost, restored any time.
        if (body.archived !== undefined) {
          if (!canManage(p, auth)) return send(res, 403, { error: 'Only whoever made the project and team admins can archive it.' });
          if (body.archived) Object.assign(p, { archived: true, archivedAt: Date.now(), archivedBy: auth.member, archivedWhy: cleanText(body.why, 40) || null });
          else { delete p.archived; delete p.archivedAt; delete p.archivedBy; delete p.archivedWhy; }
        }
        projectNews(p);
        // Everyone gets told; those who can't see it any more drop it.
        broadcast(ws.id, { type: 'project:access', id: p.id });
        return send(res, 200, publicProject(p));
      }
      if (m === 'DELETE' && !c) {
        if (isProfile(p)) return send(res, 400, { error: 'The workspace profile can’t be deleted. Remove what’s in it instead.' });
        if (!canManage(p, auth)) return send(res, 403, { error: 'Only whoever made the project and team admins can delete it.' });
        const n = Object.values(db.records).filter((r) => r.projectId === p.id).length;
        const held = n ? hold?.(ws, auth, 'deleteRecord', { summary: `Delete the project ${p.name} and its ${n} record${n === 1 ? '' : 's'}`, target: { projectId: p.id }, req: { method: 'DELETE', path: req.url, body: null } }) : null;
        if (held) return send(res, held.status, held.body);
        for (const r of Object.values(db.records)) if (r.projectId === p.id) { delete db.records[r.id]; onRecordGone?.(r); }
        delete db.projects[p.id];
        for (const h of Object.values(db.webhooks)) if (h.projectId === p.id) delete db.webhooks[h.id];
        // Out of everyone's open board tabs.
        for (const mem of ws.members) if (mem.boardTabs?.tabs?.includes(p.id)) { mem.boardTabs.tabs = mem.boardTabs.tabs.filter((x) => x !== p.id); if (mem.boardTabs.active === p.id) mem.boardTabs.active = mem.boardTabs.tabs[0] || null; }
        save();
        broadcast(ws.id, { type: 'project:remove', id: p.id });
        return send(res, 200, { ok: true });
      }
      return send(res, 405, { error: 'Method not allowed' });
    }
    // A team's own templates: a project's lists, fields and views, without its records.
    if (a === 'project-templates') {
      if (m === 'GET' && !b) return send(res, 200, Object.values(db.projectTemplates).filter((x) => x.wsId === ws.id).map(({ wsId, types, ...x }) => ({ ...x, lists: types.map((t) => t.name) })));
      const x = b && db.projectTemplates[b];
      if (!x || x.wsId !== ws.id) return send(res, 404, { error: 'That template is gone.' });
      if (m === 'DELETE') {
        if (x.memberId !== auth.memberId && !['owner', 'admin'].includes(auth.role)) return send(res, 403, { error: 'Only whoever saved it and team admins can delete it.' });
        delete db.projectTemplates[x.id];
        save();
        return send(res, 200, { ok: true });
      }
      return send(res, 405, { error: 'Method not allowed' });
    }
    if (a === 'records' && b) {
      const rec = db.records[b];
      const p = rec && db.projects[rec.projectId];
      if (!rec || rec.wsId !== ws.id || !sees(p, auth.memberId) || !seesJob(rec, auth.memberId, p)) return send(res, 404, { error: 'That record is gone.' });
      const t = typeOf(p, rec.typeId);
      // What's in a locked field, for someone allowed: everyone who sees the project, or (when the field says so) only
      // those who manage it. Every look goes on the timeline (who and when, never what), at most 30 an hour each.
      if (c === 'reveal' && d && m === 'POST') {
        const f = fieldOf(t, d);
        if (f?.type !== 'secret') return send(res, 404, { error: 'That field is gone.' });
        if (f.reveal === 'managers' && !canManage(p, auth)) return send(res, 403, { error: `Only whoever made ${p.name} and team admins can see the ${f.name.toLowerCase()}.` });
        const sealed = rec.secrets?.[f.id];
        if (!sealed) return send(res, 404, { error: `No ${f.name.toLowerCase()} is saved here.` });
        const now = Date.now();
        const mine = (looks.get(auth.memberId) || []).filter((x) => now - x < 3600_000);
        if (mine.length >= REVEALS_AN_HOUR) return send(res, 429, { error: 'That’s a lot of looks in an hour. Try again later.' });
        looks.set(auth.memberId, [...mine, now]);
        let value;
        try { value = unseal(sealed).s; } catch { return send(res, 500, { error: 'That couldn’t be opened. Save it again.' }); }
        logTo(rec, { kind: 'reveal', what: f.name, by: auth.member, memberId: auth.memberId });
        save();
        return send(res, 200, { value });
      }
      // A checklist on site, one step at a time (the team audit, 2026-11-28): two people ticking at once can't undo each
      // other, and the name on a tick is whoever is signed in. On a job, ticking is for whoever's on it (its visits
      // too); changing the list is for those who run it (owners, admins, whoever made it, a person field).
      if (c === 'checklist' && d && m === 'POST') {
        const f = fieldOf(t, d);
        if (f?.type !== 'checklist') return send(res, 404, { error: 'That checklist is gone.' });
        const body = await readJson(req, 10_000);
        const op = String(body.op || '');
        // Ticking is for whoever is on the job; changing the steps (add, remove, reword, move, mark not needed) is for whoever
        // runs it (tests/job_tasks.mjs: its lead and admins add, reword, reorder and skip on site).
        const OPS = ['tick', 'untick', 'add', 'remove', 'rename', 'move', 'skip', 'unskip'];
        if (!OPS.includes(op)) return send(res, 400, { error: 'Tick, untick, add, remove, reword, move or skip a step.' });
        const changes = op !== 'tick' && op !== 'untick';
        if (isJobT(t) && !mayEditJob(rec, auth, p, t) && (changes || !visitorsOf(rec.id)?.has(auth.memberId))) {
          return send(res, 403, { error: changes ? 'Only whoever this job is assigned to, and owners and admins, can change its steps.' : 'Only the people on this job can tick its steps.' });
        }
        const cur = rec.values[f.id]?.items ? rec.values[f.id] : { items: (f.list || []).map((text, i) => ({ id: `s${i}`, text, done: false })) };
        const items = cur.items.map((x) => ({ ...x }));
        let text;
        if (op === 'add') {
          text = cleanText(body.text, 200);
          if (!text) return send(res, 400, { error: 'Write the step.' });
          if (items.length >= 100) return send(res, 400, { error: 'A checklist holds 100 steps.' });
          items.push({ id: rid(6), text, done: false, ...(isJobT(t) ? { hand: true } : {}) }); // hand: added on the job, not by a service
        } else {
          const i = items.findIndex((x) => x.id === String(body.itemId || ''));
          if (i < 0) return send(res, 404, { error: 'That step is gone.' });
          text = items[i].text;
          const keep = { ...(items[i].skip ? { skip: true } : {}), ...(Array.isArray(items[i].svc) ? { svc: items[i].svc } : {}), ...(items[i].hand ? { hand: true } : {}), ...(Array.isArray(items[i].tools) && items[i].tools.length ? { tools: items[i].tools } : {}), ...(Array.isArray(items[i].docs) && items[i].docs.length ? { docs: items[i].docs } : {}) };
          // A hard stop or a stop-work issue (the owner, 2026-12-02): stepLocked, the same on every path.
          if (op === 'tick' && !items[i].done) { const why = stepLocked(rec, items, i); if (why) return send(res, 409, { error: why }); } // svc: the services that brought it; hand: added on the job
          if (op === 'remove') items.splice(i, 1);
          else if (op === 'tick') { if (!items[i].done) items[i] = { id: items[i].id, text, done: true, by: auth.member, at: Date.now(), ...keep }; }
          else if (op === 'untick') items[i] = { id: items[i].id, text, done: false, ...keep };
          else if (op === 'rename') {
            const to = cleanText(body.text, 200);
            if (!to) return send(res, 400, { error: 'Write the step.' });
            if (to === text) return send(res, 200, publicRecord(rec, viewOf(ws.id, auth.memberId)));
            items[i] = { ...items[i], text: to };
          } else if (op === 'move') {
            const to = Math.max(0, Math.min(items.length - 1, Math.round(Number(body.to))));
            if (!Number.isFinite(Number(body.to))) return send(res, 400, { error: 'Say where it goes.' });
            items.splice(to, 0, ...items.splice(i, 1));
          } else if (op === 'skip') items[i] = { ...items[i], skip: true };
          else { const { skip, ...x } = items[i]; items[i] = x; }
        }
        rec.values[f.id] = { items };
        const was = { add: 'Not on the list', remove: 'On the list', tick: 'Not done', untick: 'Done', rename: text, move: 'Where it was', skip: 'Needed', unskip: 'Not needed' }[op];
        const now = { add: 'Added', remove: 'Removed', tick: 'Done', untick: 'Not done', rename: cleanText(body.text, 200), move: 'Moved', skip: 'Not needed', unskip: 'Needed' }[op];
        logTo(rec, { kind: 'change', field: `${f.name}: ${text}`, fieldId: f.id, from: was, to: now, by: auth.member });
        rec.updatedAt = Date.now();
        recordNews(rec, 'record.updated', auth.member);
        return send(res, 200, publicRecord(rec, viewOf(ws.id, auth.memberId)));
      }
      // A new label: a new tag, so the old label stops working.
      if (c === 'tag' && m === 'POST') {
        rec.tag = newTag();
        save();
        broadcast(rec.wsId, { type: 'record', record: publicRecord(rec), projectId: rec.projectId });
        return send(res, 200, { tag: rec.tag, url: labelUrl(rec.tag), qr: labelQr(rec.tag) });
      }
      // Finishing a sprint: it's marked Done and what isn't done moves to the next sprint (made if there's none)
      // or back to the backlog.
      if (c === 'finish-sprint' && m === 'POST') {
        const body = await readJson(req);
        const work = p.types.find((x) => x.fields.some((f) => f.type === 'link' && f.target === t.id && f.key === 'sprint'));
        const sf = work?.fields.find((f) => f.type === 'link' && f.target === t.id && f.key === 'sprint');
        const stf = work?.fields.find((f) => f.key === 'status' && f.type === 'select');
        if (!sf || !stf) return send(res, 400, { error: 'That isn’t a sprint.' });
        const doneId = stf.choices.at(-1)?.id;
        const k = (key) => t.fields.find((f) => f.key === key);
        const left = Object.values(db.records).filter((r) => r.projectId === p.id && r.typeId === work.id && (r.values[sf.id] || []).includes(rec.id) && r.values[stf.id] !== doneId);
        let next = null;
        if (body.to === 'next') {
          const end = rec.values[k('end')?.id] || rec.values[k('start')?.id] || null;
          next = Object.values(db.records).filter((r) => r.projectId === p.id && r.typeId === t.id && r.id !== rec.id && (!end || (r.values[k('start')?.id] || '') > end) && r.values[k('status')?.id] !== k('status')?.choices.at(-1)?.id)
            .sort((a, b) => String(a.values[k('start')?.id] || '').localeCompare(String(b.values[k('start')?.id] || '')))[0] || null;
          if (!next) {
            const s0 = rec.values[k('start')?.id], e0 = rec.values[k('end')?.id];
            const len = s0 && e0 ? Math.max(1, Math.round((Date.parse(e0) - Date.parse(s0)) / 864e5)) : 13;
            const day = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
            const start = e0 ? day(e0, 1) : new Date().toISOString().slice(0, 10);
            const num = Number(String(recName(p, rec)).match(/(\d+)\s*$/)?.[1]);
            next = newRecord(ws, p, t, auth, { [t.primary]: num ? String(recName(p, rec)).replace(/(\d+)\s*$/, String(num + 1)) : 'Next sprint', ...(k('start') ? { [k('start').id]: start } : {}), ...(k('end') ? { [k('end').id]: day(start, len) } : {}), ...(k('capacity') && rec.values[k('capacity').id] != null ? { [k('capacity').id]: rec.values[k('capacity').id] } : {}) }, null, { addChoices: false });
            recordNews(next, 'record.created', auth.member);
          }
        }
        for (const r of left) {
          const before = { ...r.values };
          applyValues(ws, p, work, r, { [sf.id]: next ? [next.id] : null }, { addChoices: false });
          logChanges(ws, p, work, r, before, auth.member);
          r.updatedAt = Date.now();
          recordNews(r, 'record.updated', auth.member);
        }
        if (k('status')) {
          const before = { ...rec.values };
          applyValues(ws, p, t, rec, { [k('status').id]: k('status').choices.at(-1)?.id }, { addChoices: false });
          logChanges(ws, p, t, rec, before, auth.member);
          recordNews(rec, 'record.updated', auth.member);
        }
        save();
        return send(res, 200, { moved: left.length, next: next ? publicRecord(next, viewOf(ws.id, auth.memberId)) : null });
      }
      if (m === 'PATCH' && !c) {
        const body = await readJson(req, 200_000);
        if (!mayEditJob(rec, auth, p, t)) return send(res, 403, { error: JOB_LOCKED });
        if (pricedWrite(ws.id, auth.memberId, p, t, body.values, rec)) return send(res, 403, PRICES_403);
        const held = holdDiscount(ws, auth, p, t, rec, body.values, req, body);
        if (held) return send(res, held.status, held.body);
        const before = { ...rec.values };
        try { applyValues(ws, p, t, rec, body.values, { addChoices: false, by: auth.member }); } catch (e) { rec.values = before; throw e; }
        if (quoteLocked(t, rec, before)) {
          rec.values = before;
          return send(res, 400, { error: 'The customer accepted this quote, so its lines can’t change. Make a new quote for the changes.' });
        }
        // A job can't move on past steps with open work (an owner or admin can, with body.override: the reason).
        const gate = stageGate?.(rec, before, auth, body.override);
        if (gate) { rec.values = before; return send(res, gate.status, { error: gate.error, steps: gate.steps, ...(gate.missing?.length ? { missing: gate.missing } : {}) }); }
        techAfter(ws, p, t, rec, before, auth);
        logChanges(ws, p, t, rec, before, auth.member);
        if (body.docId !== undefined) rec.docId = db.items[body.docId]?.wsId === ws.id && db.items[body.docId].type === 'text' && canSeeItem(auth, db.items[body.docId]) ? body.docId : null;
        rec.updatedAt = Date.now();
        recordNews(rec, 'record.updated', auth.member);
        return send(res, 200, publicRecord(rec, viewOf(ws.id, auth.memberId)));
      }
      if (m === 'DELETE' && !c) {
        if (!mayEditJob(rec, auth, p, t)) return send(res, 403, { error: JOB_LOCKED });
        const held = hold?.(ws, auth, 'deleteRecord', { summary: `Delete ${recName(p, rec)}`, target: { projectId: p.id, recordId: rec.id }, req: { method: 'DELETE', path: req.url, body: null } });
        if (held) return send(res, held.status, held.body);
        // To the 30-day trash, with undo (the team audit, 2026-11-28); deleted for good from there, or 30 days on.
        if (trashRecord) { trashRecord(ws, auth, rec); recordsChanged(rec.projectId); return send(res, 200, { ok: true, trashed: true }); }
        recordGone(rec, auth.member);
        return send(res, 200, { ok: true });
      }
      // Issues on a job (the owner, 2026-12-02): whoever sees the job reads them; whoever may tick its steps reports one.
      if (c === 'issues' && !d && m === 'GET') return isJobT(t) ? send(res, 200, [...(rec.issues || [])].reverse()) : send(res, 404, { error: 'Only jobs have issues.' });
      if (c === 'issues' && !d && m === 'POST') {
        if (!isJobT(t)) return send(res, 404, { error: 'Only jobs have issues.' });
        if (!mayEditJob(rec, auth, p, t) && !visitorsOf(rec.id)?.has(auth.memberId)) return send(res, 403, { error: 'Only the people on this job can report an issue.' });
        const body = await readJson(req, 20_000);
        if (!ISSUE_KINDS.includes(body.kind)) return send(res, 400, { error: 'Say what kind of issue it is.' });
        const text = cleanText(body.text, 1000);
        if (!text) return send(res, 400, { error: 'Write what’s wrong.' });
        if ((rec.issues || []).length >= 200) return send(res, 400, { error: 'A job holds 200 issues.' });
        const stepIds = new Map();
        for (const f of t.fields) if (f.type === 'checklist') for (const x of rec.values[f.id]?.items || []) stepIds.set(x.id, x.text);
        const steps = [...new Set((Array.isArray(body.steps) ? body.steps : []).map(String))].filter((x) => stepIds.has(x)).slice(0, 100);
        const photos = [...new Set((Array.isArray(body.photos) ? body.photos : []).map(String))].filter((x) => db.items[x]?.wsId === ws.id && db.items[x].type === 'file').slice(0, 10);
        for (const x of photos) db.items[x].pinned = true;
        const L = body.loc, loc = L && typeof L === 'object' && typeof L.lat === 'number' && typeof L.lng === 'number' && Number.isFinite(L.lat) && Number.isFinite(L.lng) ? { lat: L.lat, lng: L.lng, acc: typeof L.acc === 'number' && Number.isFinite(L.acc) ? L.acc : null } : null;
        const issue = {
          id: rid(6), n: newIssueNo(rec), kind: body.kind, text, steps, stop: body.stop === true, photos, at: Date.now(), by: auth.member, memberId: auth.memberId, loc,
          stage: 'open', assignee: null, assignedAt: null, assignedBy: null, resolvedAt: null, resolvedBy: null, resolveNote: '', dispo: null, dispoNote: '', dispoAt: null, dispoBy: null, links: {},
        };
        rec.issues = [...(rec.issues || []), issue];
        logTo(rec, { kind: 'issue', note: `reported issue #${issue.n}${issue.stop ? ' (stop work)' : ''}${steps.length ? ' · ' + steps.map((x) => stepIds.get(x)).join(', ') : ''}`, issueId: issue.id, by: auth.member, memberId: auth.memberId });
        rec.updatedAt = Date.now();
        recordNews(rec, 'record.updated', auth.member);
        return send(res, 200, { issue, record: publicRecord(rec, viewOf(ws.id, auth.memberId)) });
      }
      // Move an issue along (the owner, 2026-12-02): admins assign and dispo; the assignee (or an admin) resolves; the
      // reporter or an admin edits. Nothing moves backward, and a dispo'd issue is closed.
      if (c === 'issues' && d && m === 'PATCH') {
        if (!isJobT(t)) return send(res, 404, { error: 'Only jobs have issues.' });
        const issue = (rec.issues || []).find((x) => x.id === d);
        if (!issue) return send(res, 404, { error: 'That issue is gone.' });
        const body = await readJson(req, 20_000);
        const admin = ['owner', 'admin'].includes(auth.role);
        const now = Date.now();
        let note, changeNote;
        if (body.op === 'assign') {
          if (!admin) return send(res, 403, { error: 'Only owners and admins assign an issue.' });
          if (issue.stage !== 'open' && issue.stage !== 'assigned') return send(res, 409, { error: 'That issue is already ' + issue.stage + '.' });
          const who = typeof body.assignee === 'string' ? memberOf(ws.id, body.assignee) : null;
          if (!who || !seesRec(rec, who.id)) return send(res, 400, { error: 'Pick someone who can see this job.' });
          issue.stage = 'assigned'; issue.assignee = who.id; issue.assignedAt = now; issue.assignedBy = auth.member;
          note = `assigned issue #${issue.n} to ${who.name}`;
        } else if (body.op === 'resolve') {
          if (!admin && !(issue.stage === 'assigned' && issue.assignee === auth.memberId)) return send(res, 403, { error: 'Only whoever it’s assigned to, or an admin, resolves an issue.' });
          if (issue.stage !== 'open' && issue.stage !== 'assigned') return send(res, 409, { error: 'That issue is already ' + issue.stage + '.' });
          issue.stage = 'resolved'; issue.resolvedAt = now; issue.resolvedBy = auth.member; issue.resolveNote = cleanText(body.note, 1000);
          note = `resolved issue #${issue.n}${issue.resolveNote ? ': ' + issue.resolveNote : ''}`;
        } else if (body.op === 'dispo') {
          if (!admin) return send(res, 403, { error: 'Only owners and admins decide what happens to an issue.' });
          if (!ISSUE_DISPOS.includes(body.dispo)) return send(res, 400, { error: 'Pick what was done about it.' });
          const dn = cleanText(body.note, 1000);
          if (!dn) return send(res, 400, { error: 'Write what was decided.' });
          if (issue.stage === 'dispod') return send(res, 409, { error: 'That issue is already closed.' });
          if (!issue.resolvedAt) { issue.resolvedAt = now; issue.resolvedBy = auth.member; }
          issue.stage = 'dispod'; issue.dispo = body.dispo; issue.dispoNote = dn; issue.dispoAt = now; issue.dispoBy = auth.member;
          note = `closed issue #${issue.n} as ${body.dispo.replace(/_/g, ' ')}: ${dn}`;
          // A change order puts the extra work on the job's quote as a line, qty 1, price 0 (the owner fills the price in).
          // A quote that's been sent or answered is made new first; if that can't be (an invoice), the dispo still stands.
          if (body.dispo === 'change_order') {
            const items = t.fields.find((x) => x.type === 'items');
            let why = items ? null : 'This job has no price lines, so add the extra work by hand.';
            let fresh = false;
            const INVOICED = 'This job has an invoice, so add the extra work to the invoice.';
            if (items && Object.values(db.invoices || {}).some((i) => i.recordId === rec.id && i.status !== 'void')) why = INVOICED;
            else if (items && (rec.share || rec.answer)) {
              const out = jobHooks.requote ? jobHooks.requote(ws, rec, auth) : { error: 'A new quote can’t be made right now.' };
              if (out.error) why = out.status === 409 && /invoice/i.test(out.error) ? INVOICED : out.error;
              else fresh = true;
            }
            if (items && !why && ((rec.values[items.id] && rec.values[items.id].rows) || []).length >= 200) why = 'The quote holds 200 lines, so add the extra work by hand.';
            if (items && !why) {
              const cur = rec.values[items.id] && typeof rec.values[items.id] === 'object' ? rec.values[items.id] : { rows: [] };
              const rowId = rid(6);
              // The line goes in as it's kept (cents), so the quote's tax, discount and deposit stay as they were.
              rec.values[items.id] = { ...cur, rows: [...(cur.rows || []), { id: rowId, desc: 'Extra work: ' + cleanText(issue.text, 480), qty: 1, unit: '', price: 0 }] };
              issue.links = { ...(issue.links || {}), quoteLineId: rowId, ...(fresh ? { quoteId: rec.id } : {}) };
              note += ' (added to the quote)';
            }
            if (why) changeNote = why;
          }
        } else if (body.op === 'edit') {
          if (!admin && issue.memberId !== auth.memberId) return send(res, 403, { error: 'Only whoever reported it, or an admin, edits an issue.' });
          if (issue.stage === 'dispod') return send(res, 409, { error: 'That issue is closed.' });
          const next = {};
          if (body.kind !== undefined) { if (!ISSUE_KINDS.includes(body.kind)) return send(res, 400, { error: 'Say what kind of issue it is.' }); next.kind = body.kind; }
          if (body.text !== undefined) { next.text = cleanText(body.text, 1000); if (!next.text) return send(res, 400, { error: 'Write what’s wrong.' }); }
          if (body.steps !== undefined) {
            const ids = new Set();
            for (const f of t.fields) if (f.type === 'checklist') for (const x of rec.values[f.id]?.items || []) ids.add(x.id);
            next.steps = [...new Set((Array.isArray(body.steps) ? body.steps : []).map(String))].filter((x) => ids.has(x)).slice(0, 100);
          }
          if (body.photos !== undefined) { next.photos = [...new Set((Array.isArray(body.photos) ? body.photos : []).map(String))].filter((x) => db.items[x]?.wsId === ws.id && db.items[x].type === 'file').slice(0, 10); for (const x of next.photos) db.items[x].pinned = true; }
          Object.assign(issue, next);
          note = `edited issue #${issue.n}`;
        } else return send(res, 400, { error: 'Assign, resolve, dispo or edit.' });
        logTo(rec, { kind: 'issue', note, issueId: issue.id, by: auth.member, memberId: auth.memberId });
        rec.updatedAt = now;
        recordNews(rec, 'record.updated', auth.member);
        return send(res, 200, { issue, record: publicRecord(rec, viewOf(ws.id, auth.memberId)), ...(changeNote ? { note: changeNote } : {}) });
      }
      if (c === 'log' && m === 'GET') return send(res, 200, logFor(rec, auth.memberId));
      // Logging a call, email, meeting or note on the record; a follow-up date makes a task.
      if (c === 'log' && m === 'POST') {
        const body = await readJson(req, 20_000);
        const kind = ACTS.includes(body.kind) ? body.kind : 'note';
        const note = cleanText(body.note, 4000);
        const outcome = kind === 'call' && OUTCOMES.includes(body.outcome) ? body.outcome : null;
        if (!note && !outcome) return send(res, 400, { error: 'Write what happened.' });
        const e = recordActivity(rec.id, { kind, outcome, note, by: auth.member, memberId: auth.memberId });
        if (isDay(body.followUp) && makeTask) {
          const task = makeTask(ws, auth, { text: `Follow up with ${recName(p, rec)}${outcome ? ` (${outcome.toLowerCase()})` : ''}`, due: body.followUp, recordId: rec.id });
          if (task) e.taskId = task.id;
        }
        save();
        return send(res, 200, logFor(rec, auth.memberId));
      }
      if (c === 'log' && m === 'DELETE' && d) {
        const e = logFor(rec, auth.memberId).find((x) => x.id === d);
        if (!e || !ACTS.includes(e.kind) || (e.memberId !== auth.memberId && !['owner', 'admin'].includes(auth.role))) return send(res, 403, { error: 'You can only remove calls and notes you logged.' });
        rec.log = rec.log.filter((x) => x !== e);
        save();
        logNews(rec);
        return send(res, 200, logFor(rec, auth.memberId));
      }
      // Sending a quote: a link of its own for the customer. Making it marks a draft as sent.
      if (c === 'share' && t.fields.some((f) => f.type === 'items')) {
        if (!seesPrices(ws.id, auth.memberId)) return send(res, 403, { error: 'Only owners and admins send quotes.' });
        // A job on a Job Flow run: the run owns its stage, and a flow with a Quote step keeps sending it for owners
        // and admins (docs/jobflows/PHASE2.md §2.3).
        const jq = jobQuote(rec);
        if (jq?.quoteStep && !['owner', 'admin'].includes(auth.role)) return send(res, 403, { error: 'Only owners and admins send this job’s quote.' });
        if (m === 'POST') {
          const body = await readJson(req, 10_000);
          shareRecord(rec, auth, body.hours, p, t);
        } else if (m === 'DELETE') rec.share = null;
        else return send(res, 405, { error: 'Method not allowed' });
        rec.updatedAt = Date.now();
        recordNews(rec, 'record.updated', auth.member);
        return send(res, 200, publicRecord(rec, viewOf(ws.id, auth.memberId)));
      }
      return send(res, 405, { error: 'Method not allowed' });
    }
    // API keys and webhooks: team owners only.
    if (a === 'integrations') {
      if (!['owner', 'admin'].includes(auth.role)) return send(res, 403, { error: 'Only team owners and admins manage integrations.' });
      if (b === 'keys') {
        if (m === 'GET' && !c) return send(res, 200, Object.values(db.apiKeys).filter((k) => k.wsId === ws.id).map(publicKey));
        if (m === 'POST' && !c) {
          const body = await readJson(req, 10_000);
          const token = 'col_' + crypto.randomBytes(24).toString('base64url');
          const k = { id: rid(), wsId: ws.id, name: cleanText(body.name, 60) || 'API key', hash: sha(token), prefix: token.slice(0, 10), write: body.write !== false, memberId: auth.memberId, by: auth.member, createdAt: Date.now(), lastUsedAt: null };
          db.apiKeys[k.id] = k;
          save();
          // The only time the key itself is shown.
          return send(res, 200, { ...publicKey(k), token });
        }
        const k = c && db.apiKeys[c];
        if (!k || k.wsId !== ws.id) return send(res, 404, { error: 'That key is gone.' });
        if (m === 'DELETE') {
          delete db.apiKeys[k.id];
          // The webhooks it subscribed stop too (as when its maker leaves): an app whose key is gone hears nothing more.
          for (const h of Object.values(db.webhooks)) if (h.wsId === ws.id && h.keyId === k.id) delete db.webhooks[h.id];
          save();
          return send(res, 200, { ok: true });
        }
        return send(res, 405, { error: 'Method not allowed' });
      }
      if (b === 'webhooks') {
        if (m === 'GET' && !c) return send(res, 200, Object.values(db.webhooks).filter((h) => h.wsId === ws.id).map(publicHook));
        if (m === 'POST' && !c) {
          const h = await makeHook(ws, await readJson(req, 10_000), auth.member);
          return send(res, 200, { ...publicHook(h), secret: h.secret });
        }
        const h = c && db.webhooks[c];
        if (!h || h.wsId !== ws.id) return send(res, 404, { error: 'That webhook is gone.' });
        if (m === 'POST' && d === 'test') {
          deliver(h, { id: 'evt_' + rid(), type: 'ping', created_at: new Date().toISOString(), data: { message: 'Hello from Kloomie' } });
          return send(res, 200, { ok: true });
        }
        if (m === 'PATCH' && !d) {
          const body = await readJson(req, 10_000);
          if (body.active !== undefined) { h.active = !!body.active; if (h.active) h.failures = 0; }
          if (body.url !== undefined) h.url = await hookUrl(body.url);
          if (Array.isArray(body.events)) h.events = hookEvents(body.events, h.projectId);
          save();
          return send(res, 200, publicHook(h));
        }
        if (m === 'DELETE' && !d) {
          delete db.webhooks[h.id];
          save();
          return send(res, 200, { ok: true });
        }
        return send(res, 405, { error: 'Method not allowed' });
      }
    }
    return null;
  }

  // ---------- quotes: the page a customer opens from the link, to accept or decline ----------
  // It works on any list with line items; it finds its other parts by key: status, issued, valid_until, terms,
  // client, accepted_by, accepted_on (the Bids & Quotes template has them all).
  const today = (wsId) => teamDay(wsId);
  const statusField = (t) => { const f = fieldOf(t, 'status'); return f?.type === 'select' ? f : null; };
  // A job on a Job Flow run keeps its quote's state on the record (the answer, the link), never in its stage, which
  // the run owns; anything else reads its status field.
  // The deposit on accepting a quote, in cents: the quote's own, else the team's; a percent of the total (with the
  // add-ons taken) or an amount (no more than the total). 0 for none.
  function depositAmount(rec, t) {
    const f = t?.fields.find((x) => x.type === 'items');
    const v = f && rec.values[f.id];
    if (!v?.rows?.length) return 0;
    const d = v.deposit || (docsOf ? docsOf(db.workspaces[rec.wsId]).deposit : null);
    if (!d || d.none) return 0;
    const total = itemsTotals(v).total;
    if (total <= 0) return 0;
    return d.type === 'percent' ? Math.round((total * d.value) / 100) : Math.min(total, d.value);
  }
  // A trade job is its own quote too (the team audit, 2026-11-28, step 3): its quote's state is kept on the job the same
  // way, and its stage only moves forward to the trade's own Quoted and Approved (quoteMove), never to new choices.
  const onRecord = (t, rec) => !!jobQuote(rec)?.onRun || !!t?.trade;
  // Sent: to Quoted; accepted: to Approved. Only when the list has that stage, and only forward.
  function quoteMove(t, rec, label) {
    if (!t?.trade || jobQuote(rec)?.onRun) return;
    const f = statusField(t);
    const to = f?.choices.find((c) => c.label.toLowerCase() === label.toLowerCase());
    if (!to) return;
    const at = f.choices.findIndex((c) => c.id === rec.values[f.id]);
    if (at >= f.choices.indexOf(to)) return;
    rec.values[f.id] = to.id;
  }
  const quoteStatus = (t, rec) => {
    if (onRecord(t, rec)) return rec.answer?.act === 'accept' ? 'accepted' : rec.answer?.act === 'decline' ? 'declined' : rec.share?.viewedAt ? 'viewed' : rec.share ? 'sent' : 'draft';
    const f = statusField(t); return f ? (f.choices.find((c) => c.id === rec.values[f.id])?.label || '').toLowerCase() : '';
  };
  function setStatus(p, t, rec, label) {
    const f = statusField(t);
    if (!f) return;
    rec.values[f.id] = choiceFor(f, label, true);
  }
  // Sending a quote: the record's own link (a token kept across sends), marked sent. Used by the share route and Job
  // Flows' Send the quote.
  function shareRecord(rec, auth, hoursIn = null, p = db.projects[rec.projectId], t = p && typeOf(p, rec.typeId)) {
    const hours = Number(hoursIn) > 0 ? Math.min(Number(hoursIn), 24 * 365) : null;
    rec.share = { token: rec.share?.token || crypto.randomBytes(18).toString('base64url'), createdAt: Date.now(), expiresAt: hours ? Date.now() + hours * 3600_000 : null, by: auth.member };
    const st = quoteStatus(t, rec);
    if (!onRecord(t, rec) && (!st || st === 'draft')) setStatus(p, t, rec, 'Sent');
    quoteMove(t, rec, 'Quoted');
    logTo(rec, { kind: 'quote', what: 'sent', by: auth.member });
    const issued = fieldOf(t, 'issued');
    if (issued?.type === 'date' && !rec.values[issued.id]) rec.values[issued.id] = today(rec.wsId);
    // A job quote, first sent: its number, dates and look are kept on it (PHASE3B.md §3), so settings changed later
    // don't change it under the customer. A New quote clears this and takes a fresh one.
    if (jobQuote(rec)?.onRun && !rec.quoteLook && docsOf) {
      const ws = db.workspaces[rec.wsId];
      const d = docsOf(ws);
      ws.quoteSeq = (ws.quoteSeq || 1000) + 1;
      const on = today(rec.wsId);
      rec.quoteLook = { number: `Q-${ws.quoteSeq}`, issued: on, validUntil: d.validDays ? new Date(Date.parse(on + 'T12:00:00Z') + d.validDays * 864e5).toISOString().slice(0, 10) : null, business: { ...d.business }, signature: d.signature ? { id: d.signature.id, name: d.signature.name, title: d.signature.title || '' } : null, terms: d.terms, footer: d.footer, showPrices: d.showPrices, accept: d.accept, showClientContact: d.showClientContact };
    }
    rec.updatedAt = Date.now();
    return rec;
  }
  // How a quote looks: a job quote's own snapshot, or (any other quote) the team's settings now.
  const lookOf = (rec) => rec.quoteLook || (docsOf ? { ...docsOf(db.workspaces[rec.wsId]), number: null, issued: null, validUntil: null, signature: docsOf(db.workspaces[rec.wsId]).signature } : { showPrices: true, accept: 'type' });
  const quoteFor = (token) => {
    const rec = token && Object.values(db.records).find((r) => r.share?.token === token);
    if (!rec || (rec.share.expiresAt && rec.share.expiresAt < Date.now()) || offline(rec.wsId)) return null;
    const p = db.projects[rec.projectId];
    const t = p && typeOf(p, rec.typeId);
    return p && t && db.workspaces[rec.wsId] ? { rec, p, t, ws: db.workspaces[rec.wsId] } : null;
  };
  const money = (c) => (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  const day = (d) => (d ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');
  async function readForm(req, max = 20_000) {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > max) return { tooBig: true };
    }
    return Object.fromEntries(new URLSearchParams(body));
  }
  async function quotePage(req, res, url) {
    const [, token, act] = url.pathname.split('/').filter(Boolean);
    const q = quoteFor(token);
    const head = { 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' };
    for (const [k, v] of Object.entries(head)) res.setHeader(k, v);
    if (!q) return quoteHtml(res, 404, null, '<h1>Quote not available</h1><p class="muted">This link has expired or was turned off. Contact whoever sent it.</p>');
    const { rec, p, t, ws } = q;
    // A photo on the quote: only one of the job's, only while the quote is set to show them, only through its link.
    if (act === 'photo') {
      const id = url.pathname.split('/')[4];
      const it = id && quotePhotos(rec, t).find((x) => x.id === id);
      return it && quoteFile && req.method === 'GET' ? quoteFile(req, res, it) : quoteHtml(res, 404, null, '<h1>Not found</h1>');
    }
    const status = quoteStatus(t, rec);
    const valid = fieldOf(t, 'valid_until');
    const look = lookOf(rec);
    const until = rec.quoteLook ? rec.quoteLook.validUntil : valid && rec.values[valid.id];
    const expired = !!until && until < today(rec.wsId) && !['accepted', 'declined'].includes(status);
    // The quote as a PDF, in the team's quote template (Money → Brand & look).
    if (req.method === 'GET' && act === 'pdf' && quotePdf) { const { data, photos } = quoteDoc(q, token); return quotePdf(res, ws, data, photos, rec.id); }
    // The customer's drawn signature, once accepted (served from here, never from outside).
    if (req.method === 'GET' && act === 'signature') {
      const png = rec.answer?.method === 'drawn' && rec.answer.signature && Buffer.from(String(rec.answer.signature).split(',')[1] || '', 'base64');
      if (!png?.length) return quoteHtml(res, 404, null, '<h1>Not found</h1>');
      res.writeHead(200, { 'Content-Type': 'image/png', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
      return res.end(png);
    }
    // An answer, once: accepted (with the name they typed) or declined (with why, if they say).
    if (req.method === 'POST' && (act === 'accept' || act === 'decline')) {
      const form = await readForm(req, 300_000);
      if (form.tooBig) return quoteHtml(res, 413, db.workspaces[rec.wsId], `<h1>That signature is too big</h1><p><a href="/q/${token}">Go back and sign again</a></p>`);
      const name = cleanText(form.name, 120);
      const itemsF = t.fields.find((f) => f.type === 'items');
      const shown = itemsF ? rec.values[itemsF.id] || { rows: [] } : null;
      if (act === 'accept' && itemsF && form.v !== linesKey(shown)) {
        return quoteHtml(res, 409, db.workspaces[rec.wsId], `<h1>This quote changed</h1><p class="muted">It was updated after you opened it, so please look at it again before accepting.</p><p><a href="/q/${token}">See the quote as it is now</a></p>`);
      }
      if (expired && act === 'accept') return quoteHtml(res, 409, db.workspaces[rec.wsId], `<h1>This quote has expired</h1><p class="muted">Contact us for an updated one.</p><p><a href="/q/${token}">See the quote</a></p>`);
      // How the customer accepts (PHASE3B.md §3): type mode needs the typed name; draw mode needs a real drawing (the
      // name is optional). Both still need the lines they saw (G3, above).
      const drawn = act === 'accept' && look.accept === 'draw' ? inkedPng(form.sig) : null;
      if (act === 'accept' && look.accept === 'draw' && !drawn) return quoteHtml(res, 400, db.workspaces[rec.wsId], `<h1>Please sign in the box</h1><p class="muted">Draw your signature to accept the quote.</p><p><a href="/q/${token}">Go back</a></p>`);
      if (act === 'accept' && look.accept !== 'draw' && !name) return quoteHtml(res, 400, db.workspaces[rec.wsId], `<h1>Please type your name</h1><p class="muted">Type your full name to accept the quote.</p><p><a href="/q/${token}">Go back</a></p>`);
      let depositGo = null;
      if (!['accepted', 'declined'].includes(status) && !(rec.answer && onRecord(t, rec)) && !expired) {
        // The add-ons the customer ticked are taken; the rest aren't (only on accepting).
        if (act === 'accept') { const itf = t.fields.find((x) => x.type === 'items'); for (const row of (itf && rec.values[itf.id]?.rows) || []) if (row.optional) row.on = form['opt_' + row.id] === '1' || undefined; }
        if (!onRecord(t, rec)) setStatus(p, t, rec, act === 'accept' ? 'Accepted' : 'Declined');
        else if (act === 'accept') quoteMove(t, rec, 'Approved');
        const by = fieldOf(t, 'accepted_by');
        const on = fieldOf(t, 'accepted_on');
        if (by?.type === 'text') rec.values[by.id] = act === 'accept' ? name : `Declined${name ? ' by ' + name : ''}${form.reason ? ': ' + cleanText(form.reason, 500) : ''}`;
        if (on?.type === 'date') rec.values[on.id] = today(rec.wsId);
        rec.answer = { act, name, reason: cleanText(form.reason, 500), at: Date.now(), ...(act === 'accept' ? { method: drawn ? 'drawn' : 'typed', ...(drawn ? { signature: 'data:image/png;base64,' + drawn.toString('base64') } : {}) } : {}), ...(act === 'accept' && shown ? { lines: JSON.parse(JSON.stringify(shown)), total: itemsTotals(shown).total } : {}) };
        logTo(rec, { kind: 'quote', what: act === 'accept' ? 'accepted' : 'declined', by: name || 'The customer', note: rec.answer.reason || '' });
        rec.updatedAt = Date.now();
        const items = t.fields.find((f) => f.type === 'items');
        broadcast(rec.wsId, { type: 'quote:answer', projectId: p.id, recordId: rec.id, act, name: name || 'The customer', title: quoteTitle(t, rec), priced: { total: items ? itemsTotals(rec.values[items.id]).total : 0 } });
        recordNews(rec, 'record.updated', name ? `${name} (customer)` : 'Customer');
        // The deposit (the admins' settings, or this quote's): its invoice, made and sent now; "pay" goes to it.
        if (act === 'accept' && depositMake) {
          const amt = depositAmount(rec, t);
          if (amt > 0) { try { const dinv = depositMake(rec, t, amt); if (dinv?.token) { rec.answer.depositInvoiceId = dinv.id; if (docsOf && docsOf(db.workspaces[rec.wsId]).depositAfter === 'pay') depositGo = `/i/${dinv.token}`; } } catch (e) { console.error('Deposit invoice failed:', e.message); } }
        }
        try { onEvent?.(rec, act === 'accept' ? 'quote.accepted' : 'quote.declined', name || 'The customer', { amount: rec.answer.total }); } catch (e) { console.error('Automation event failed:', e.message); }
      }
      res.writeHead(303, { Location: depositGo || `/q/${token}` });
      return res.end();
    }
    if (act) return quoteHtml(res, 404, null, '<h1>Not found</h1>');
    // Opening it marks a sent quote viewed.
    // A job on a Job Flow run: the view is kept on the link (rec.share.viewedAt), never in the job's stage, which the
    // run owns (PHASE2.md §3).
    if (onRecord(t, rec) && !rec.answer && !rec.share.viewedAt) {
      rec.share.viewedAt = Date.now();
      logTo(rec, { kind: 'quote', what: 'viewed', by: 'The customer' });
      rec.updatedAt = Date.now();
      recordNews(rec, 'record.updated', 'Customer');
    } else if (status === 'sent' && !onRecord(t, rec)) {
      setStatus(p, t, rec, 'Viewed');
      logTo(rec, { kind: 'quote', what: 'viewed', by: 'The customer' });
      rec.updatedAt = Date.now();
      recordNews(rec, 'record.updated', 'Customer');
    }
    const hasOpts = (() => { const f = t.fields.find((x) => x.type === 'items'); return !!(f && rec.values[f.id]?.rows?.some((x) => x.optional)); })();
    const nonce = (look.accept === 'draw' || hasOpts) && !['accepted', 'declined'].includes(status) && !expired && !rec.answer ? crypto.randomBytes(16).toString('base64') : null;
    return quoteHtml(res, 200, ws, quoteBody(q, token, expired, nonce), nonce);
  }
  // A fingerprint of a quote's lines: the customer accepts exactly what they saw, or not at all.
  const linesKey = (data) => crypto.createHash('sha256').update(JSON.stringify(data || { rows: [] })).digest('hex').slice(0, 24);
  // An accepted quote's lines don't change after the customer said yes (make a new quote instead).
  const quoteLocked = (t, rec, before) => {
    const items = t.fields.find((f) => f.type === 'items');
    return !!(items && rec.answer?.act === 'accept' && JSON.stringify(before[items.id] ?? null) !== JSON.stringify(rec.values[items.id] ?? null));
  };
  const quoteTitle = (t, rec) => {
    const num = t.fields.find((f) => f.type === 'autonumber');
    return [num && rec.values[num.id], rec.values[t.primary]].filter(Boolean).join(' · ') || t.singular || 'Quote';
  };
  // The job's pictures for its quote (its file fields' images, up to 12), when its price lines say to show them.
  function quotePhotos(rec, t) {
    const items = t.fields.find((f) => f.type === 'items');
    if (!items || !rec.values[items.id]?.photos) return [];
    const ids = t.fields.filter((f) => f.type === 'files').flatMap((f) => rec.values[f.id] || []);
    return [...new Set(ids)].map((id) => db.items[id]).filter((it) => it && it.wsId === rec.wsId && it.type === 'file' && /^image\//.test(it.mime || '')).slice(0, 12);
  }
  // The client: a job's contact, or (Bids & Quotes) the linked client record.
  function quoteTo({ rec, p, t }, look) {
    const cfield = t.fields.find((f) => f.type === 'contact' && rec.values[f.id]);
    const contact = cfield && db.contacts?.[rec.values[cfield.id]];
    if (contact) return { name: contact.name || '', lines: [contact.address, [contact.city, contact.state].filter(Boolean).join(', '), ...(look.showClientContact ? [contact.email, contact.phone] : [])].filter(Boolean) };
    const cf = fieldOf(t, 'client');
    const client = cf?.type === 'link' && rec.values[cf.id]?.[0] && db.records[rec.values[cf.id][0]];
    const ct = client && typeOf(p, client.typeId);
    const cv = (key) => { const f = ct && fieldOf(ct, key); return f && client.values[f.id] != null ? String(client.values[f.id]) : ''; };
    return client ? { name: cv('name') || cv(ct.fields.find((f) => f.id === ct.primary)?.key), lines: [cv('contact'), cv('address'), ...(look.showClientContact ? [cv('email'), cv('phone')] : [])].filter(Boolean) } : null;
  }
  // A quote as a document to lay out (client/doclayout.js), as it was sent: its lines (add-ons it took, or all of them
  // marked "optional" while it's open), totals, terms, the look it was sent with, and its photos (by its link).
  function quoteDoc(q, token, forPage = false) {
    const { rec, t } = q;
    const v = (key) => { const f = fieldOf(t, key); return f ? rec.values[f.id] : undefined; };
    const items = t.fields.find((f) => f.type === 'items');
    const data = items ? rec.values[items.id] || { rows: [] } : { rows: [] };
    const tot = itemsTotals(data);
    const look = lookOf(rec);
    const job = !!rec.quoteLook;
    const depAmt = !rec.answer && !['accepted', 'declined'].includes(quoteStatus(t, rec)) ? depositAmount(rec, t) : 0;
    const answered = !!rec.answer || ['accepted', 'declined'].includes(quoteStatus(t, rec));
    // On the customer's page the add-ons are ticked below the sheet, so an open quote's sheet leaves them out.
    const rows = data.rows.filter((r) => !r.optional || r.on || (!answered && !forPage)).map((r) => ({ desc: r.optional && !r.on ? `${r.desc} (optional)` : r.desc, qty: r.qty, unit: r.unit || '', price: r.price, amount: Math.round((r.qty || 0) * (r.price || 0)) }));
    const photos = quotePhotos(rec, t);
    return {
      data: {
        number: look.number || '', title: quoteTitle(t, rec), issued: job ? look.issued : v('issued'), validUntil: job ? look.validUntil : v('valid_until'),
        to: quoteTo(q, look), rows, showPrices: look.showPrices !== false, totals: { subtotal: tot.subtotal, discount: tot.discount, tax: tot.tax, total: tot.total, taxRate: data.taxRate || 0, ...(depAmt && !forPage ? { deposit: depAmt } : {}) },
        terms: v('terms') || look.terms || '', ...(look.business ? { business: { ...look.business, name: look.business.name || q.ws.name } } : {}),
        signature: look.signature ? { url: `/brand/${look.signature.id}`, name: look.signature.name, title: look.signature.title || '' } : null,
        photos: photos.filter((it) => /^image\/(png|jpeg)$/.test(it.mime || '')).map((it) => `/q/${token}/photo/${it.id}`),
      },
      photos: new Map(photos.map((it) => [`/q/${token}/photo/${it.id}`, it])),
    };
  }
  function quoteBody({ rec, p, t, ws }, token, expired, nonce = null) {
    const v = (key) => { const f = fieldOf(t, key); return f ? rec.values[f.id] : undefined; };
    const items = t.fields.find((f) => f.type === 'items');
    const data = items ? rec.values[items.id] || { rows: [] } : { rows: [] };
    const tot = itemsTotals(data);
    const look = lookOf(rec);
    const job = !!rec.quoteLook;
    const to = quoteTo({ rec, p, t }, look);
    const status = quoteStatus(t, rec);
    const brand = brandOf(ws);
    const prices = look.showPrices !== false;
    // Add-ons (optional lines): a box each while it's open, and only the ones taken once it's answered.
    const open = !rec.answer && !['accepted', 'declined'].includes(status) && !expired;
    const plain = data.rows.filter((r) => !r.optional || r.on);
    const addOns = open ? data.rows.filter((r) => r.optional) : [];
    const lines = plain.filter((r) => !(open && r.optional)).map((r) => `<tr><td>${escHtml(r.desc)}</td><td class="n">${escHtml(String(r.qty))}${r.unit ? ' ' + escHtml(r.unit) : ''}</td>${prices ? `<td class="n">${money(r.price)}</td><td class="n">${money(Math.round(r.qty * r.price))}</td>` : ''}</tr>`).join('');
    const depAmt = open ? depositAmount(rec, t) : 0;
    const depInv = !open && rec.answer?.act === 'accept' ? depositOf?.(rec) : null;
    const depositLine = depAmt ? `<p class="deposit">A deposit of ${money(depAmt)} is due on accepting${addOns.length ? ' (worked out on what you accept, with the add-ons you tick)' : ''}.</p>` : '';
    const depositLink = depInv?.url ? `<p class="deposit"><a class="pay" href="${escHtml(depInv.url)}">Pay the ${money(depInv.total)} deposit</a>${depInv.paid ? ' · paid, thank you' : ''}</p>` : '';
    const addOnRows = addOns.length ? `<tr class="opt-h"><td colspan="${prices ? 4 : 2}"><b>Add if you like</b></td></tr>` + addOns.map((r) => `<tr class="opt"><td><label><input type="checkbox" name="opt_${escHtml(r.id)}" value="1" form="acc" data-add="${Math.round(r.qty * r.price)}"> ${escHtml(r.desc)}</label></td><td class="n">${escHtml(String(r.qty))}${r.unit ? ' ' + escHtml(r.unit) : ''}</td>${prices ? `<td class="n">${money(r.price)}</td><td class="n">+ ${money(Math.round(r.qty * r.price))}</td>` : ''}</tr>`).join('') : '';
    // The button's total follows the boxes (the page's own script; without it the total is the one before add-ons).
    const optScript = addOns.length && nonce ? `<script nonce="${nonce}">(()=>{const b=document.querySelector('form#acc button[type=submit]');if(!b)return;const base=${tot.total};const f=(c)=>'$'+(c/100).toLocaleString('en-US',{minimumFractionDigits:c%100?2:0,maximumFractionDigits:2});const go=()=>{let n=base;document.querySelectorAll('input[form=acc][data-add]').forEach((x)=>{if(x.checked)n+=Number(x.dataset.add)||0;});b.textContent='Accept quote · '+f(n);};document.querySelectorAll('input[form=acc][data-add]').forEach((x)=>x.addEventListener('change',go));})();</script>` : '';
    const a = rec.answer;
    const acceptedBy = a?.act === 'accept'
      ? `<div class="done ok">✓ Accepted by ${escHtml(a.name || (a.method === 'drawn' ? 'signature' : 'the customer'))} (${a.method === 'drawn' ? 'signed by drawing' : 'typed name'}) on ${new Date(a.at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}. Thank you!${a.method === 'drawn' ? `<div class="sig"><small>Accepted by</small><img src="/q/${token}/signature" alt="Signature"></div>` : ''}</div>`
      : `<div class="done ok">✓ Accepted${v('accepted_by') ? ' by ' + escHtml(v('accepted_by')) : ''}${v('accepted_on') ? ' on ' + day(v('accepted_on')) : ''}. Thank you!</div>`;
    const draw = look.accept === 'draw';
    const form = draw
      ? `<form class="accept" id="acc" method="post" action="/q/${token}/accept"><input type="hidden" name="v" value="${linesKey(data)}"><input type="hidden" name="sig" value="">
          <label>Sign here to accept this quote</label><canvas class="pad" width="600" height="180"></canvas>
          <label>Your name (optional)<input name="name" maxlength="120" autocomplete="name"></label>
          <button type="submit">Accept quote · ${money(tot.total)}</button><button type="button" class="ghost" data-clear>Clear the signature</button></form>
          <script nonce="${nonce}">(()=>{const c=document.querySelector('canvas.pad'),x=c.getContext('2d'),f=c.closest('form');let on=false,inked=false;x.lineWidth=2.5;x.lineCap='round';x.strokeStyle='#111';const at=(e)=>{const r=c.getBoundingClientRect();return[(e.clientX-r.left)*c.width/r.width,(e.clientY-r.top)*c.height/r.height]};c.addEventListener('pointerdown',(e)=>{on=true;const[p,q]=at(e);x.beginPath();x.moveTo(p,q)});c.addEventListener('pointermove',(e)=>{if(!on)return;const[p,q]=at(e);x.lineTo(p,q);x.stroke();inked=true});addEventListener('pointerup',()=>{on=false});f.querySelector('[data-clear]').addEventListener('click',()=>{x.clearRect(0,0,c.width,c.height);inked=false});f.addEventListener('submit',(e)=>{if(!inked){e.preventDefault();alert('Please sign in the box.');return}f.sig.value=c.toDataURL('image/png')})})();</script>`
      : `<form class="accept" id="acc" method="post" action="/q/${token}/accept"><input type="hidden" name="v" value="${linesKey(data)}"><label>Type your full name to accept this quote<input name="name" required maxlength="120" autocomplete="name"></label><button>Accept quote · ${money(tot.total)}</button></form>`;
    const answer = status === 'accepted' ? acceptedBy
      : status === 'declined' ? '<div class="done">This quote was declined. Thanks for letting us know.</div>'
      : expired ? `<div class="done">This quote expired on ${day(rec.quoteLook ? rec.quoteLook.validUntil : v('valid_until'))}. Contact us for an updated one.</div>`
      : `${form}
         <details class="decline"><summary>Decline</summary><form method="post" action="/q/${token}/decline"><label>Your name<input name="name" maxlength="120" autocomplete="name"></label><label>Anything we should know? (optional)<textarea name="reason" rows="3" maxlength="500"></textarea></label><button class="ghost">Decline quote</button></form></details>`;
    const issued = job ? look.issued : v('issued');
    const validUntil = job ? look.validUntil : v('valid_until');
    const terms = v('terms') || look.terms || '';
    const sig = look.signature;
    const pdfLink = quotePdf ? `<p class="pdf" style="text-align:center;margin-top:18px;font-size:14px"><a href="/q/${token}/pdf" target="_blank" rel="noopener">Download as PDF</a></p>` : '';
    // In the team's template (Money → Brand & look), when they picked one: the page as it prints, then what the
    // customer does (add-ons to tick, the deposit, accept or decline).
    const sheet = quoteSheet?.(ws, quoteDoc({ rec, p, t, ws }, token, true).data, rec.id);
    if (sheet) return `${sheet}${addOnRows ? `<table class="addons"><tbody>${addOnRows}</tbody></table>` : ''}${depositLine}${answer}${depositLink}${optScript}${look.footer ? `<p class="foot">${escHtml(look.footer)}</p>` : ''}${pdfLink}${proofLine(ws)}`;
    return `<header>${brand.logo ? `<img class="brand" src="${logoUrl(brand.logo)}" alt="">` : ''}<div><b>${escHtml(ws.name)}</b></div></header>
      ${bizHtml(look.business, escHtml)}
      <h1>${escHtml([look.number, quoteTitle(t, rec)].filter(Boolean).join(' · '))}</h1>
      <div class="meta">${issued ? `<span>Issued ${day(issued)}</span>` : ''}${validUntil ? `<span>Valid until ${day(validUntil)}</span>` : ''}</div>
      ${to ? `<div class="to"><small>Prepared for</small><b>${escHtml(to.name)}</b>${to.lines.map((x) => `<div>${escHtml(x)}</div>`).join('')}</div>` : ''}
      <table><thead><tr><th>Description</th><th class="n">Qty</th>${prices ? '<th class="n">Price</th><th class="n">Amount</th>' : ''}</tr></thead><tbody>${lines || `<tr><td colspan="${prices ? 4 : 2}" class="muted">No items yet.</td></tr>`}${addOnRows}</tbody></table>
      <div class="sums">${prices ? `<div><span>Subtotal</span><span>${money(tot.subtotal)}</span></div>${tot.discount ? `<div><span>Discount${data.discount?.type === 'percent' ? ` (${data.discount.value}%)` : ''}</span><span>−${money(tot.discount)}</span></div>` : ''}${data.taxRate ? `<div><span>Tax (${data.taxRate}%)</span><span>${money(tot.tax)}</span></div>` : ''}` : ''}<div class="total"><span>Total</span><span>${money(tot.total)}</span></div></div>
      ${terms ? `<div class="terms"><small>Terms</small><p>${escHtml(terms).replace(/\n/g, '<br>')}</p></div>` : ''}
      ${sig ? `<div class="sig"><small>Prepared by</small><img src="/brand/${escHtml(sig.id)}" alt=""><div><b>${escHtml(sig.name)}</b>${sig.title ? `, ${escHtml(sig.title)}` : ''}</div></div>` : ''}
      ${(() => { const ph = quotePhotos(rec, t); return ph.length ? `<div class="photos" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:8px;margin:16px 0">${ph.map((it) => `<img src="/q/${token}/photo/${escHtml(it.id)}" alt="${escHtml(it.name || 'Photo')}" style="width:100%;border-radius:8px;object-fit:cover;aspect-ratio:4/3">`).join('')}</div>` : ''; })()}${depositLine}${answer}${depositLink}${optScript}${look.footer ? `<p class="foot">${escHtml(look.footer)}</p>` : ''}${pdfLink}${proofLine(ws)}`;
  }
  // Our licenses & insurance, when the team shows them on its quotes (the workspace profile, step 3).
  const proofLine = (ws) => { const u = proofUrl(ws); return u ? `<p class="proof" style="text-align:center;margin-top:22px;font-size:14px"><a href="${escHtml(u)}" rel="noopener">🪪 Our licenses &amp; insurance</a></p>` : ''; };
  function quoteHtml(res, code, ws, body, nonce = null) {
    const accent = ws ? brandOf(ws).accent : null;
    // Nothing loads from outside; the signature pad's script runs only by this page's nonce.
    res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'${nonce ? `; script-src 'nonce-${nonce}'` : ''}` });
    res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Quote</title><style>
:root{color-scheme:light;--text:#16161a;--muted:#6b6b76;--line:#e4e4ea;--accent:${accent || '#5b4ee0'};--soft:#f6f6f8}
*{box-sizing:border-box}body{margin:0;background:var(--soft);color:var(--text);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;padding:24px 14px}
main{background:#fff;max-width:760px;margin:0 auto;border-radius:14px;padding:36px 40px;box-shadow:0 10px 40px rgba(0,0,0,.08)}@media(max-width:600px){main{padding:22px 16px}}
header{display:flex;align-items:center;gap:12px;margin-bottom:22px}.brand{max-height:46px;max-width:160px;border-radius:6px}
h1{font-size:26px;margin:0 0 6px}.meta{display:flex;gap:16px;color:var(--muted);font-size:13.5px;margin-bottom:20px;flex-wrap:wrap}
.to{background:var(--soft);border-radius:10px;padding:12px 14px;margin-bottom:20px;font-size:14px}.to small,.terms small{display:block;color:var(--muted);text-transform:uppercase;letter-spacing:.05em;font-size:11px;margin-bottom:2px}
table{width:100%;border-collapse:collapse;font-size:14px}th{text-align:left;color:var(--muted);font-weight:600;font-size:12px;border-bottom:2px solid var(--line);padding:8px 6px}td{border-bottom:1px solid var(--line);padding:10px 6px;vertical-align:top}.n{text-align:right;white-space:nowrap}
.sums{margin:14px 0 0 auto;max-width:300px;font-size:14px}.sums div{display:flex;justify-content:space-between;padding:4px 6px}.sums .total{border-top:2px solid var(--text);margin-top:6px;padding-top:8px;font-size:18px;font-weight:700}
.terms{margin-top:26px;font-size:13.5px;color:#333}.terms p{margin:0}
.accept{margin-top:30px;padding:18px;border:2px solid var(--accent);border-radius:12px;display:flex;flex-direction:column;gap:10px}
label{display:flex;flex-direction:column;gap:6px;font-size:13.5px;color:var(--muted)}input,textarea{font:inherit;padding:10px 12px;border:1px solid var(--line);border-radius:8px;color:var(--text)}
button{font:inherit;font-weight:700;background:var(--accent);color:#fff;border:0;border-radius:10px;padding:12px 18px;cursor:pointer}button.ghost{background:none;color:var(--text);border:1px solid var(--line);font-weight:500}
.decline{margin-top:12px;color:var(--muted);font-size:13.5px}.decline form{display:flex;flex-direction:column;gap:10px;margin-top:10px}.decline summary{cursor:pointer}
.done{margin-top:28px;padding:16px;border-radius:12px;background:var(--soft);font-weight:600}.done.ok{background:#e7f8ef;color:#126b3d}.muted{color:var(--muted)}
footer{text-align:center;color:var(--muted);font-size:12px;margin-top:16px}
.biz{font-size:13.5px;color:var(--muted);margin:-8px 0 18px}.biz b{color:var(--text)}.biz a{color:inherit}
.sig{margin-top:22px;font-size:13.5px}.sig small{display:block;color:var(--muted);text-transform:uppercase;letter-spacing:.05em;font-size:11px;margin-bottom:4px}.sig img{max-height:70px;max-width:260px;display:block}
.pad{width:100%;height:150px;border:1px dashed var(--line);border-radius:10px;background:#fff;touch-action:none}.foot{text-align:center;color:var(--muted);font-size:13px;margin-top:22px}
</style></head><body><main>${body}</main><footer>Sent with Kloomie</footer></body></html>`);
  }
  // A record's quote as other systems need it (QuickBooks estimates): its number, lines, customer and where it stands.
  // null when the record has no price lines. status: pending, accepted, declined, expired, or withdrawn (link turned off).
  function quoteOf(rec) {
    const p = db.projects[rec?.projectId];
    const t = p && typeOf(p, rec.typeId);
    const items = t?.fields.find((f) => f.type === 'items' && rec.values[f.id]?.rows?.length);
    if (!items) return null;
    const v = (key) => { const f = fieldOf(t, key); return f ? rec.values[f.id] : undefined; };
    const num = t.fields.find((f) => f.type === 'autonumber');
    const label = quoteStatus(t, rec);
    const status = rec.answer?.act === 'accept' || label === 'accepted' ? 'accepted' : rec.answer?.act === 'decline' || label === 'declined' ? 'declined'
      : label === 'expired' ? 'expired' : !rec.share ? 'withdrawn' : 'pending';
    // Who it's for: a Contacts customer (jobs), or a linked client record (Bids & Quotes).
    let customer = null;
    const cf = t.fields.find((f) => f.type === 'contact' && rec.values[f.id]);
    const c = cf && db.contacts?.[rec.values[cf.id]];
    if (c) customer = { contactId: c.id, name: c.name || c.company || '', email: c.email || '', phone: c.phone || '', address: [c.address, c.city].filter(Boolean).join(', ') };
    else {
      const lf = fieldOf(t, 'client');
      const client = lf?.type === 'link' && rec.values[lf.id]?.[0] && db.records[rec.values[lf.id][0]];
      const ct = client && typeOf(p, client.typeId);
      const cv = (key) => { const f = ct && fieldOf(ct, key); return f && client.values[f.id] != null ? String(client.values[f.id]) : ''; };
      if (client) customer = { contactId: 'rec:' + client.id, name: String(client.values[ct.primary] ?? '') || cv('name'), email: cv('email'), phone: cv('phone'), address: [cv('address'), cv('city')].filter(Boolean).join(', ') };
    }
    const addr = v('address');
    if (customer && addr && typeof addr === 'string') customer.address = addr;
    return { number: (num && rec.values[num.id]) || null, title: String(rec.values[t.primary] ?? '') || t.singular || 'Quote', lines: rec.values[items.id],
      issued: v('issued') || (rec.share ? teamDay(rec.wsId, rec.share.createdAt) : null), validUntil: v('valid_until') || null, terms: typeof v('terms') === 'string' ? v('terms') : '',
      status, acceptedBy: rec.answer?.act === 'accept' ? rec.answer.name : null, answeredOn: rec.answer ? teamDay(rec.wsId, rec.answer.at) : null, sentAt: rec.share?.createdAt || null, customer };
  }
  // Quotes still waiting past their valid-until day become Expired.
  function expireQuotes() {
    for (const rec of Object.values(db.records)) {
      const p = db.projects[rec.projectId];
      const t = p && typeOf(p, rec.typeId);
      const valid = t && fieldOf(t, 'valid_until');
      if (!valid || offline(rec.wsId) || !rec.values[valid.id] || rec.values[valid.id] >= today(rec.wsId) || !['sent', 'viewed'].includes(quoteStatus(t, rec))) continue;
      setStatus(p, t, rec, 'Expired');
      rec.updatedAt = Date.now();
      recordNews(rec, 'record.updated', 'Kloomie');
    }
  }
  setInterval(expireQuotes, 3600_000).unref?.();
  setTimeout(expireQuotes, 5_000).unref?.();

  // ---------- the public API: /api/v1 ----------
  // Records in and out by type and field keys, values as an outside system would write them: options by their
  // label, people by name or id, money in dollars, links as record ids.
  const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
  const publicKey = ({ hash, wsId, ...k }) => k;
  const publicHook = ({ secret, sealed, wsId, ...h }) => ({ ...h, log: (h.log || []).slice(0, 20) });
  let sealedOld = 0;
  for (const h of Object.values(db.webhooks || {})) if (h.secret && !h.sealed) { h.sealed = seal({ s: h.secret }); delete h.secret; sealedOld++; }
  if (sealedOld) save();
  const hookSecret = (h) => (h.sealed ? unseal(h.sealed).s : h.secret);
  const rate = new Map();
  function keyAuth(req) {
    const hdr = req.headers.authorization || '';
    const token = hdr.startsWith('Bearer ') ? hdr.slice(7).trim() : '';
    if (!token.startsWith('col_')) return null;
    const k = Object.values(db.apiKeys).find((x) => x.hash === sha(token));
    if (!k) return null;
    const ws = db.workspaces[k.wsId];
    if (!ws || offline(ws.id)) return null;
    // 300 requests a minute per key.
    const now = Date.now();
    const r = rate.get(k.id) || { at: now, n: 0 };
    if (now - r.at > 60_000) { r.at = now; r.n = 0; }
    r.n++;
    rate.set(k.id, r);
    if (r.n > 300) return { limited: true };
    if (now - (k.lastUsedAt || 0) > 60_000) { k.lastUsedAt = now; save(); }
    // A key works only while the person who made it is on the team, with their role now.
    const mb = ws.members.find((x) => x.id === k.memberId);
    if (!mb || mb.paused) return null; // paused (the team audit, step 2): their keys wait until they're back
    return { key: k, ws, auth: { wsId: ws.id, memberId: k.memberId, member: `${k.name} (API)`, role: mb.role } };
  }
  function outValue(ws, f, v) {
    if (v == null) return null;
    if (f.type === 'money') return v / 100;
    if (f.type === 'select') return f.choices.find((c) => c.id === v)?.label ?? null;
    if (f.type === 'multi') return v.map((id) => f.choices.find((c) => c.id === id)?.label).filter(Boolean);
    if (f.type === 'person') { const m = ws.members.find((x) => x.id === v); return m ? { id: m.id, name: m.name } : null; }
    if (f.type === 'link') return f.many ? v : v[0] ?? null;
    if (f.type === 'secret') return { set: true }; // never what it is
    if (f.type === 'location') return { address: v.address ?? null, lat: v.lat ?? null, lng: v.lng ?? null, at: new Date(v.at).toISOString() };
    if (f.type === 'items') {
      const t2 = itemsTotals(v);
      const d = (c) => c / 100;
      return { rows: v.rows.map((r) => ({ id: r.id, description: r.desc, qty: r.qty, unit: r.unit, price: d(r.price), ...(r.cost != null ? { cost: d(r.cost) } : {}), total: d(Math.round(r.qty * r.price)), ...(r.taxable === false ? { taxable: false } : {}) })),
        tax_rate: v.taxRate, ...(v.discount ? { discount: v.discount.type === 'percent' ? { percent: v.discount.value } : { amount: d(v.discount.value) } } : {}),
        subtotal: d(t2.subtotal), discount_total: d(t2.discount), tax: d(t2.tax), total: d(t2.total), ...(t2.cost != null ? { cost: d(t2.cost), margin: d(t2.margin), margin_percent: t2.marginPct } : {}) };
    }
    return v;
  }
  function outRecord(ws, p, t, r, view = null) {
    const calc = calcValues(p, t, r);
    const hidden = new Set(view?.prices ? [] : pricedIds(p, t));
    const out = (f) => {
      if (hidden.has(f.id)) return f.type === 'items' && r.values[f.id] ? { rows: (r.values[f.id].rows || []).map((x) => ({ id: x.id, description: x.desc ?? '', qty: x.qty, unit: x.unit ?? '' })), hidden: true } : null;
      return CALC.has(f.type) ? (calc[f.id] == null ? null : calcFormat(p, t, f) === 'money' ? calc[f.id] / 100 : calc[f.id]) : outValue(ws, f, r.values[f.id]);
    };
    return { id: r.id, external_id: r.extId || null, type: t.key, created_at: new Date(r.createdAt).toISOString(), updated_at: new Date(r.updatedAt).toISOString(),
      fields: Object.fromEntries(t.fields.map((f) => [f.key, out(f)])) };
  }
  const outSchema = (p) => ({ id: p.id, name: p.name, template: p.template, types: p.types.map((t) => ({ key: t.key, name: t.name, singular: t.singular,
    fields: t.fields.map((f) => ({ key: f.key, name: f.name, type: f.type, ...(f.type === 'autonumber' || CALC.has(f.type) ? { read_only: true } : {}), ...(f.choices ? { options: f.choices.map((c) => c.label) } : {}), ...(f.type === 'link' ? { links_to: p.types.find((x) => x.id === f.target)?.key, many: !!f.many } : {}), ...(f.id === t.primary ? { primary: true } : {}) })) })) });
  // Fields from outside, by key.
  const inFields = (t, fields) => {
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw bad('Send fields as an object of field keys and values.');
    const unknown = Object.keys(fields).filter((k) => !t.fields.some((f) => f.key === k));
    if (unknown.length) throw bad(`Unknown field${unknown.length > 1 ? 's' : ''}: ${unknown.slice(0, 5).join(', ')}. This list has: ${t.fields.map((f) => f.key).join(', ')}.`);
    return fields;
  };
  async function v1(req, res, parts, a = keyAuth(req)) {
    if (!a) return send(res, 401, { error: 'Send a valid API key: Authorization: Bearer col_…' });
    if (a.limited) return send(res, 429, { error: 'Too many requests. The limit is 300 a minute per key.' });
    const { ws, key } = a;
    const auth = { ...a.auth, api: true }; // F4: rules that need an OK refuse instead of waiting (rules.js)
    const m = req.method;
    if (parts[0] !== 'projects') {
      if (parts[0] === 'me' && m === 'GET') return send(res, 200, { team: ws.name, key: key.name, write: key.write });
      return send(res, 404, { error: 'Not found. See https://app.kloomie.com/developers for what’s here.' });
    }
    const [, p_, t_, sub_, rid_, extra_] = parts;
    const sub2 = rid_ && rid_ !== 'external' ? extra_ : null;
    // A key is the team's, so it reaches the team's projects, never anyone's private ones.
    if (m === 'GET' && !p_) return send(res, 200, { projects: Object.values(db.projects).filter((p) => p.wsId === ws.id && !p.private).map(outSchema) });
    const p = db.projects[p_];
    if (!p || p.wsId !== ws.id || p.private) return send(res, 404, { error: 'No project with that id.' });
    if (m === 'GET' && !t_) return send(res, 200, outSchema(p));
    const t = p.types.find((x) => x.key === t_);
    if (!t) return send(res, 404, { error: `No list “${t_}” in this project. It has: ${p.types.map((x) => x.key).join(', ')}.` });
    if (sub_ !== 'records') return send(res, 404, { error: `Use /api/v1/projects/${p.id}/${t.key}/records` });
    const write = () => {
      if (!key.write) throw Object.assign(new Error('This key can only read.'), { status: 403 });
    };
    if (m === 'GET' && !rid_) {
      // Newest changes last, paged with a cursor; updated_since for syncing.
      const since = Date.parse(new URL(req.url, 'http://x').searchParams.get('updated_since') || '') || 0;
      const qs = new URL(req.url, 'http://x').searchParams;
      const limit = Math.max(1, Math.min(500, Number(qs.get('limit')) || 100));
      const after = qs.get('cursor') || '';
      const all = Object.values(db.records).filter((r) => r.projectId === p.id && r.typeId === t.id && r.updatedAt > since && seesJob(r, auth.memberId, p, t)).sort((x, y) => x.updatedAt - y.updatedAt || (x.id < y.id ? -1 : 1));
      const start = after ? all.findIndex((r) => `${r.updatedAt}.${r.id}` === after) + 1 : 0;
      const page = all.slice(start, start + limit);
      const last = page.at(-1);
      return send(res, 200, { records: page.map((r) => outRecord(ws, p, t, r, viewOf(ws.id, auth.memberId))), next_cursor: start + limit < all.length && last ? `${last.updatedAt}.${last.id}` : null });
    }
    if (m === 'POST' && !rid_) {
      write();
      const body = await readJson(req, 200_000);
      if (pricedWrite(ws.id, auth.memberId, p, t, inFields(t, body.fields))) return send(res, 403, PRICES_403);
      { const held = holdDiscount(ws, auth, p, t, null, inFields(t, body.fields), null, null); if (held) return send(res, held.status, held.body); }
      if (body.external_id && Object.values(db.records).some((r) => r.projectId === p.id && r.typeId === t.id && r.extId === String(body.external_id))) return send(res, 409, { error: 'A record with that external_id is already here. Use PUT …/records/external/:id to update it.' });
      const rec = newRecord(ws, p, t, auth, inFields(t, body.fields), body.external_id, { addChoices: true });
      recordNews(rec, 'record.created', auth.member);
      return send(res, 201, outRecord(ws, p, t, rec, viewOf(ws.id, auth.memberId)));
    }
    // Upsert by the outside system's id.
    if (rid_ === 'external' && extra_) {
      const ext = decodeURIComponent(extra_);
      let rec = Object.values(db.records).find((r) => r.projectId === p.id && r.typeId === t.id && r.extId === ext);
      if (rec && !seesJob(rec, auth.memberId, p, t)) return send(res, 404, { error: 'No record with that external_id.' });
      if (m === 'GET') return rec ? send(res, 200, outRecord(ws, p, t, rec, viewOf(ws.id, auth.memberId))) : send(res, 404, { error: 'No record with that external_id.' });
      if (m === 'PUT') {
        write();
        const body = await readJson(req, 200_000);
        const fields = inFields(t, body.fields);
        if (pricedWrite(ws.id, auth.memberId, p, t, fields, rec || null)) return send(res, 403, PRICES_403);
        { const held = holdDiscount(ws, auth, p, t, rec || null, fields, null, null); if (held) return send(res, held.status, held.body); }
        if (rec) {
          if (!mayEditJob(rec, auth, p, t)) return send(res, 403, { error: JOB_LOCKED });
          const before = { ...rec.values };
          try { applyValues(ws, p, t, rec, fields, { addChoices: true, by: auth.member }); } catch (e) { rec.values = before; throw e; }
          if (quoteLocked(t, rec, before)) { rec.values = before; throw bad('The customer accepted this quote, so its lines can’t change.'); }
          { const gate = stageGate?.(rec, before, null); if (gate) { rec.values = before; return send(res, gate.status, { error: gate.error, steps: gate.steps, ...(gate.missing?.length ? { missing: gate.missing } : {}) }); } }
          logChanges(ws, p, t, rec, before, auth.member);
          rec.updatedAt = Date.now();
          recordNews(rec, 'record.updated', auth.member);
          return send(res, 200, outRecord(ws, p, t, rec, viewOf(ws.id, auth.memberId)));
        }
        rec = newRecord(ws, p, t, auth, fields, ext, { addChoices: true });
        recordNews(rec, 'record.created', auth.member);
        return send(res, 201, outRecord(ws, p, t, rec, viewOf(ws.id, auth.memberId)));
      }
      return send(res, 405, { error: 'Use GET or PUT.' });
    }
    const rec = rid_ && db.records[rid_];
    if (!rec || rec.projectId !== p.id || rec.typeId !== t.id || !seesJob(rec, auth.memberId, p, t)) return send(res, 404, { error: 'No record with that id in this list.' });
    // A service on the job (services.js onJob): the same rule as in the app.
    if (sub2 === 'services' && parts[6] && !parts[7]) {
      if (m !== 'POST' && m !== 'DELETE') return send(res, 405, { error: 'Use POST to add a service or DELETE to take it off.' });
      write();
      if (!jobService) return send(res, 404, { error: 'Not found.' });
      const out = jobService(ws, auth, rec, p, t, parts[6], m === 'POST');
      return send(res, out.status, out.status === 200 ? { ...outRecord(ws, p, t, rec, viewOf(ws.id, auth.memberId)), ...(out.body.note ? { note: out.body.note } : {}) } : out.body);
    }
    if (sub2 === 'timeline') {
      if (m === 'GET') return send(res, 200, { timeline: logFor(rec, auth.memberId).map(({ memberId, ...e }) => ({ ...e, at: new Date(e.at).toISOString() })) });
      if (m === 'POST') {
        write();
        const body = await readJson(req, 20_000);
        const kind = ACTS.includes(body.kind) ? body.kind : 'note';
        const note = cleanText(body.note, 4000);
        const outcome = kind === 'call' && OUTCOMES.includes(body.outcome) ? body.outcome : null;
        if (!note && !outcome) return send(res, 400, { error: 'Send a note, or an outcome for a call.' });
        const e = recordActivity(rec.id, { kind, outcome, note, by: auth.member });
        return send(res, 201, { ...e, at: new Date(e.at).toISOString() });
      }
      return send(res, 405, { error: 'Use GET or POST.' });
    }
    if (m === 'GET') return send(res, 200, outRecord(ws, p, t, rec, viewOf(ws.id, auth.memberId)));
    if (m === 'PATCH') {
      write();
      const body = await readJson(req, 200_000);
      if (!mayEditJob(rec, auth, p, t)) return send(res, 403, { error: JOB_LOCKED });
      if (pricedWrite(ws.id, auth.memberId, p, t, inFields(t, body.fields), rec)) return send(res, 403, PRICES_403);
      { const held = holdDiscount(ws, auth, p, t, rec, inFields(t, body.fields), null, null); if (held) return send(res, held.status, held.body); }
      const before = { ...rec.values };
      try { applyValues(ws, p, t, rec, inFields(t, body.fields), { addChoices: true, by: auth.member }); } catch (e) { rec.values = before; throw e; }
      if (quoteLocked(t, rec, before)) { rec.values = before; throw bad('The customer accepted this quote, so its lines can’t change.'); }
      { const gate = stageGate?.(rec, before, null); if (gate) { rec.values = before; return send(res, gate.status, { error: gate.error, steps: gate.steps, ...(gate.missing?.length ? { missing: gate.missing } : {}) }); } }
      logChanges(ws, p, t, rec, before, auth.member);
      if (body.external_id !== undefined) rec.extId = body.external_id ? cleanText(body.external_id, 200) : null;
      rec.updatedAt = Date.now();
      recordNews(rec, 'record.updated', auth.member);
      return send(res, 200, outRecord(ws, p, t, rec, viewOf(ws.id, auth.memberId)));
    }
    if (m === 'DELETE') {
      write();
      if (!mayEditJob(rec, auth, p, t)) return send(res, 403, { error: JOB_LOCKED });
      const held = hold?.(ws, auth, 'deleteRecord', { summary: `Delete ${recName(p, rec)}`, target: { projectId: p.id, recordId: rec.id } });
      if (held) return send(res, held.status, held.body);
      recordGone(rec, auth.member);
      return send(res, 200, { deleted: true, id: rec.id });
    }
    return send(res, 405, { error: 'Method not allowed' });
  }

  // ---------- webhooks ----------
  // Only public web addresses: a webhook can't be pointed at the server's own network.
  async function hookUrl(v) {
    let u;
    try {
      u = new URL(String(v || '').trim());
    } catch {
      throw bad('Enter the full web address, like https://example.com/hooks/column');
    }
    if (!/^https?:$/.test(u.protocol)) throw bad('Webhook addresses start with https://');
    if (!allowLocalHooks) {
      if (u.protocol !== 'https:') throw bad('Webhook addresses need https://');
      const addrs = await dns.lookup(u.hostname, { all: true }).catch(() => []);
      if (!addrs.length) throw bad(`Couldn’t find ${u.hostname}.`);
      if (addrs.some((x) => privateIp(x.address))) throw bad('That address is on a private network. Use a public https:// address.');
    }
    return u.toString();
  }
  // The events a webhook listens for: the ones asked for, or all of them. One narrowed to a project hears only its records.
  const hookEvents = (list, projectId) => {
    const allowed = projectId ? RECORD_EVENTS : EVENTS;
    const out = (Array.isArray(list) ? list : []).filter((e) => allowed.includes(e));
    return out.length ? [...new Set(out)] : [...allowed];
  };
  // A webhook, made in Settings or by an app subscribing with its key (how Zapier's instant triggers work).
  async function makeHook(ws, body, by, keyId = null) {
    const url = await hookUrl(body.url);
    const p = body.projectId ? db.projects[body.projectId] : null;
    if (body.projectId && (!p || p.wsId !== ws.id)) throw Object.assign(new Error('That project is gone.'), { status: 404 });
    if (p?.private) throw bad('Private projects don’t send webhooks.');
    if (Object.values(db.webhooks).filter((h) => h.wsId === ws.id).length >= 100) throw bad('A team can have up to 100 webhooks. Delete some you no longer use.');
    const plain = 'whsec_' + crypto.randomBytes(24).toString('base64url');
    const h = { id: rid(), wsId: ws.id, url, projectId: p?.id || null, events: hookEvents(body.events, p?.id), sealed: seal({ s: plain }), active: true, failures: 0, log: [], by, keyId, createdAt: Date.now() };
    db.webhooks[h.id] = h;
    save();
    return { ...h, secret: plain }; // the only time the secret is shown
  }
  // Something happened outside Projects (a contact added, an invoice paid…): every webhook for it hears.
  function emit(wsId, type, data, by = 'Kloomie') {
    if (!EVENTS.includes(type) || offline(wsId)) return;
    // A webhook made through an API key hears contacts, invoices, payments and texts only while that key's maker is an
    // owner or admin now (checked as each event goes out, not just when it was made).
    const mayHear = (h) => {
      if (!h.keyId || !/^(contact|invoice|payment|text)\./.test(type)) return true;
      const k = db.apiKeys[h.keyId];
      const mb = k && db.workspaces[wsId]?.members.find((x) => x.id === k.memberId);
      return !!mb && (mb.role === 'owner' || mb.role === 'admin');
    };
    const hooks = Object.values(db.webhooks).filter((h) => h.wsId === wsId && h.active && !h.projectId && h.events.includes(type) && mayHear(h));
    if (!hooks.length) return;
    const event = { id: 'evt_' + rid(), type, created_at: new Date().toISOString(), by, data };
    for (const h of hooks) deliver(h, event);
  }
  function hooksFire(rec, type, by) {
    // Automations hear every record change (index.js works out what it means: added, moved to a stage, deleted).
    try { onEvent?.(rec, type, by); } catch (e) { console.error('Automation event failed:', e.message); }
    const hooks = Object.values(db.webhooks).filter((h) => h.wsId === rec.wsId && h.active && h.events.includes(type) && (!h.projectId || h.projectId === rec.projectId));
    if (!hooks.length) return;
    const p = db.projects[rec.projectId];
    const ws = db.workspaces[rec.wsId];
    const t = p && typeOf(p, rec.typeId);
    if (!p || !t || !ws || p.private) return; // private projects stay in Kloomie
    const event = { id: 'evt_' + rid(), type, created_at: new Date().toISOString(), by, project: { id: p.id, name: p.name }, list: t.key, data: outRecord(ws, p, t, rec, FULL) };
    for (const h of hooks) deliver(h, event);
  }
  // Signed like Stripe: X-Kloomie-Signature: t=<seconds>,v1=<hmac of "t.body">. The X-Column-* copies are for receivers set up before the rename. Tried 4 times over ~10 minutes.
  const DELAYS = [0, 30_000, 120_000, 480_000];
  // E19: at most 4 deliveries at a time for a team (an import making 500 contacts doesn't open 500 connections);
  // the rest wait their turn, up to 2,000.
  const HOOK_AT_ONCE = 4, HOOK_WAITING = 2000;
  const hookSlots = new Map();
  function hookSlot(wsId) {
    const s = hookSlots.get(wsId) || hookSlots.set(wsId, { n: 0, q: [] }).get(wsId);
    const release = () => { s.n--; const next = s.q.shift(); if (next) next(); else if (!s.n) hookSlots.delete(wsId); };
    if (s.n < HOOK_AT_ONCE) { s.n++; return Promise.resolve(release); }
    if (s.q.length >= HOOK_WAITING) return Promise.resolve(null);
    return new Promise((r) => s.q.push(() => { s.n++; r(release); }));
  }
  async function deliver(h, event, attempt = 0) {
    if (offline(h.wsId)) return;
    const release = await hookSlot(h.wsId);
    if (!release) {
      h.log = [{ at: Date.now(), event: event.type, id: event.id, status: 0, ok: false, ms: 0, error: 'Skipped: too many waiting to go out at once', attempt: attempt + 1 }, ...(h.log || [])].slice(0, 20);
      return save();
    }
    try { await deliverNow(h, event, attempt); } finally { release(); }
  }
  async function deliverNow(h, event, attempt) {
    if (offline(h.wsId) || !db.webhooks[h.id]) return;
    const body = JSON.stringify(event);
    const ts = Math.floor(Date.now() / 1000);
    const sig = crypto.createHmac('sha256', hookSecret(h)).update(`${ts}.${body}`).digest('hex');
    const started = Date.now();
    let status = 0, error = null;
    try {
      if (!allowLocalHooks) await hookUrl(h.url); // the address could point somewhere private by now
      // Checked again as the connection is made (the name could point somewhere private by now); no redirects; the
      // reply is read and dropped, up to a small limit.
      const r = await safeFetch(h.url, { method: 'POST', allowLocal: allowLocalHooks, httpsOnly: !allowLocalHooks, timeout: 10_000, maxBytes: 64_000, truncate: true, headers: { 'Content-Type': 'application/json', 'User-Agent': 'Kloomie-Webhooks/1', 'X-Kloomie-Event': event.type, 'X-Kloomie-Delivery': event.id, 'X-Kloomie-Signature': `t=${ts},v1=${sig}`, 'X-Column-Event': event.type, 'X-Column-Delivery': event.id, 'X-Column-Signature': `t=${ts},v1=${sig}` }, body });
      status = r.status;
    } catch (e) {
      error = e.message;
    }
    const ok = status >= 200 && status < 300;
    h.log = [{ at: Date.now(), event: event.type, id: event.id, status, ok, ms: Date.now() - started, error, attempt: attempt + 1 }, ...(h.log || [])].slice(0, 20);
    if (ok) h.failures = 0;
    else {
      h.failures = (h.failures || 0) + 1;
      // Turned off after 20 failures in a row, so a dead address doesn't pile up.
      if (h.failures >= 20) h.active = false;
      else if (attempt + 1 < DELAYS.length && db.webhooks[h.id]) setTimeout(() => db.webhooks[h.id]?.active && deliver(db.webhooks[h.id], event, attempt + 1), DELAYS[attempt + 1]);
    }
    save();
  }

  // What the app needs at sign-in: the projects this person sees (records load when a project opens).
  const stateFor = (ws, auth) => Object.values(db.projects).filter((p) => p.wsId === ws.id && sees(p, auth.memberId)).map(publicProject);

  // A record told in words, for the AI: its fields, what links to it, its timeline and open tasks.
  function recordStory(rec, ws, sees1 = null, view = null) { // sees1(kind, x): the reader's sight of the tasks and logged attempts it quotes (every caller passes it)
    const p = db.projects[rec.projectId];
    const t = p && typeOf(p, rec.typeId);
    if (!t) return '';
    const lines = [`A ${t.singular || t.name} in the project “${p.name}”: ${recName(p, rec)}.`];
    for (const f of t.fields) {
      if (f.id === t.primary || rec.values[f.id] == null) continue;
      if (f.type === 'items' && view?.prices) {
        const v = rec.values[f.id];
        const tt = itemsTotals(v);
        lines.push(`${f.name}: ${v.rows.map((r) => `${r.qty} ${r.unit || ''} ${r.desc} at $${(r.price / 100).toFixed(2)}`).join('; ')}. Total $${(tt.total / 100).toFixed(2)}${tt.cost != null ? `, margin ${tt.marginPct}%` : ''}.`);
      } else lines.push(`${f.name}: ${words(ws, p, f, rec.values[f.id], view)}`);
    }
    for (const o of p.types) for (const f of o.fields) if (f.type === 'link' && f.target === t.id) {
      const from = Object.values(db.records).filter((x) => x.typeId === o.id && (x.values[f.id] || []).includes(rec.id) && (!sees1 || sees1('record', x)));
      if (from.length) lines.push(`${o.name} linked to it: ${from.slice(0, 10).map((x) => `${recName(p, x)} (${o.fields.filter((y) => ['select', 'money', 'date', 'items'].includes(y.type) && x.values[y.id] != null).map((y) => `${y.name.toLowerCase()} ${words(ws, p, y, x.values[y.id], view)}`).join(', ')})`).join('; ')}`);
    }
    const shown = (kind, x) => !sees1 || (!!x && sees1(kind, x)); // a timeline line about one that's gone is left out too: whose it was can't be told
    const log = (rec.log || []).filter((e) => (!e.taskId || shown('task', db.tasks[e.taskId])) && (!e.attemptId || shown('attempt', db.attempts[e.attemptId]))).slice(0, 30).map((e) => (view?.prices ? e : redactEntry(p, t, e))).map((e) => `- ${teamDay(rec.wsId, e.at)} ${e.by || ''}: ${e.kind}${e.outcome ? ' (' + e.outcome + ')' : ''}${e.what ? ' ' + e.what : ''}${e.field ? ` ${e.field} ${e.from || 'empty'} → ${e.to || 'empty'}` : ''}${e.note ? ': ' + e.note.slice(0, 300) : ''}${e.campaign ? ` [campaign ${e.campaign}]` : ''}`);
    if (log.length) lines.push(`Timeline, newest first:\n${log.join('\n')}`);
    const tasks = Object.values(db.tasks).filter((x) => x.recordId === rec.id && !x.done && shown('task', x));
    if (tasks.length) lines.push(`Open tasks: ${tasks.map((x) => x.text + (x.due ? ` (due ${x.due})` : '')).join('; ')}`);
    return lines.join('\n');
  }
  // The price list a quote or bid can draw from: a list keyed price_list in the same project.
  function priceList(p) {
    const t = p.types.find((x) => x.key === 'price_list');
    if (!t) return [];
    const f = (k) => fieldOf(t, k);
    return Object.values(db.records).filter((r) => r.projectId === p.id && r.typeId === t.id).slice(0, 300).map((r) => ({ id: r.id, item: String(r.values[t.primary] ?? ''), description: f('description') ? String(r.values[f('description').id] ?? '') : '', unit: f('unit') ? words(db.workspaces[r.wsId], p, f('unit'), r.values[f('unit').id]) : '', price: f('price') ? r.values[f('price').id] ?? null : null, cost: f('cost') ? r.values[f('cost').id] ?? null : null }));
  }
  const recordAt = (id, wsId, memberId) => {
    const rec = db.records[id];
    const p = rec && db.projects[rec.projectId];
    const t = rec && p && typeOf(p, rec.typeId);
    return rec && rec.wsId === wsId && sees(p, memberId) && seesJob(rec, memberId, p, t) ? { rec, p, t } : null;
  };

  // Technology projects made before sprints and the roadmap timeline get them: the Sprints list, the Sprint field
  // on work items, and the Sprint and Roadmap views, put where the template has them.
  function upgradeTech() {
    for (const p of Object.values(db.projects)) {
      if (p.template !== 'tech') continue;
      let changed = false;
      const ids = () => Object.fromEntries(p.types.map((t) => [t.key, t.id]));
      const src = (k) => TECH_TEMPLATE.types.find((x) => x.key === k);
      for (const k of TECH_LATER.types) if (!p.types.some((t) => t.key === k)) { p.types.push(typeFrom(src(k), (kk) => ids()[kk])); changed = true; }
      for (const t of p.types) {
        const want = [...(TECH_LATER.fields[t.key] || []), ...(TECH_LATER.views[t.key] || [])];
        if (!want.length || !src(t.key)) continue;
        const fresh = typeFrom(src(t.key), (kk) => ids()[kk]);
        for (const k of TECH_LATER.fields[t.key] || []) {
          if (t.fields.some((f) => f.key === k)) continue;
          const f = fresh.fields.find((x) => x.key === k);
          const after = src(t.key).fields[src(t.key).fields.findIndex((x) => x.key === k) - 1]?.key;
          const at = t.fields.findIndex((x) => x.key === after);
          t.fields.splice(at >= 0 ? at + 1 : t.fields.length, 0, f);
          changed = true;
        }
        const idOf = (fid) => { const k = fresh.fields.find((x) => x.id === fid)?.key; return t.fields.find((x) => x.key === k)?.id; };
        for (const name of TECH_LATER.views[t.key] || []) {
          if (t.views.some((v) => v.name === name)) continue;
          const v = { ...fresh.views.find((x) => x.name === name) };
          for (const k of ['groupBy', 'start', 'end', 'sprint']) if (v[k]) v[k] = idOf(v[k]);
          if (v.sort?.field) v.sort = { ...v.sort, field: idOf(v.sort.field) };
          t.views.splice(Math.min(src(t.key).views.findIndex((x) => x.name === name), t.views.length), 0, v);
          changed = true;
        }
      }
      if (changed) save();
    }
  }
  upgradeTech();

  // A software project's tests: a test that fails makes a bug (with its steps and what was expected) linked to it,
  // unless an open one is linked already; a test that's run notes when and who.
  function techAfter(ws, p, t, rec, before, auth) {
    if (p.template !== 'tech' || t.key !== 'tests') return;
    const k = (tp, key) => tp.fields.find((f) => f.key === key);
    const rf = k(t, 'result');
    if (!rf || rec.values[rf.id] === before[rf.id]) return;
    const label = rf.choices.find((c) => c.id === rec.values[rf.id])?.label;
    if (label === 'Pass' || label === 'Fail' || label === 'Blocked') {
      const ran = {};
      if (k(t, 'ran')) ran[k(t, 'ran').id] = new Date().toISOString().slice(0, 10);
      if (k(t, 'tester') && !rec.values[k(t, 'tester').id]) ran[k(t, 'tester').id] = auth.memberId;
      applyValues(ws, p, t, rec, ran, { addChoices: false });
    }
    if (label !== 'Fail') return;
    const work = p.types.find((x) => x.key === 'work');
    const bugF = k(t, 'bug'), st = work && k(work, 'status');
    if (!work || !bugF || !st) return;
    const done = st.choices.at(-1)?.id;
    const open = (rec.values[bugF.id] || []).map((id) => db.records[id]).find((b) => b && b.values[st.id] !== done);
    if (open) { recordActivity(open.id, { kind: 'note', note: `The test “${recName(p, rec)}” failed again`, by: auth.member, memberId: auth.memberId }); return; }
    const ch = (f, l) => f?.choices.find((c) => c.label === l)?.id;
    const v = (key) => rec.values[k(t, key)?.id];
    const vals = { [work.primary]: `Test failed: ${recName(p, rec)}`.slice(0, 200) };
    const put = (key, val) => { const f = k(work, key); if (f && val != null && val !== '') vals[f.id] = val; };
    put('type', ch(k(work, 'type'), 'Bug'));
    put('severity', ch(k(work, 'severity'), 'Medium'));
    put('priority', ch(k(work, 'priority'), 'High'));
    put('steps', v('steps'));
    put('expected', v('expected'));
    put('actual', v('actual'));
    put('feature', v('feature'));
    put('release', v('release'));
    const bug = newRecord(ws, p, work, auth, vals, null, { addChoices: false });
    recordNews(bug, 'record.created', auth.member);
    applyValues(ws, p, t, rec, { [bugF.id]: [bug.id] }, { addChoices: false });
    recordActivity(bug.id, { kind: 'note', note: `Made from the failed test “${recName(p, rec)}”`, by: auth.member, memberId: auth.memberId });
  }
  // A change made by something other than a person editing (GitHub moving a card): applied, logged, announced.
  function updateRecord(ws, p, t, rec, values, by) {
    const before = { ...rec.values };
    applyValues(ws, p, t, rec, values, { addChoices: false });
    logChanges(ws, p, t, rec, before, by);
    rec.updatedAt = Date.now();
    recordNews(rec, 'record.updated', by);
  }

  // ---------- what an automation can do to records (index.js runs it, as its maker) ----------
  // The fields it can set: plain values. Never price lines (they have their own rule, the discount OK), files,
  // signatures, locked fields or anything worked out. What it sets goes through applyValues like anyone's edit.
  const AUTO_SET = ['text', 'number', 'money', 'date', 'select', 'multi', 'checkbox', 'person', 'email', 'phone', 'url'];
  const WORDS_RE = /\{\w+\}/;
  function autoSetClean(ws, t, set) {
    return (Array.isArray(set) ? set : []).slice(0, 10).map((x) => {
      const f = fieldOf(t, x?.field);
      if (!f) throw bad('One of the fields it sets is gone.');
      if (!AUTO_SET.includes(f.type)) throw bad(`An automation can’t set ${f.name}: ${f.type === 'items' ? 'price lines have their own rules' : 'it isn’t a plain value'}.`);
      let value = x.value == null ? '' : typeof x.value === 'boolean' ? x.value : cleanText(String(x.value), 1000);
      const choice = (v) => { const c = f.choices.find((y) => y.id === v || y.label.toLowerCase() === String(v).trim().toLowerCase()); if (!c) throw bad(`${f.name}: “${String(v).slice(0, 40)}” isn’t one of its options.`); return c.id; };
      if (f.type === 'checkbox') value = value === true || value === 'true' || value === 'yes';
      else if (value === '') value = '';
      else if (f.type === 'select') value = choice(value);
      else if (f.type === 'multi') value = String(value).split(/\s*,\s*/).filter(Boolean).slice(0, 20).map(choice).join(',');
      else if (f.type === 'person' && value !== 'who' && !ws.members.some((m) => m.id === value)) throw bad(`${f.name}: pick someone on the team, or whoever set it off.`);
      else if (f.type === 'date' && !/^today([+-]\d{1,3})?$/.test(value) && !isDay(value)) throw bad(`${f.name}: a day like 2026-12-01, or today, today+3, today-1.`);
      else if ((f.type === 'number' || f.type === 'money') && !WORDS_RE.test(value) && !Number.isFinite(Number(String(value).replace(/[$,\s]/g, '')))) throw bad(`${f.name}: “${String(value).slice(0, 40)}” isn’t a number.`);
      return { field: f.id, value };
    });
  }
  // Those, as values for a record when it runs: the words filled in, today+N as a day in the team's time zone,
  // "who" as whoever set it off (when they're on the team), empty as cleared.
  function autoSetValues(ws, t, set, fill, whoId) {
    const out = {};
    for (const x of set || []) {
      const f = fieldOf(t, x.field);
      if (!f) continue;
      let v = x.value;
      if (v === '') { out[f.id] = null; continue; }
      if (f.type === 'date' && /^today/.test(v)) v = FX.numDay(FX.dayNum(teamDay(ws.id)) + Number(v.slice(5) || 0));
      else if (f.type === 'person' && v === 'who') { if (!ws.members.some((m) => m.id === whoId)) continue; v = whoId; }
      else if (f.type === 'multi') v = String(v).split(',').filter(Boolean);
      else if (typeof v === 'string') v = fill(v);
      out[f.id] = v;
    }
    return out;
  }
  // A record an automation adds about another: for the same customer, and linked back to it when the list has a
  // link to the other's list.
  function carryOver(p, t, src, values) {
    const st = typeOf(p, src.typeId);
    const from = st?.fields.find((f) => f.type === 'contact' && src.values[f.id]);
    const to = t.fields.find((f) => f.type === 'contact');
    if (from && to && values[to.id] == null) values[to.id] = src.values[from.id];
    const link = src.projectId === p.id && t.fields.find((f) => f.type === 'link' && f.target === src.typeId);
    if (link && values[link.id] == null) values[link.id] = [src.id];
    return values;
  }
  // An automation's change to a record: the same as a person's edit (a test case failing files its bug), on the
  // record's timeline as the automation.
  function autoUpdate(ws, p, t, rec, values, who) {
    const before = { ...rec.values };
    applyValues(ws, p, t, rec, values, { addChoices: false });
    const gate = stageGate?.(rec, before, null, undefined, who);
    if (gate) { rec.values = before; throw Object.assign(new Error(gate.error), { status: gate.status }); }
    techAfter(ws, p, t, rec, before, { member: who.name, memberId: who.memberId });
    logChanges(ws, p, t, rec, before, who.name, { auto: true });
    rec.updatedAt = Date.now();
    recordNews(rec, 'record.updated', who.name);
  }
  // A list's date field (or a formula that comes out as a date), for a trigger on it.
  const dateField = (t, id) => { const f = fieldOf(t, id); return f && (f.type === 'date' || (f.type === 'formula' && f.format === 'date')) ? f : null; };

  // A record made by Kloomie for someone (an AI plan they accepted): made, announced.
  // Job Flows (docs/jobflows/CONTRACTS.md §2): the same checks as POST /projects/:id/records (the rules' OK, the
  // record's own validation), without the news, so the job and its run go out together. A throw writes nothing.
  // A job made with something built against it (a Job Flow's run): before(rec) runs once the record is ready and before
  // it's kept; a throw there keeps no record and uses up no number. Nothing is told until announceRecord.
  function jobRecord(ws, p, t, auth, values, req, body, before) {
    const held = holdDiscount(ws, auth, p, t, null, values, req, body);
    if (held) return { held };
    return { rec: newRecord(ws, p, t, auth, values, null, { addChoices: false, before }) };
  }
  const announceRecord = (rec, by) => recordNews(rec, 'record.created', by);
  function createRecord(ws, p, t, auth, values) {
    const rec = newRecord(ws, p, t, auth, values, null, { addChoices: false });
    recordNews(rec, 'record.created', auth.member);
    return rec;
  }

  // A table brought in from elsewhere (a Notion database): a project with one list, its fields from the table's
  // columns (cleaned as any described project's are), and a record per row. Rows that don't fit are counted, not
  // guessed at. docs[i], when there is one, is the row's own page, linked as the record's doc.
  function importProject(ws, auth, { name, columns, rows, docs = [], private: priv = false }) {
    const spec = cleanSpec({ name, icon: '📊', types: [{ name: cleanText(name, 40) || 'Table', singular: 'Row', icon: '📄', fields: columns.map((c) => ({ name: c.name, type: c.type, choices: c.choices, long: c.long })) }] });
    if (!spec.types.length) throw bad('That table has no columns.');
    const types = buildTypes(spec.types);
    const p = { id: rid(), wsId: ws.id, name: cleanText(name, 80) || 'Table', icon: '📊', template: 'described', types, private: !!priv, memberIds: [], memberId: auth.memberId, by: auth.member, createdAt: Date.now(), updatedAt: Date.now() };
    db.projects[p.id] = p;
    const t = types[0];
    // Columns to fields: cleanSpec keeps them in order, with the name moved first.
    const fieldOf = new Map();
    const src = spec.types[0].fields;
    columns.forEach((c, i) => { const k = src.find((f) => f.name === cleanText(c.name, 40))?.key; const f = k && t.fields.find((x) => x.key === k); if (f && !fieldOf.has(i)) fieldOf.set(i, f); });
    let made = 0, skipped = 0;
    rows.forEach((row, n) => {
      const values = {};
      row.forEach((v, i) => { const f = fieldOf.get(i); if (f && v !== undefined && v !== '') values[f.id] = v; });
      let rec;
      try { rec = newRecord(ws, p, t, auth, values, null, { addChoices: false }); }
      catch (e) {
        // A value that doesn't fit its field: the row comes in with the fields that do.
        const plain = Object.fromEntries(Object.entries(values).filter(([id]) => { try { const trial = { values: {} }; applyValues(ws, p, t, trial, { [id]: values[id] }, { addChoices: false }); return true; } catch { return false; } }));
        try { rec = newRecord(ws, p, t, auth, plain, null, { addChoices: false }); } catch { skipped++; return; }
      }
      if (docs[n] && db.items[docs[n]]?.wsId === ws.id) rec.docId = docs[n];
      made++;
    });
    save();
    projectNews(p);
    return { project: p, made, skipped };
  }
  // Trade lists made before steps by kind get their trade's, once (start): only where the team hasn't changed the
  // checklist's steps or set (or turned off) steps by kind already.
  function kindStepsAll() {
    let n = 0;
    for (const p of Object.values(db.projects)) for (const t of p.types || []) {
      const steps = t.trade && KIND_STEPS[t.trade];
      const f = steps && t.fields.find((x) => x.key === 'checklist' && x.type === 'checklist');
      const kf = f && t.fields.find((x) => x.key === 'kind' && x.type === 'select');
      if (!kf || f.kinds !== undefined || (f.list || []).join('\n') !== TRADES[t.trade].checklist.join('\n')) continue;
      f.kinds = cleanKinds(t, { field: kf.id, lists: Object.fromEntries(Object.entries(steps).map(([label, l]) => [kf.choices?.find((c) => c.label === label)?.id, l])) });
      n++;
    }
    if (n) save();
    return n;
  }
  // A project's Price list (setup's "Do you send quotes?"), the ready-made one, once.
  function addPriceList(p) {
    if (p.types.some((x) => x.key === 'price_list') || p.types.length >= MAX_TYPES) return null;
    const src = Object.values(TEMPLATES).flatMap((x) => x.types).find((x) => x.key === 'price_list');
    if (!src) return null;
    const nt = typeFrom(src, (k) => p.types.find((x) => x.key === k)?.id);
    tradeCategories(p, nt);
    p.types.push(nt);
    p.updatedAt = Date.now();
    save();
    projectNews(p);
    return nt;
  }
  // A Price list beside a trade's jobs starts with those trades as its categories (they were empty; step 6).
  function tradeCategories(p, nt) {
    const cf = nt?.key === 'price_list' && nt.fields.find((f) => f.key === 'category' && f.type === 'select');
    if (!cf || cf.choices.length) return;
    const names = p.types.filter((x) => x.trade && TRADES[x.trade]).map((x) => TRADES[x.trade].name).slice(0, 20);
    cf.choices = names.map((n, i) => ({ id: rid(6), label: n.slice(0, 60), color: COLORS[i % COLORS.length] }));
  }
  // A quote as a PDF for the team (its builder in Money → Quotes), sent or not.
  async function quotePdfFor(res, ws, recId) {
    const rec = db.records[recId];
    const p = rec && rec.wsId === ws.id && db.projects[rec.projectId];
    const t = p && typeOf(p, rec.typeId);
    if (!t || !quotePdf) return send(res, 404, { error: 'That quote is gone.' });
    const { data, photos } = quoteDoc({ rec, p, t, ws }, rec.share?.token || 'draft');
    return quotePdf(res, ws, data, photos, rec.id);
  }
  // A quote's data as its document (the builder's preview), or null.
  function quoteDataFor(ws, recId) {
    const rec = db.records[recId];
    const p = rec && rec.wsId === ws.id && db.projects[rec.projectId];
    const t = p && typeOf(p, rec.typeId);
    return t ? quoteDoc({ rec, p, t, ws }, rec.share?.token || 'draft').data : null;
  }
  return { setStages, stageField, publicProject: (p) => publicProject(p), quoteDataFor, quotePdfFor, recordGone, deletedNews: (rec, by) => hooksFire(rec, 'record.deleted', by), addPriceList, kindStepsAll, mayEditJob, onVisit: (rec, memberId) => !!visitorsOf(rec.id)?.has(memberId), seesRec, seesJob, reseeJob, reseeAll, reseeWs, isJobT, pricedWrite, rawFor, seesPrices, viewOf, FULL, isPriced, pricedIds, redactValues, jobRecord, announceRecord, publicRecordOf: (rec, view = null) => publicRecord(rec, view), typeOfP: (p, id) => typeOf(p, id), profileOf, moveLicensesOut, isProfile, autoSetClean, autoSetValues, autoUpdate, carryOver, dateField, dateOf, recName, importProject, cleanSpec, createRecord, publicRecord, updateRecord, route, v1, keyAuth, makeHook, publicHook, deliver, emit, quoteOf, quotePage, seesMsg, stateFor, sees, recordActivity, recordNews, words, fillFromProject, fromProjectOk, recordStory, priceList, recordAt, itemsTotals, shareRecord, TEMPLATES: Object.fromEntries(Object.entries(TEMPLATES).map(([k, t]) => [k, { name: t.name, icon: t.icon, about: t.about }])) };
}
