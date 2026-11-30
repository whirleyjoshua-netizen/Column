// Editing any PDF (the owner, 2026-11-29: "if we build a pdf editor we'll be able to use it for multiple purposes").
// Saving a copy of a PDF can now put on it: text in a colour and bold, white-out over what's there, a box, a highlight,
// a line and a picture; and change its pages: turn them, take some out, put them in another order, and add pages from
// another PDF the person can see. The original stays as it was. What isn't allowed is refused.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/pdf_edit';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5576, B = `http://127.0.0.1:${PORT}`;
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
  return { status: r.status, body: await r.json().catch(() => null) };
};
const plain = (buf) => {
  const raw = buf.toString('latin1');
  let out = raw;
  for (const m of raw.matchAll(/stream\r?\n/g)) {
    const start = m.index + m[0].length, end = raw.indexOf('endstream', start);
    try { out += zlib.inflateSync(buf.subarray(start, end)).toString('latin1'); } catch {}
  }
  return out;
};
const hex = (s) => '<' + Buffer.from(s, 'latin1').toString('hex').toUpperCase() + '>';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const t = Date.now();
try {
  let r = await call()('POST', '/auth', { mode: 'create', workspace: 'PE ' + t, name: 'Ada', email: `ada${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' });
  const ada = call(r.body.token);
  const tok = r.body.token;
  const para = (text) => ({ t: 'p', runs: [{ text }] });
  // A long one (two pages or more) and a short one to add pages from.
  const big = (await ada('POST', '/docs/pdf', { name: 'Contract', blocks: [{ t: 'h1', runs: [{ text: 'Contract' }] }, ...Array.from({ length: 90 }, (_, i) => para(`Clause ${i + 1}: the work is done to code and cleaned up after.`))] })).body;
  const small = (await ada('POST', '/docs/pdf', { name: 'Permit', blocks: [{ t: 'h1', runs: [{ text: 'Permit page' }] }] })).body;
  ok(!!big?.id && !!small?.id, '(setup) two PDFs');
  const fileOf = async (item) => Buffer.from(await (await fetch(`${B}/api/files/${item.id}`, { headers: { authorization: 'Bearer ' + tok } })).arrayBuffer());
  const orig = await fileOf(big);
  const pagesIn = (buf) => (plain(buf).match(/\/Type\s*\/Page\b(?!s)/g) || []).length;
  const n0 = pagesIn(orig);
  ok(n0 >= 2, 'the contract has more than one page: ' + n0);

  // 1. The new marks.
  r = await ada('POST', `/pdf/${big.id}/save`, { marks: [
    { type: 'text', page: 0, x: 72, y: 700, w: 200, h: 20, text: 'APPROVED', size: 18, bold: true, color: '#C0392B' },
    { type: 'white', page: 0, x: 72, y: 640, w: 300, h: 30 },
    { type: 'box', page: 0, x: 60, y: 600, w: 320, h: 40, color: '#1F6FEB', width: 2 },
    { type: 'hl', page: 0, x: 72, y: 560, w: 200, h: 14 },
    { type: 'line', page: 0, x: 72, y: 540, w: 300, h: 4, color: '#16161A' },
    { type: 'img', page: 0, x: 400, y: 680, w: 120, h: 60, src: PNG },
  ] });
  ok(r.status === 200 && /\(edited\)\.pdf$/.test(r.body?.name || ''), 'saved as a new copy, “(edited)”: ' + (r.body?.name || r.body?.error));
  const ed = await fileOf(r.body);
  const pe = plain(ed);
  ok(pe.includes(hex('APPROVED')) && /0\.75\d* 0\.22\d* 0\.16\d* rg/.test(pe), 'the text is on it, in its colour');
  ok(/HelveticaBold|Helvetica-Bold/.test(pe), 'in bold');
  ok(/1 1 1 rg/.test(pe), 'the white-out covers what was there');
  ok(/0\.12\d* 0\.43\d* 0\.92\d* RG/.test(pe), 'the box is outlined in its colour');
  ok(/\/ca 0\.4|\/CA 0\.4/.test(pe), 'the highlight is see-through');
  ok(/\/Subtype\s*\/Image/.test(pe), 'and the picture is placed');
  ok(pagesIn(await fileOf(big)) === n0 && (await fileOf(big)).equals(orig), 'the original is as it was');
  for (const [marks, why] of [
    [[{ type: 'img', page: 0, x: 1, y: 1, w: 10, h: 10, src: 'https://evil.test/x.png' }], 'a picture from outside'],
    [[{ type: 'img', page: 0, x: 1, y: 1, w: 10, h: 10, src: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' }], 'a GIF'],
    [[{ type: 'scribble', page: 0, x: 1, y: 1, w: 10, h: 10 }], 'an unknown kind of mark'],
  ]) ok((await ada('POST', `/pdf/${big.id}/save`, { marks })).status === 400, 'refused: ' + why);

  // 2. Pages: the permit's page first, then the contract's page 2 turned, page 1, and the rest left out.
  r = await ada('POST', `/pdf/${big.id}/save`, { pages: [{ from: small.id, n: 0 }, { n: 1, rot: 90 }, { n: 0 }] });
  ok(r.status === 200, 'pages put in a new order, one turned, one added from the permit: ' + (r.body?.error || ''));
  const ar = await fileOf(r.body);
  const pa = plain(ar);
  ok(pagesIn(ar) === 3, 'three pages: ' + pagesIn(ar));
  ok(/\/Rotate 90/.test(pa), 'one of them turned');
  ok(pa.indexOf(hex('Permit page').slice(0, 12)) !== -1 || /Permit/.test(pa), 'the permit’s page is in it');
  for (const [pages, why, code] of [
    [[], 'no pages at all', 400],
    [[{ n: 999 }], 'a page that isn’t there', 400],
    [[{ from: 'nope', n: 0 }], 'pages from a PDF that isn’t there', 404],
  ]) ok((await ada('POST', `/pdf/${big.id}/save`, { pages })).status === code, 'refused: ' + why);
  // Someone else's PDF can't be added from.
  const other = await call()('POST', '/auth', { mode: 'create', workspace: 'Other ' + t, name: 'Bo', email: `bo${t}@t.test`, password: 'longenough2', device: 'Mac', deviceId: 'd2' });
  const bo = call(other.body.token);
  const theirs = (await bo('POST', '/docs/pdf', { name: 'Theirs', blocks: [para('Not yours')] })).body;
  ok((await ada('POST', `/pdf/${big.id}/save`, { pages: [{ n: 0 }, { from: theirs.id, n: 0 }] })).status === 404, 'refused: pages from another team’s PDF');
  // Marks and pages together.
  r = await ada('POST', `/pdf/${big.id}/save`, { marks: [{ type: 'text', page: 1, x: 72, y: 700, w: 200, h: 20, text: 'Page two note', size: 12 }], pages: [{ n: 1 }] });
  const both = await fileOf(r.body);
  ok(r.status === 200 && pagesIn(both) === 1 && plain(both).includes(hex('Page two note')), 'a note on page 2, then only page 2 kept: the note goes with it');
} catch (e) {
  ok(false, 'threw: ' + (e.stack || e));
} finally {
  srv.kill();
}
if (fails) console.log(srv.log.slice(-1500));
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
