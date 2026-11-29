// Quote and invoice templates (the owner, 2026-11-29: "a full quote and invoice builder … that edits in a pdf editor
// inside our platform", "edit their brand and image and logo"). A template is blocks on a page (client/doclayout.js);
// owners and admins make them in Money → Brand & look, pick one for quotes and one for invoices, and every quote and
// invoice can be had as a PDF in that look: the team from the app, the customer from their link. With none picked, the
// Classic layout is used.
import '../client/doclayout.js';
import { drawDoc } from './pdf.js';

const L = globalThis.DocLayout;
const MAX = 30;

export function docTemplatesModule({ db, save, rid, readJson, send, isAdmin, broadcast, imageType, logoPath, logoUrl, brandOf, docsOf, fsp, logger = console }) {
  const listOf = (ws) => (ws.docTemplates ||= []);
  const defaultsOf = (ws) => (ws.docDefaults ||= { quote: null, invoice: null });
  const out = (ws) => ({ templates: listOf(ws), defaults: defaultsOf(ws), presets: L.PRESETS.map((p) => ({ key: p.key, name: p.name })) });
  const mkId = () => rid().slice(0, 12);

  // The template a document of this kind uses: the one picked for it, else Classic.
  function templateFor(ws, kind) {
    const id = defaultsOf(ws)[kind];
    return listOf(ws).find((t) => t.id === id) || { id: null, ...L.preset('classic', mkId) };
  }
  // The team's own details every document shows (Money → Brand & look).
  function teamBits(ws) {
    const d = docsOf(ws);
    const brand = brandOf(ws);
    const sig = d.signature;
    return {
      wsName: ws.name,
      business: { ...d.business, name: d.business?.name || ws.name },
      logo: brand.logo?.id ? logoUrl(brand.logo) : null,
      accent: brand.accent || null,
      signature: sig ? { url: logoUrl(sig), name: sig.name, title: sig.title || '' } : null,
      terms: d.terms || '',
      footer: d.footer || '',
    };
  }
  // Images as bytes, for the PDF: the team's logo, signatures and template images (all under /brand/), and whatever
  // else the caller can find (a job's photos).
  const brandImg = (ws, more) => async (src) => {
    const m = /^\/brand\/([\w-]{6,64})$/.exec(src || '');
    if (m) {
      const f = ws.brand?.logo?.id === m[1] ? ws.brand.logo : (ws.docsFiles || []).find((x) => x.id === m[1]);
      if (!f) return null;
      return { bytes: await fsp.readFile(logoPath(f)), mime: f.mime };
    }
    return more ? more(src) : null;
  };
  async function pdf(ws, kind, data, more, tpl = null) {
    const t = tpl || templateFor(ws, kind);
    const lay = L.layout(t, { ...teamBits(ws), ...data, kind });
    return Buffer.from(await drawDoc(lay, brandImg(ws, more), { title: [data.number, data.title].filter(Boolean).join(' · ') || kind }));
  }
  const sendPdf = (res, bytes, name, inline = true) => {
    res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${String(name).replace(/[^\w.\- ]+/g, '').slice(0, 80) || 'document'}.pdf"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(bytes);
  };

  // /api/money-templates…: owners and admins.
  async function route(req, res, ws, auth, parts) {
    const [, id, sub] = parts;
    const m = req.method;
    if (!isAdmin(auth)) return send(res, 403, { error: 'Only team owners and admins can change quote and invoice templates.' });
    const list = listOf(ws);
    const changed = () => { save(); broadcast(ws.id, { type: 'docTemplates' }); };
    if (!id && m === 'GET') return send(res, 200, out(ws));
    if (!id && m === 'POST') {
      const body = await readJson(req, 200_000);
      if (list.length >= MAX) return send(res, 400, { error: `Keep it to ${MAX} templates.` });
      let t;
      try { t = body.template ? L.clean(body.template, mkId) : L.preset(body.preset, mkId); } catch (e) { return send(res, e.status || 400, { error: e.message }); }
      if (body.name) t.name = String(body.name).trim().slice(0, 80) || t.name;
      if (['quote', 'invoice', 'any'].includes(body.kind)) t.kind = body.kind;
      const x = { id: mkId(), ...t, createdAt: Date.now(), updatedAt: Date.now(), by: auth.memberId };
      list.push(x);
      changed();
      return send(res, 200, { template: x, ...out(ws) });
    }
    if (id === 'default' && m === 'PUT') {
      const body = await readJson(req);
      if (!['quote', 'invoice'].includes(body.kind)) return send(res, 400, { error: 'Pick quotes or invoices.' });
      if (body.id != null && !list.some((t) => t.id === body.id)) return send(res, 404, { error: 'No such template.' });
      defaultsOf(ws)[body.kind] = body.id || null;
      changed();
      return send(res, 200, out(ws));
    }
    // An image to place on a template: PNG or JPEG (what a PDF takes), kept like a signature, so it stays served.
    if (id === 'image' && m === 'POST') {
      const body = await readJson(req, 3_000_000);
      const buf = Buffer.from(String(body.data || '').replace(/^data:[^,]*,/, ''), 'base64');
      const mime = imageType(buf);
      if (!['image/png', 'image/jpeg'].includes(mime)) return send(res, 400, { error: 'Use a PNG or JPEG image.' });
      if (buf.length > 2_000_000) return send(res, 400, { error: 'Keep the image under 2 MB.' });
      const f = { id: rid(), mime };
      await fsp.writeFile(logoPath(f), buf);
      ws.docsFiles = [...(ws.docsFiles || []), f];
      save();
      return send(res, 200, { src: logoUrl(f) });
    }
    // A sample PDF of a template (saved, or as it is in the designer), with the team's details and pretend lines.
    if (id === 'preview' && m === 'POST') {
      const body = await readJson(req, 200_000);
      let t;
      try { t = L.clean(body.template, mkId); } catch (e) { return send(res, e.status || 400, { error: e.message }); }
      const kind = body.kind === 'invoice' ? 'invoice' : 'quote';
      // Pretend lines and customer; the team's own name, details, logo, signature and terms.
      const { business, wsName, signature, terms, ...s } = L.sample(kind);
      return sendPdf(res, await pdf(ws, kind, { ...s, terms: teamBits(ws).terms || terms }, null, t), `${t.name} sample`);
    }
    const t = list.find((x) => x.id === id);
    if (!t) return send(res, 404, { error: 'No such template.' });
    if (!sub && m === 'PATCH') {
      const body = await readJson(req, 200_000);
      let c;
      try { c = L.clean({ ...t, ...body, blocks: body.blocks ?? t.blocks }, mkId); } catch (e) { return send(res, e.status || 400, { error: e.message }); }
      Object.assign(t, c, { updatedAt: Date.now() });
      changed();
      return send(res, 200, { template: t, ...out(ws) });
    }
    if (!sub && m === 'DELETE') {
      ws.docTemplates = list.filter((x) => x !== t);
      const d = defaultsOf(ws);
      for (const k of ['quote', 'invoice']) if (d[k] === t.id) d[k] = null;
      changed();
      return send(res, 200, out(ws));
    }
    if (sub === 'copy' && m === 'POST') {
      if (list.length >= MAX) return send(res, 400, { error: `Keep it to ${MAX} templates.` });
      const x = { ...structuredClone(t), id: mkId(), name: (t.name + ' copy').slice(0, 80), createdAt: Date.now(), updatedAt: Date.now(), by: auth.memberId };
      list.push(x);
      changed();
      return send(res, 200, { template: x, ...out(ws) });
    }
    return send(res, 405, { error: 'Method not allowed' });
  }

  return { route, pdf, sendPdf, templateFor, teamBits, out };
}
