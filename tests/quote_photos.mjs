// Photos on a quote (the owner, 2026-11-29: shown when the quote is set to). A quote's price lines can say "show the
// job's photos": the customer's page then shows the job's photos (its photo fields' pictures), each served only through
// the quote's own link (/q/:token/photo/:id), only while it's set to, and only a picture that's on that job.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const S = (await import('node:path')).resolve(process.argv[2] || '.');
const DIR = S + '/dk/quote_photos';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const PORT = 5512, B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const srv = spawn('node', ['index.js'], { cwd: new URL('../server', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT), PUBLIC_URL: B, DATA_DIR: DIR, MAIL_OUTBOX: '1', RESEND_API_KEY: '', DATABASE_URL: '', STRIPE_SECRET_KEY: '', SKIP_SETUP: '1', NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.log = ''; srv.stdout.on('data', (d) => (srv.log += d)); srv.stderr.on('data', (d) => (srv.log += d));
for (let i = 0; i < 200; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(150); }
const t = Date.now();
try {
  const auth = await (await fetch(B + '/api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'create', workspace: 'Pho ' + t, name: 'Dana Brooks', email: `dana${t}@t.test`, password: 'longenough1', device: 'Mac', deviceId: 'd1' }) })).json();
  const api = async (m, p, body) => (await fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth.token }, body: body ? JSON.stringify(body) : undefined })).json();
  const up = async (name) => (await fetch(`${B}/api/upload?name=${name}&type=image/png`, { method: 'PUT', headers: { authorization: 'Bearer ' + auth.token }, body: Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex') })).json();
  const st = await api('GET', '/state');
  await api('PATCH', '/workspace', { tools: { ...st.workspace.tools, projects: true } });
  const p = await api('POST', '/projects', { template: 'trades', trades: ['roofing'] });
  const tp = p.types.find((x) => x.key === 'trade_roofing');
  const beforeF = tp.fields.find((f) => f.key === 'before'), priceF = tp.fields.find((f) => f.key === 'price');
  const pic = await up('roof.png'), other = await up('elsewhere.png');
  const picId = pic.id ?? pic.item?.id, otherId = other.id ?? other.item?.id;
  const job = await api('POST', `/projects/${p.id}/records`, { typeId: tp.id, values: { job: 'Olsen reroof', [beforeF.id]: [picId], price: { rows: [{ desc: 'Reroof', qty: 1, price: 9000 }] } } });
  const sent = await api('POST', `/records/${job.id}/share`, { hours: 0 });
  const url = `${B}/q/${sent.share.token}`;
  let page = await (await fetch(url)).text();
  ok(!page.includes('/photo/'), 'a quote doesn’t show the job’s photos unless it’s set to');
  ok((await fetch(`${url}/photo/${picId}`)).status === 404, 'and its photo link doesn’t work then');
  await api('PATCH', `/records/${job.id}`, { values: { [priceF.id]: { rows: [{ desc: 'Reroof', qty: 1, price: 9000 }], photos: true } } });
  page = await (await fetch(url)).text();
  ok(page.includes(`/q/${sent.share.token}/photo/${picId}`), 'set to: the page shows the job’s photo');
  const r = await fetch(`${url}/photo/${picId}`);
  ok(r.status === 200 && /image\/png/.test(r.headers.get('content-type') || ''), 'served through the quote’s link');
  ok((await fetch(`${url}/photo/${otherId}`)).status === 404, 'a picture that isn’t on the job isn’t');
  ok((await fetch(`${B}/q/not-a-token/photo/${picId}`)).status === 404, 'nor without the quote’s link');
} catch (e) {
  ok(false, 'threw: ' + e.stack);
} finally {
  srv.kill();
  if (fails) console.log(srv.log.slice(-1500));
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
}
