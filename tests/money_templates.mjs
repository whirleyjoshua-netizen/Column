// Quote and invoice templates (the owner, 2026-11-29: "a full quote and invoice builder … that edits in a pdf editor
// inside our platform", "edit their brand and image and logo"). Owners and admins make templates (blocks on a page)
// from a starting point, change them, pick one for quotes and one for invoices; every invoice and quote is had as a PDF
// in that look, by the team (/api/invoices/:id/pdf) and by the customer (/i/:token/pdf, /q/:token/pdf), and the
// customer's page links to it. Members can't change templates. What can't be placed is refused.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/money_templates';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5571, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const env = { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1', NODE_ENV: 'test' };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env, stdio: ['ignore', 'pipe', 'pipe'] });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
let up = false;
for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(B + '/api/health')).ok; } catch {} if (!up) await sleep(150); }
if (!up) { console.log('FAIL the server didn’t start\n' + srv.log.slice(-2000)); process.exit(1); }
const call = (tok) => async (m, p, body) => {
  const r = await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await r.arrayBuffer());
  let json = null; try { json = JSON.parse(buf.toString()); } catch {}
  return { status: r.status, body: json, buf, type: r.headers.get('content-type') || '', disp: r.headers.get('content-disposition') || '' };
};
// Text in a PDF from pdf-lib is drawn as hex strings.
// Everything in a PDF's streams, inflated.
const plain = (buf) => {
  const raw = buf.toString('latin1');
  let out = raw;
  for (const m of raw.matchAll(/stream\r?\n/g)) {
    const start = m.index + m[0].length, end = raw.indexOf('endstream', start);
    try { out += zlib.inflateSync(buf.subarray(start, end)).toString('latin1'); } catch {}
  }
  return out;
};
const hasText = (buf, s) => plain(buf).includes('<' + Buffer.from(s, 'latin1').toString('hex').toUpperCase() + '>');
const pages = (buf) => (plain(buf).match(/\/Type \/Page\b(?!s)/g) || []).length;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'Docs ' + t, name: 'Rico Vega', email: `rico${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const rico = call(r.body.token);
  let st = (await rico('GET', '/state')).body;
  const sam = call((await call()('POST', '/auth', { mode: 'join', workspace: 'Docs ' + t, code: st.workspace.inviteCode, name: 'Sam Reed', email: `sam${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' })).body.token);
  await rico('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true, bills: true } });
  await rico('PATCH', '/docs-settings', { business: { name: 'Acme Remodeling', phone: '(775) 555-0100' }, terms: 'Net 15.' });

  // 1. Templates: the starting points, make one, change it, copy, defaults.
  r = await rico('GET', '/money-templates');
  ok(r.status === 200 && r.body.templates.length === 0 && r.body.presets.map((p) => p.key).join() === 'classic,band,simple' && r.body.defaults.quote === null, 'none yet, three starting points: ' + JSON.stringify(r.body?.presets));
  r = await rico('POST', '/money-templates', { preset: 'band', name: 'Acme bold' });
  const tp = r.body?.template;
  ok(r.status === 200 && tp?.name === 'Acme bold' && tp.blocks.some((b) => b.type === 'lines') && tp.blocks.some((b) => b.type === 'band'), 'a template from Bold band, with its blocks');
  const blocks = [...tp.blocks, { id: 'note1', type: 'text', x: 36, y: 700, w: 300, h: 20, s: { text: 'Thanks, {customer}!', size: 12, bold: true, color: '#AA2200' } }];
  r = await rico('PATCH', `/money-templates/${tp.id}`, { blocks, accent: '#0E7C66', size: 'a4', kind: 'invoice' });
  const t2 = r.body?.template;
  ok(r.status === 200 && t2.size === 'a4' && t2.accent === '#0e7c66' && t2.kind === 'invoice' && t2.blocks.find((b) => b.id === 'note1')?.s?.color === '#aa2200', 'changed: A4, a colour, for invoices, and a text block');
  for (const [body, why] of [
    [{ blocks: 'x' }, 'blocks that aren’t a list'],
    [{ blocks: Array.from({ length: 61 }, (_, i) => ({ type: 'text', x: 0, y: i, w: 10, h: 10 })) }, 'over 60 blocks'],
    [{ blocks: [{ type: 'image', x: 0, y: 0, w: 10, h: 10, s: { src: 'https://evil.test/x.png' } }] }, 'an image from outside'],
  ]) ok((await rico('PATCH', `/money-templates/${tp.id}`, body)).status === 400, 'refused: ' + why);
  r = await rico('PATCH', `/money-templates/${tp.id}`, { blocks: [...blocks, { type: 'nonsense', x: 1, y: 1, w: 1, h: 1 }, { type: 'text', x: -50, y: 5000, w: 9999, h: 20, s: { text: 'far', onclick: 'x' } }] });
  const far = r.body?.template?.blocks?.find((b) => b.s?.text === 'far');
  ok(r.status === 200 && !r.body.template.blocks.some((b) => b.type === 'nonsense') && far && far.x === 0 && far.y <= 842 && far.w <= 595 && !('onclick' in far.s), 'unknown blocks are dropped, a block is kept on the page, unknown settings dropped');
  await rico('PATCH', `/money-templates/${tp.id}`, { blocks });
  r = await rico('POST', '/money-templates/image', { data: PNG });
  ok(r.status === 200 && /^\/brand\/[\w-]+$/.test(r.body?.src || ''), 'an image is uploaded to place on a template: ' + r.body?.src);
  const img = r.body.src;
  ok((await fetch(B + img)).status === 200, 'and is served');
  ok((await rico('POST', '/money-templates/image', { data: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' })).status === 400, 'a GIF is refused (a PDF can’t take it)');
  r = await rico('POST', `/money-templates/${tp.id}/copy`);
  ok(r.status === 200 && r.body.template.name === 'Acme bold copy' && r.body.templates.length === 2, 'a copy');
  const copyId = r.body.template.id;
  ok((await rico('PUT', '/money-templates/default', { kind: 'invoice', id: tp.id })).body?.defaults?.invoice === tp.id, 'Acme bold is the invoice template');
  ok((await rico('PUT', '/money-templates/default', { kind: 'quote', id: copyId })).body?.defaults?.quote === copyId, 'its copy is the quote template');
  ok((await rico('PUT', '/money-templates/default', { kind: 'quote', id: 'nope' })).status === 404, 'not a template that isn’t there');

  // 2. A sample PDF from the designer.
  r = await rico('POST', '/money-templates/preview', { template: { ...t2, blocks: [...blocks, { type: 'image', x: 400, y: 680, w: 100, h: 60, s: { src: img } }] }, kind: 'invoice' });
  ok(r.status === 200 && r.type === 'application/pdf' && r.buf.subarray(0, 5).toString() === '%PDF-' && hasText(r.buf, 'Acme Remodeling') && hasText(r.buf, 'INVOICE') && hasText(r.buf, 'Thanks, Jordan Lee!'), 'a sample PDF: the team’s name, the heading, the text with its {customer} filled in');

  // 3. An invoice as a PDF, team and customer.
  const c = (await rico('POST', '/contacts', { name: 'Ann Olsen', email: `ann${t}@t.test`, address: '9 Elm St' })).body;
  const rows = Array.from({ length: 45 }, (_, i) => ({ desc: `Line ${i + 1}: drywall patch and paint in the hallway`, qty: 1, price: 25 })); // dollars, as the app sends them
  const inv = (await rico('POST', '/invoices', { contactId: c.id ?? c.contact?.id, title: 'Hallway', lines: { rows } })).body;
  r = await rico('GET', `/invoices/${inv.id}/pdf`);
  ok(r.status === 200 && r.type === 'application/pdf' && /attachment; filename="INV-\d+\.pdf"/.test(r.disp), 'the team downloads the invoice as a PDF: ' + r.disp);
  ok(hasText(r.buf, 'Ann Olsen') && hasText(r.buf, 'Line 45: drywall patch and paint in the hallway') && hasText(r.buf, '$1,125.00') && hasText(r.buf, 'Thanks, Ann Olsen!'), 'with the customer, every line, the total and the template’s own text');
  ok(pages(r.buf) >= 2, '45 lines carry on over pages: ' + pages(r.buf));
  ok((await sam('GET', `/invoices/${inv.id}/pdf`)).status === 403, 'a member without Invoices gets no PDF');
  r = await rico('POST', `/invoices/${inv.id}/send`, { channel: 'email' });
  const sent = (await rico('GET', `/invoices/${inv.id}`)).body;
  const tok = sent?.url?.split('/i/')[1];
  ok(!!tok, '(setup) the invoice has its link: ' + r.status + ' ' + (r.body?.error || ''));
  const pageHtml = await (await fetch(`${B}/i/${tok}`)).text();
  ok(pageHtml.includes(`/i/${tok}/pdf`), 'the customer’s invoice page links to its PDF');
  ok(pageHtml.includes('class="sheet"') && pageHtml.includes('dl-page') && pageHtml.includes('Thanks, Ann Olsen!') && pageHtml.includes('cqw'), 'with an invoice template picked, the customer’s page is the invoice in it, filling the width');
  const cp = await fetch(`${B}/i/${tok}/pdf`);
  const cbuf = Buffer.from(await cp.arrayBuffer());
  ok(cp.status === 200 && cp.headers.get('content-type') === 'application/pdf' && hasText(cbuf, 'Ann Olsen'), 'and the customer gets it there');
  ok((await fetch(`${B}/i/nottoken123/pdf`)).status === 404, 'a wrong link gets nothing');

  // 4. A quote as a PDF, in the quote template (the copy, Letter, no text block change).
  const bp = (await rico('POST', '/projects', { template: 'bids', name: 'Estimating' })).body;
  const T = Object.fromEntries(bp.types.map((x) => [x.key, x]));
  const q = (await rico('POST', `/projects/${bp.id}/records`, { typeId: T.quotes.id, values: { title: 'Deck', valid_until: '2099-12-31', items: { rows: [{ desc: 'Composite decking', qty: 200, unit: 'sq ft', price: 18 }] } } })).body;
  const qs = (await rico('POST', `/records/${q.id}/share`, { hours: 0 })).body;
  const qtok = qs?.share?.token;
  const qhtml = await (await fetch(`${B}/q/${qtok}`)).text();
  ok(qhtml.includes(`/q/${qtok}/pdf`), 'the customer’s quote page links to its PDF');
  ok(qhtml.includes('class="sheet"') && qhtml.includes('Composite decking') && /<form class="accept"/.test(qhtml), 'the quote page is the quote in its template, with Accept under it');
  const qp = await fetch(`${B}/q/${qtok}/pdf`);
  const qbuf = Buffer.from(await qp.arrayBuffer());
  ok(qp.status === 200 && hasText(qbuf, 'QUOTE') && hasText(qbuf, 'Composite decking') && hasText(qbuf, '$3,600.00') && hasText(qbuf, 'Net 15.'), 'the quote PDF: heading, line, total, the team’s terms');

  // A quote with an add-on, in its template: the add-on is ticked below, not printed on the sheet.
  const q3 = (await rico('POST', `/projects/${bp.id}/records`, { typeId: T.quotes.id, values: { title: 'Fence', valid_until: '2099-12-31', items: { rows: [{ desc: 'Cedar fence', qty: 1, price: 2000 }, { desc: 'Gate upgrade', qty: 1, price: 300, optional: true }] } } })).body;
  const q3tok = (await rico('POST', `/records/${q3.id}/share`, { hours: 0 })).body?.share?.token;
  const h3 = await (await fetch(`${B}/q/${q3tok}`)).text();
  const sheetPart = h3.slice(h3.indexOf('class="sheet"'), h3.indexOf('class="addons"'));
  ok(h3.includes('class="addons"') && /data-add="30000"/.test(h3) && !sheetPart.includes('Gate upgrade') && sheetPart.includes('Cedar fence'), 'an add-on is a box to tick under the sheet, not a line on it');
  const q3pdf = Buffer.from(await (await fetch(`${B}/q/${q3tok}/pdf`)).arrayBuffer());
  ok(hasText(q3pdf, 'Gate upgrade (optional)'), 'the PDF lists it as optional');
  // One quote in its own template.
  const simple = (await rico('POST', '/money-templates', { preset: 'simple' })).body.template; // Letter; the quote template is A4
  r = await rico('PUT', '/money-templates/for', { recordId: q3.id, id: simple.id });
  ok(r.status === 200 && r.body.id === simple.id && r.body.for[q3.id] === simple.id, 'one quote can use its own template');
  const h3b = await (await fetch(`${B}/q/${q3tok}`)).text();
  ok(h3b.includes('aspect-ratio:612/') && h3.includes('aspect-ratio:595/'), 'and its page follows it (Letter, not the A4 quote template)');
  ok((await rico('PUT', '/money-templates/for', { recordId: 'nope', id: simple.id })).status === 404 && (await rico('PUT', '/money-templates/for', { recordId: q3.id, id: 'nope' })).status === 404, 'not for a quote or template that isn’t there');
  ok((await sam('PUT', '/money-templates/for', { recordId: q3.id, id: null })).status === 403, 'members can’t change it');
  await rico('PUT', '/money-templates/for', { recordId: q3.id, id: null });

  // 5. Members can't change templates; deleting one clears it as a default.
  ok((await sam('GET', '/money-templates')).status === 403 && (await sam('POST', '/money-templates', { preset: 'classic' })).status === 403, 'members can’t see or make templates');
  r = await rico('DELETE', `/money-templates/${copyId}`);
  ok(r.status === 200 && r.body.defaults.quote === null && r.body.templates.length === 2, 'deleting the quote template: quotes go back to Classic');
  const qp2 = await fetch(`${B}/q/${qtok}/pdf`);
  ok(qp2.status === 200, 'and still have a PDF');
  const qh2 = await (await fetch(`${B}/q/${qtok}`)).text();
  ok(!qh2.includes('class="sheet"') && qh2.includes('<table>') && qh2.includes('Composite decking'), 'with no quote template picked, the quote page keeps its own look');
} catch (e) {
  ok(false, 'threw: ' + (e.stack || e));
} finally {
  srv.kill();
}
if (fails) console.log(srv.log.slice(-1500));
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
