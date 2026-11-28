// Playbooks (the owner, 2026-11-27; docs/campaigns/CAMPAIGNS-PLAN.md): a Campaign started from a fixed outline written
// from research, not made up on the spot. One question picks the variant ("What do you want more of?"), a few about the
// team's numbers work out the targets, and the outline is phases → tasks (with the seat that does each and when it's
// due), numbers to watch, check-ins and the usual ways it goes wrong. Typical ranges are mostly vendor figures (LocaliQ,
// WebFX, Housecall Pro, ServiceTitan) and the campaign says so. Pure data and arithmetic: index.js makes the campaign.

// Seats first, names later (EOS): who does each task, filled in on the campaign.
const SEATS = {
  owner: { name: 'Owner', about: 'Runs the campaign and decides.' },
  office: { name: 'Office', about: 'Answers leads, books jobs, sends the messages.' },
  lead: { name: 'Crew lead', about: 'Runs the jobs in the field.' },
  mentor: { name: 'Mentor', about: 'Takes the new person on ride-alongs and answers their questions.' },
};

// A task: [words, seat, due day (of a 90-day campaign), extra]. A phase: title, its last day, tasks, what to watch.
const T = (text, seat, day, extra = {}) => ({ text, seat, day, ...extra });
const READY = {
  title: 'Get ready', day: 7, tasks: [
    T('Write one sentence: who it’s for, what you offer, by when, and how many jobs', 'owner', 2),
    T('Write down where you start: leads a month, booked jobs, reviews, average job', 'owner', 3, { description: 'You can’t see progress without a starting point.' }),
    T('Ask “How did you hear about us?” on every lead (lead source in Contacts), and set up a tracking number or form', 'office', 5),
    T('Check the Google Business Profile: hours, service area, photos, services', 'office', 7),
  ],
};
const REVIEW = (days) => ({
  title: 'Review', day: 90, tasks: days.map((d) => T(`Day ${d} check-in: numbers against the targets; keep, change or stop each part`, 'owner', d)),
});

export const PLAYBOOKS = {
  marketing: {
    name: 'Marketing', icon: '📣', about: 'More customers, a busier slow season, more reviews, past customers back, or a new service.',
    ask: 'What do you want more of?',
    questions: [
      { key: 'jobs', label: 'How many more jobs do you want from it?', kind: 'number', def: 20, min: 1, max: 5000 },
      { key: 'budget', label: 'Money a month for marketing', kind: 'money', def: 1000, min: 0, max: 1_000_000 },
      { key: 'leads', label: 'Leads a month now', kind: 'number', def: 20, min: 0, max: 100_000 },
      { key: 'avgJob', label: 'Average job', kind: 'money', def: 600, min: 1, max: 10_000_000 },
      { key: 'close', label: 'How many quotes turn into jobs (%)', kind: 'percent', def: 30, min: 1, max: 100 },
      { key: 'area', label: 'Service area', kind: 'text', def: '' },
      { key: 'days', label: 'How long (days)', kind: 'number', def: 90, min: 14, max: 365 },
    ],
    outcomes: ['New lead', 'Quoted', 'Booked', 'Lost'],
    methods: ['Call', 'Text', 'Email', 'Visit', 'Ad'],
    variants: {
      customers: {
        label: 'New customers', about: 'Be easy to find, a paid push in your area, and fast follow-up.',
        phases: [READY,
          { title: 'Be findable', day: 21, tasks: [
            T('Fill in the Google Business Profile: services, 10+ photos, service area', 'office', 10),
            T('Put a quote form on the website that sends leads into Contacts', 'office', 14),
            T('Ask the last 20 happy customers for a review (Local Services Ads want 5+ to rank)', 'office', 21, { action: 'email' }),
          ], watch: 'Profile views and calls from the profile; reviews (aim for 5+ to show in Local Services Ads).' },
          { title: 'Paid push', day: 84, tasks: [
            T('Start Google Local Services Ads or search ads in your area, at what you can pay per lead', 'owner', 14),
            T('Truck signs, yard signs and door hangers near every job', 'lead', 21),
            T('Look at cost per booked job; move money to what books, away from what doesn’t', 'owner', 45),
          ], watch: 'Leads, cost per lead, cost per booked job. Home services pay about $91 a lead on search ads (2025), roofing ~$228.' },
          { title: 'Follow up fast', day: 90, tasks: [
            T('Reply to every lead the same day (an automation: new lead → task + text)', 'office', 10),
            T('Follow up every quote at 2 and 7 days', 'office', 14),
          ], watch: 'Booking rate (landing pages ~10%). Slow replies lose the job.' },
          REVIEW([30, 60, 90])],
        wrong: ['Judging by cost per lead alone, not cost per booked job', 'Slow replies to leads', 'No lead source tracked, so nobody knows what worked'],
      },
      season: {
        label: 'Work in a slow season', about: 'A pre-season offer, past customers first, then the area.',
        phases: [READY,
          { title: 'Pick the offer', day: 14, tasks: [
            T('Pick a pre-season tune-up or early-bird price, with an end date', 'owner', 10),
            T('Plan the next season about 2 months ahead (e.g. A/C tune-ups Feb–Mar, furnace Oct–Nov)', 'owner', 14),
          ] },
          { title: 'Tell past customers', day: 35, tasks: [
            T('Email past customers the offer', 'office', 21, { action: 'email' }),
            T('Text past customers the offer', 'office', 28),
            T('One more reminder before the offer ends', 'office', 35, { action: 'email' }),
          ], watch: 'Replies and tune-ups booked from past customers.' },
          { title: 'Tell the area', day: 56, tasks: [
            T('Postcard 1 to the service area', 'office', 35),
            T('Postcard 2, a few weeks later (repetition is what works)', 'office', 49),
            T('Ads in the area while the offer runs', 'owner', 42),
          ] },
          { title: 'Book and serve', day: 84, tasks: [
            T('Book every reply the same day', 'office', 60),
            T('Note repair or replacement work found on tune-ups', 'lead', 75),
            T('Offer a maintenance plan on every visit', 'lead', 84),
          ], watch: 'Tune-ups booked, revenue, work found during tune-ups, maintenance plans sold.' },
          REVIEW([45, 90])],
        wrong: ['Starting when the season has already started', 'One mailing only'],
      },
      reviews: {
        label: 'Reviews', about: 'Ask after every job, answer every review.',
        phases: [READY,
          { title: 'Ask everyone', day: 84, tasks: [
            T('Send a review request right after each finished job, with one reminder', 'office', 10, { action: 'email', description: 'From the business directly. Never pay for reviews or only ask the happy ones (Google’s rules).' }),
            T('Ask the last 20 customers too', 'office', 14, { action: 'email' }),
          ], watch: 'About 30% act on a good request; businesses that ask have about twice the reviews (122 vs 53).' },
          { title: 'Answer every review', day: 90, tasks: [
            T('Answer every review within 2 days', 'owner', 30),
          ] },
          REVIEW([30, 60, 90])],
        wrong: ['Asking days later instead of right after the job', 'Paying for or filtering reviews'],
      },
      past: {
        label: 'Past customers coming back', about: 'Customers with no work in 6 months, a reason to book, 3 touches at most.',
        phases: [READY,
          { title: 'Build the list', day: 10, tasks: [
            T('List customers with no work in 180+ days (Contacts)', 'office', 9),
            T('Write a short “it’s been a while” message with a reason to book (tune-up due, 10% off, season coming)', 'owner', 10),
          ] },
          { title: 'Reach out', day: 30, tasks: [
            T('Text and email the list', 'office', 14, { action: 'email' }),
            T('Second touch to those who didn’t reply', 'office', 21, { action: 'email' }),
            T('Last touch, then mark the rest cold', 'office', 28),
          ], watch: 'Replies and jobs booked. Published results are vendor claims: measure your own.' },
          { title: 'Book', day: 84, tasks: [
            T('Book every reply the same day', 'office', 30),
            T('Offer a maintenance plan to everyone who books', 'lead', 60),
          ] },
          REVIEW([30, 90])],
        wrong: ['More than 3 touches', 'No reason to book in the message'],
      },
      service: {
        label: 'Customers for a new service', about: 'Make it real, tell past customers, tell the area, then the first 10 jobs.',
        phases: [READY,
          { title: 'Make it real', day: 21, tasks: [
            T('Set the price', 'owner', 10),
            T('Write its job checklist (a kind of job with its own starting steps)', 'lead', 14),
            T('Photos of it done', 'lead', 21),
          ] },
          { title: 'Tell past customers', day: 35, tasks: [
            T('Email and text past customers about the new service', 'office', 28, { action: 'email' }),
          ] },
          { title: 'Tell the area', day: 56, tasks: [
            T('Add it to the Google Business Profile and website', 'office', 35),
            T('Ads or postcards in the area', 'owner', 42),
          ] },
          { title: 'First 10 jobs', day: 84, tasks: [
            T('A photo and a review request on each of the first 10 jobs', 'lead', 84, { action: 'email' }),
            T('Fix the price and checklist from what the first jobs taught you', 'owner', 84),
          ], watch: 'Jobs booked for the new service, its average job, callbacks.' },
          REVIEW([45, 90])],
        wrong: ['Telling the area before the service is ready', 'No photos of it done'],
      },
    },
  },
  scaling: {
    name: 'Scaling', icon: '📈', about: 'Hire and train, write the systems down, get off the tools, or a second crew.',
    ask: 'What’s holding you back from doing more work?',
    questions: [
      { key: 'people', label: 'People now', kind: 'number', def: 3, min: 1, max: 10_000 },
      { key: 'jobsWeek', label: 'Jobs a week', kind: 'number', def: 10, min: 0, max: 100_000 },
      { key: 'ownerJobs', label: 'How many of those you work on', kind: 'number', def: 8, min: 0, max: 100_000 },
      { key: 'ownerHours', label: 'Hours you work a week', kind: 'number', def: 55, min: 1, max: 120 },
      { key: 'hires', label: 'People to hire', kind: 'number', def: 1, min: 0, max: 100, only: ['hire', 'crew'] },
      { key: 'days', label: 'How long (days)', kind: 'number', def: 90, min: 30, max: 365 },
    ],
    outcomes: ['Applied', 'Screened', 'Ride-along', 'Hired', 'Passed'],
    methods: ['Call', 'Email', 'Meeting'],
    variants: {
      hire: {
        label: 'Not enough people: hire and train', about: 'Write the job, find people, a named mentor for the first 30 days, solo by day 90.',
        phases: [
          { title: 'Before you hire', day: 14, tasks: [
            T('Write the job: duties, hours, pay range, who they report to', 'owner', 5),
            T('First W-2 hire: register as an employer with the state', 'owner', 14),
          ] },
          { title: 'Find people', day: 42, tasks: [
            T('Post the job', 'office', 16),
            T('Short phone screen with each applicant', 'owner', 30),
            T('A working interview or ride-along with the best ones', 'mentor', 40),
          ], watch: 'Applicants, screens, ride-alongs, days to hire.' },
          { title: 'First 30 days', day: 72, tasks: [
            T('First day: paperwork (I-9 within 3 business days), tools, truck, Kloomie account', 'office', 44),
            T('Days 1–2 they watch; days 3–5 they do parts of jobs, supervised', 'mentor', 49),
            T('Ride-alongs on the calendar with their named mentor (not just “planned”)', 'mentor', 44),
            T('30-day check-in', 'owner', 72),
          ], watch: 'Most new techs decide whether to stay in the first 30 days.' },
          { title: 'Days 31–90', day: 90, tasks: [
            T('Solo jobs, with a tech check sign-off before each job closes', 'lead', 80),
            T('60-day check-in', 'owner', 85),
            T('90-day check-in: still here, callbacks, what to fix in how you train', 'owner', 90),
          ], watch: 'Days to first solo job, callbacks, still here at 90 days.' }],
        wrong: ['Ride-alongs that are only “planned”', 'No written expectations', 'Nobody to ask'],
      },
      systems: {
        label: 'It’s all in your head: write the systems down', about: 'List what you do, pick the 5 that matter, write them, try them, lock them.',
        phases: [
          { title: 'List what you do', day: 7, tasks: [
            T('List every task for one week; mark the ones that need judgement', 'owner', 7),
          ] },
          { title: 'Pick the 5 that matter', day: 10, tasks: [
            T('Pick the first five (usually: answering a lead, quoting, the job itself, closing out a job, getting paid)', 'owner', 10),
          ] },
          { title: 'Write them', day: 42, tasks: [
            T('One page each as an SOP, with the checklist people actually tick', 'owner', 42, { description: 'Folders & Docs → SOPs.' }),
          ] },
          { title: 'Try them', day: 56, tasks: [
            T('Someone else runs each one while you watch; note what they trip on', 'lead', 56),
          ] },
          { title: 'Fix and lock', day: 90, tasks: [
            T('Fix each SOP from the tries', 'owner', 80),
            T('Everyone reads and signs off each SOP', 'office', 90),
          ], watch: 'SOPs written, read and signed off; jobs closed without your help.' }],
        wrong: ['Writing everything at once instead of the five that matter', 'Never watching someone else use them'],
      },
      tools: {
        label: 'You’re on every job: get off the tools', about: 'See where your time goes, pick who takes over, hand over side by side.',
        phases: [
          { title: 'Where your time goes', day: 14, tasks: [
            T('Log two weeks of your time: field, office, sales', 'owner', 14),
          ] },
          { title: 'Pick who takes over', day: 28, tasks: [
            T('Pick who takes over the field; they do the job paperwork and customer calls too', 'owner', 21),
            T('Tell the crew the plan early', 'owner', 24),
            T('Promoting from the crew: hire for their old spot', 'owner', 28),
          ] },
          { title: 'Hand over side by side', day: 70, tasks: [
            T('Run jobs together, handing over a part at a time', 'lead', 56),
            T('They run jobs alone; you check the close-out', 'lead', 70),
          ], watch: 'Your field hours a week (target: down by half, then to zero), jobs run without you, callbacks.' },
          { title: 'Step back', day: 84, tasks: [
            T('Move your week to sales, money and marketing (a Marketing campaign can follow)', 'owner', 84),
          ] },
          REVIEW([45, 90])],
        wrong: ['Handing over all at once', 'Not telling the crew', 'Promoting someone without filling their old spot'],
      },
      crew: {
        label: 'More work than one crew can do: a second crew', about: 'Systems first, a crew lead, truck and tools, then side by side.',
        phases: [
          { title: 'Is it time?', day: 7, tasks: [
            T('Check for a steady backlog of 8+ weeks and enough leads to fill two crews', 'owner', 7),
          ] },
          { title: 'Systems first', day: 35, tasks: [
            T('Write the SOPs before crew 2 starts (the systems playbook)', 'owner', 35),
          ] },
          { title: 'Lead and people', day: 56, tasks: [
            T('Pick a crew lead, from inside or hired from outside (often easier)', 'owner', 42),
            T('Hire the crew', 'owner', 56),
          ] },
          { title: 'Truck and tools', day: 56, tasks: [
            T('Budget the truck, tools and 1–2 months of pay before it pays for itself', 'owner', 42),
            T('Buy or lease the truck and tools', 'office', 56),
          ] },
          { title: 'First jobs together', day: 70, tasks: [
            T('Crew 2 works jobs side by side with crew 1', 'lead', 70),
          ] },
          { title: 'Running on its own', day: 90, tasks: [
            T('Crew 2 on its own, with a sign-off on each closed job for the first month', 'lead', 90),
          ], watch: 'Jobs a week, revenue and callbacks per crew; your hours.' }],
        wrong: ['Starting crew 2 before the systems are written', 'Not enough leads for two crews'],
      },
    },
  },
};

// What a playbook offers before it's picked (the app's first screen).
export const playbookList = () => Object.entries(PLAYBOOKS).map(([key, p]) => ({
  key, name: p.name, icon: p.icon, about: p.about, ask: p.ask,
  variants: Object.entries(p.variants).map(([k, v]) => ({ key: k, label: v.label, about: v.about })),
  questions: p.questions.map(({ key: k, label, kind, def, only }) => ({ key: k, label, kind, def, ...(only ? { only } : {}) })),
}));

// The team's answers, each a number in range or its default (text kept short).
function answersOf(p, variant, raw = {}) {
  const out = {};
  for (const q of p.questions) {
    if (q.only && !q.only.includes(variant)) continue;
    const v = raw?.[q.key];
    if (q.kind === 'text') { out[q.key] = String(v ?? q.def).replace(/\s+/g, ' ').trim().slice(0, 80); continue; }
    const n = Number(String(v ?? '').replace(/[$,%\s]/g, ''));
    out[q.key] = v === '' || v == null || !Number.isFinite(n) ? q.def : Math.min(q.max, Math.max(q.min, Math.round(n)));
  }
  return out;
}
const usd = (n) => '$' + Math.round(n).toLocaleString('en-US');

// The outline: what the campaign will be, from the variant and the answers. Days are fitted to how long it runs.
export function playbookOutline(key, variant, raw) {
  const p = PLAYBOOKS[key];
  const v = p?.variants[variant];
  if (!v) return null;
  const a = answersOf(p, variant, raw);
  const days = a.days, at = (d) => Math.max(0, Math.min(days, Math.round((d * days) / 90)));
  const numbers = [], targets = [];
  let goal;
  if (key === 'marketing') {
    const months = days / 30, spend = a.budget * months;
    const leadsNeeded = Math.ceil(a.jobs / (a.close / 100));
    numbers.push(['Jobs wanted', String(a.jobs)], ['Leads needed', `${leadsNeeded} at your ${a.close}% booking rate`],
      ['Money in', `${usd(a.jobs * a.avgJob)} at ${usd(a.avgJob)} a job`]);
    if (spend > 0) numbers.push(['You can pay per lead', `up to ${usd(spend / leadsNeeded)}`], ['Cost per booked job', `${usd(spend / a.jobs)} (the main measure)`],
      ['Return on spend', `${(a.jobs * a.avgJob / spend).toFixed(1)}×`]);
    goal = variant === 'reviews' ? `More reviews in ${days} days` : `${a.jobs} more booked jobs in ${days} days`;
    if (variant !== 'reviews') targets.push({ title: 'Jobs booked', kind: 'count', target: a.jobs, counts: ['Booked'] }, { title: 'Leads', kind: 'count', target: leadsNeeded, counts: null });
  } else {
    const share = a.jobsWeek ? Math.round((a.ownerJobs / a.jobsWeek) * 100) : 0;
    numbers.push(['People now', String(a.people)], ['Jobs a week', `${a.jobsWeek} (you work on ${a.ownerJobs}, ${share}%)`], ['Your hours a week', String(a.ownerHours)]);
    if (variant === 'tools') numbers.push(['Target', `your field hours down by half, then to zero; ${a.jobsWeek} jobs a week without you`]);
    if (a.hires) { numbers.push(['People to hire', String(a.hires)]); targets.push({ title: 'Hired', kind: 'count', target: a.hires, counts: ['Hired'] }); }
    goal = `${v.label.split(':').pop().trim().replace(/^./, (x) => x.toUpperCase())} in ${days} days`;
  }
  const seats = [...new Set(v.phases.flatMap((ph) => ph.tasks.map((t) => t.seat)))].map((s) => ({ id: s, ...SEATS[s] }));
  const phases = v.phases.map((ph, i) => ({
    ref: 'p' + i, title: ph.title, dueIn: at(ph.day), watch: ph.watch || '',
    tasks: ph.tasks.map((t, j) => ({ ref: `p${i}t${j}`, text: t.text, seat: t.seat, dueIn: at(t.day), ...(t.description ? { description: t.description } : {}), ...(t.action ? { action: { kind: t.action } } : {}) })),
  }));
  const brief = [
    `${goal}.`,
    ...numbers.map(([k, x]) => `${k}: ${x}`),
    key === 'marketing' ? 'Typical ranges are from vendor studies (LocaliQ, WebFX, Housecall Pro, ServiceTitan): swap in your own numbers after the first month.' : 'A 90-day push: most teams finish about half their priorities the first time and ~80% after 2–3 rounds, so plan a second round.',
  ].join('\n');
  return {
    key, variant, name: `${p.name}: ${v.label.split(':')[0]}`, goal, brief, days, answers: a, numbers, seats, targets, phases,
    strategy: v.phases.map((ph) => ph.title).join(' → '), audience: a.area ? `Customers in ${a.area}` : '',
    wrong: v.wrong || [], outcomes: p.outcomes, methods: p.methods,
  };
}
