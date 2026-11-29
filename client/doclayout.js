// Document layouts (the owner, 2026-11-29: "a full quote and invoice builder … that edits in a pdf editor inside our
// platform"). A template is blocks placed on a page (Letter or A4, in points from the top left): a band of colour, the
// logo, the business, a heading, dates, who it's for, the price lines, totals, terms, the signature, free text, an
// image, the job's photos, a line. layout() places a document's data in a template: blocks below a block that grew (the
// price lines, long terms) move down by as much, a block that would cross the foot of a page starts the next one, and
// the price lines carry on over pages with their header again. Text is wrapped with Helvetica's own widths, so the
// designer, the customer's page (toHtml) and the PDF (server/pdf.js drawDoc) put every line in the same place.
// One file for the browser and the server: it sets globalThis.DocLayout.
(function (root) {
  const W_REG = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
  const W_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
  const W_EXTRA = { '’': 222, '‘': 222, '“': 333, '”': 333, '–': 556, '—': 1000, '•': 350, '…': 1000, '€': 556, '·': 278, '×': 584, '°': 400, '©': 737, '®': 737, 'é': 556, 'è': 556, 'á': 556, 'à': 556, 'ñ': 556, 'ó': 556, 'ö': 556, 'ü': 556, 'í': 278 };
  const charW = (ch, bold) => {
    const c = ch.charCodeAt(0);
    if (c >= 32 && c < 127) return (bold ? W_BOLD : W_REG)[c - 32];
    return W_EXTRA[ch] ?? 556;
  };
  const textW = (s, size, bold) => { let n = 0; for (const ch of String(s)) n += charW(ch, bold); return (n * size) / 1000; };
  // Lines of at most width points; words longer than a line are broken.
  function wrap(s, size, bold, width) {
    const out = [];
    for (const para of String(s ?? '').replace(/\r\n?/g, '\n').split('\n')) {
      let line = '';
      for (const word of para.split(/(\s+)/)) {
        if (!word) continue;
        const next = line + word;
        if (textW(next, size, bold) <= width || !line.trim()) {
          if (textW(next, size, bold) <= width) { line = next; continue; }
          // one word wider than the line: break it
          let part = '';
          for (const ch of word) { if (textW(line + part + ch, size, bold) > width && (line + part).trim()) { out.push((line + part).trimEnd()); line = ''; part = ''; } part += ch; }
          line += part;
          continue;
        }
        out.push(line.trimEnd());
        line = /^\s+$/.test(word) ? '' : word;
      }
      out.push(line.trimEnd());
    }
    return out;
  }

  const SIZES = { letter: { w: 612, h: 792, name: 'Letter' }, a4: { w: 595, h: 842, name: 'A4' } };
  const MARGIN = 36;
  const INK = '#16161a', MUTED = '#6b6b76', LINE = '#e2e2e8';
  const TYPES = {
    band: { label: 'Colour band', w: 612, h: 18 },
    shape: { label: 'Box', w: 200, h: 80 },
    logo: { label: 'Logo', w: 140, h: 56 },
    business: { label: 'Your business', w: 230, h: 70 },
    heading: { label: 'Heading', w: 220, h: 50 },
    meta: { label: 'Number & dates', w: 200, h: 54 },
    client: { label: 'Customer', w: 240, h: 70 },
    lines: { label: 'Price lines', w: 540, h: 80 },
    totals: { label: 'Totals', w: 220, h: 80 },
    terms: { label: 'Terms & note', w: 540, h: 50 },
    signature: { label: 'Signature', w: 200, h: 80 },
    text: { label: 'Text', w: 240, h: 30 },
    image: { label: 'Image', w: 160, h: 100 },
    photos: { label: 'Job photos', w: 540, h: 120 },
    divider: { label: 'Line', w: 540, h: 6 },
  };
  const ALL_TYPES = Object.keys(TYPES);
  const HEX = /^#[0-9a-f]{6}$/i;

  const money = (c) => { const n = Math.round(Number(c) || 0); return (n < 0 ? '−' : '') + '$' + (Math.abs(n) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  const dayText = (d) => { if (!d) return ''; const t = new Date(String(d).slice(0, 10) + 'T12:00:00Z'); return isNaN(t) ? String(d) : t.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }); };
  const kindWord = (k) => (k === 'invoice' ? 'Invoice' : k === 'quote' ? 'Quote' : 'Document');
  // {tokens} in free text.
  function fill(s, d) {
    const map = { business: d.business?.name || d.wsName || '', customer: d.to?.name || '', number: d.number || '', title: d.title || '', total: d.totals ? money(d.totals.total) : '', balance: d.totals ? money(d.totals.balance ?? d.totals.total) : '', due: dayText(d.due), issued: dayText(d.issued), valid: dayText(d.validUntil), phone: d.business?.phone || '', email: d.business?.email || '', website: d.business?.website || '' };
    // A {token} with nothing in it leaves no stray " · " behind.
    return String(s || '').replace(/\{(\w+)\}/g, (m, k) => (k in map ? map[k] : m)).replace(/(\s*·\s*){2,}/g, ' · ').replace(/^\s*·\s*|\s*·\s*$/gm, '');
  }

  // The content of one block, laid out from its own top left: ops (rect, text, img, line) and how tall it needs to be.
  function content(b, d, accent) {
    const s = b.s || {};
    const ops = [];
    const color = HEX.test(s.color || '') ? s.color : INK;
    const align = ['left', 'center', 'right'].includes(s.align) ? s.align : 'left';
    let y = 0;
    const text = (str, size, bold, c = color, al = align, x = 0, w = b.w) => {
      const lh = size * 1.3;
      for (const ln of wrap(str, size, bold, w)) { ops.push({ t: 'text', x, y, w, size, bold: !!bold, color: c, align: al, str: ln }); y += lh; }
    };
    const small = (str) => text(String(str).toUpperCase(), 8, true, MUTED);
    switch (b.type) {
      case 'band': case 'shape': {
        const bg = HEX.test(s.bg || '') ? s.bg : b.type === 'band' ? accent : '#f4f4f7';
        ops.push({ t: 'rect', x: 0, y: 0, w: b.w, h: b.h, fill: bg, r: b.type === 'shape' ? Math.min(Number(s.radius) || 0, 30) : 0 });
        if (s.text) { y = 8; text(fill(s.text, d), Number(s.size) || 11, !!s.bold, HEX.test(s.color || '') ? s.color : b.type === 'band' ? '#ffffff' : INK, align, 10, b.w - 20); }
        return { ops, h: Math.max(b.h, y) };
      }
      case 'logo': if (d.logo) ops.push({ t: 'img', x: 0, y: 0, w: b.w, h: b.h, src: d.logo, al: align }); return { ops, h: b.h };
      case 'image': if (s.src) ops.push({ t: 'img', x: 0, y: 0, w: b.w, h: b.h, src: s.src, al: align }); return { ops, h: b.h };
      case 'business': {
        const bz = d.business || {};
        const size = Number(s.size) || 9.5;
        text(bz.name || d.wsName || '', size + 3, true);
        for (const ln of [bz.address, [bz.phone, bz.email].filter(Boolean).join(' · '), bz.website, bz.license ? 'License ' + bz.license : ''].filter(Boolean)) text(ln, size, false, MUTED);
        return { ops, h: y };
      }
      case 'heading': {
        const size = Number(s.size) || 26;
        text(s.text ? fill(s.text, d) : kindWord(d.kind).toUpperCase(), size, s.bold !== false, HEX.test(s.color || '') ? s.color : accent);
        if (s.sub !== false && (d.number || d.title)) text([d.number, d.title].filter(Boolean).join(' · '), Math.max(9, Math.round(size * 0.42)), false, HEX.test(s.color || '') ? s.color : MUTED);
        return { ops, h: y };
      }
      case 'meta': {
        const size = Number(s.size) || 9.5;
        const rows = [['Number', d.number], ['Issued', dayText(d.issued)], d.kind === 'invoice' ? ['Due', dayText(d.due)] : ['Valid until', dayText(d.validUntil)]].filter((r) => r[1]);
        for (const [k, v] of rows) {
          ops.push({ t: 'text', x: 0, y, w: b.w * 0.45, size, bold: true, color: MUTED, align: 'left', str: k });
          ops.push({ t: 'text', x: b.w * 0.45, y, w: b.w * 0.55, size, bold: false, color, align: 'right', str: v });
          y += size * 1.5;
        }
        return { ops, h: y };
      }
      case 'client': {
        const size = Number(s.size) || 10;
        small(s.label || (d.kind === 'invoice' ? 'Bill to' : 'Prepared for'));
        y += 2;
        if (d.to?.name) text(d.to.name, size + 1, true);
        for (const ln of d.to?.lines || []) text(ln, size, false, MUTED);
        return { ops, h: y };
      }
      case 'lines': return { ops: [], h: 0, table: true }; // laid out by rows in layout()
      case 'totals': {
        const t = d.totals || {};
        const size = Number(s.size) || 10;
        const row = (k, v, big) => {
          const sz = big ? size + 3 : size;
          if (big) { ops.push({ t: 'line', x1: 0, y1: y + 2, x2: b.w, y2: y + 2, color: INK, width: 1.2 }); y += 7; }
          ops.push({ t: 'text', x: 0, y, w: b.w * 0.55, size: sz, bold: !!big, color: big ? INK : MUTED, align: 'left', str: k });
          ops.push({ t: 'text', x: b.w * 0.4, y, w: b.w * 0.6, size: sz, bold: !!big, color: big ? (HEX.test(s.color || '') ? s.color : INK) : INK, align: 'right', str: v });
          y += sz * 1.55;
        };
        if (d.showPrices !== false || t.discount || t.tax) {
          row('Subtotal', money(t.subtotal));
          if (t.discount) row('Discount', '−' + money(t.discount));
          if (t.tax) row(`Tax${t.taxRate ? ` (${t.taxRate}%)` : ''}`, money(t.tax));
        }
        row('Total', money(t.total), true);
        if (t.paid) { row('Paid', '−' + money(t.paid)); row('Balance due', money(t.balance), true); }
        if (t.deposit) row('Deposit on accepting', money(t.deposit));
        return { ops, h: y };
      }
      case 'terms': {
        const size = Number(s.size) || 9;
        const parts = [[s.label || 'Terms', d.terms], ['Note', d.note]].filter((x) => x[1]);
        for (const [k, v] of parts) { small(k); y += 1; text(v, size, false); y += 6; }
        return { ops, h: y };
      }
      case 'signature': {
        small(s.label || 'Prepared by');
        y += 2;
        if (d.signature?.url) { ops.push({ t: 'img', x: 0, y, w: Math.min(b.w, 160), h: 40, src: d.signature.url, al: 'left' }); y += 42; }
        else { ops.push({ t: 'line', x1: 0, y1: y + 34, x2: Math.min(b.w, 180), y2: y + 34, color: MUTED, width: 0.6 }); y += 38; }
        if (d.signature?.name) text(d.signature.name + (d.signature.title ? ', ' + d.signature.title : ''), 9.5, false);
        return { ops, h: y };
      }
      case 'text': text(fill(s.text || 'Text', d), Number(s.size) || 11, !!s.bold); return { ops, h: y };
      case 'photos': {
        const ph = (d.photos || []).slice(0, 12);
        if (!ph.length) return { ops, h: 0 };
        const cols = Math.max(1, Math.min(6, Number(s.cols) || 4)), gap = 6, cw = (b.w - gap * (cols - 1)) / cols, ch = cw * 0.75;
        ph.forEach((src, i) => ops.push({ t: 'img', x: (i % cols) * (cw + gap), y: Math.floor(i / cols) * (ch + gap), w: cw, h: ch, src, al: 'center', cover: true }));
        return { ops, h: Math.ceil(ph.length / cols) * (ch + gap) - gap };
      }
      case 'divider': ops.push({ t: 'line', x1: 0, y1: b.h / 2, x2: b.w, y2: b.h / 2, color: HEX.test(s.color || '') ? s.color : LINE, width: Number(s.width) || 1 }); return { ops, h: b.h };
    }
    return { ops, h: b.h };
  }

  // The price lines as rows: a header, then each line's wrapped description.
  function tableRows(b, d, accent) {
    const s = b.s || {};
    const size = Number(s.size) || 9.5;
    const prices = d.showPrices !== false;
    const cols = prices ? [['Description', b.w - 230, 'left'], ['Qty', 50, 'right'], ['Price', 85, 'right'], ['Amount', 95, 'right']] : [['Description', b.w - 60, 'left'], ['Qty', 60, 'right']];
    const headBg = HEX.test(s.bg || '') ? s.bg : accent;
    const pad = 6;
    const head = { h: size * 2.2, ops: [{ t: 'rect', x: 0, y: 0, w: b.w, h: size * 2.2, fill: headBg, r: 0 }] };
    let x = 0;
    for (const [label, w, al] of cols) { head.ops.push({ t: 'text', x: x + pad, y: size * 0.6, w: w - pad * 2, size: size - 0.5, bold: true, color: '#ffffff', align: al, str: label }); x += w; }
    const rows = (d.rows || []).map((r, i) => {
      const desc = wrap(r.desc || '', size, false, cols[0][1] - pad * 2);
      const h = desc.length * size * 1.3 + size * 1.1;
      const ops = [];
      if (i % 2 && s.stripes !== false) ops.push({ t: 'rect', x: 0, y: 0, w: b.w, h, fill: '#f6f6f9', r: 0 });
      desc.forEach((ln, j) => ops.push({ t: 'text', x: pad, y: size * 0.55 + j * size * 1.3, w: cols[0][1] - pad * 2, size, bold: false, color: INK, align: 'left', str: ln }));
      const cells = [String(r.qty ?? '') + (r.unit ? ' ' + r.unit : ''), ...(prices ? [money(r.price), money(r.amount ?? Math.round((Number(r.qty) || 0) * (Number(r.price) || 0)))] : [])];
      let cx = cols[0][1];
      cells.forEach((c, j) => { const w = cols[j + 1][1]; ops.push({ t: 'text', x: cx + pad, y: size * 0.55, w: w - pad * 2, size, bold: false, color: INK, align: 'right', str: c }); cx += w; });
      ops.push({ t: 'line', x1: 0, y1: h, x2: b.w, y2: h, color: LINE, width: 0.6 });
      return { h, ops };
    });
    if (!rows.length) rows.push({ h: size * 2.4, ops: [{ t: 'text', x: pad, y: size * 0.7, w: b.w, size, bold: false, color: MUTED, align: 'left', str: 'No lines yet.' }] });
    return { head, rows };
  }

  // A template and a document's data → pages of ops, and where each block landed (for the designer).
  function layout(tpl, d) {
    const size = SIZES[tpl.size] || SIZES.letter;
    const accent = HEX.test(tpl.accent || '') ? tpl.accent : HEX.test(d.accent || '') ? d.accent : '#5b4ee0';
    const all = (tpl.blocks || []).filter((b) => TYPES[b.type]).slice().sort((a, b) => a.y - b.y || a.x - b.x);
    // A block in the bottom margin is the page's footer: on every page, where it was put.
    const isFoot = (b) => b.y >= size.h - MARGIN - 2 || (b.y > size.h * 0.8 && b.y + b.h > size.h - MARGIN + 2);
    const footers = all.filter(isFoot), blocks = all.filter((b) => !isFoot(b));
    const pages = [[]];
    const frames = [];
    const foot = size.h - MARGIN;
    // Blocks that grew or moved to a later page push down every block that starts below where they ended: [their
    // template bottom, how far]. Positions are on one long strip of pages, page n starting at n × the page height.
    const grown = [];
    const put = (page, ops, ox, oy) => { while (pages.length <= page) pages.push([]); for (const o of ops) pages[page].push(o.t === 'line' ? { ...o, x1: o.x1 + ox, x2: o.x2 + ox, y1: o.y1 + oy, y2: o.y2 + oy } : { ...o, x: o.x + ox, y: o.y + oy }); };
    for (const b of blocks) {
      const y = b.y + grown.reduce((n, [bottom, extra]) => n + (b.y >= bottom - 1 ? extra : 0), 0);
      let page = Math.floor(y / size.h);
      let top = y - page * size.h;
      if (b.type === 'lines') {
        const { head, rows } = tableRows(b, d, accent);
        if (top + head.h + rows[0].h > foot) { page++; top = MARGIN; }
        const first = { page, top };
        put(page, head.ops, b.x, top);
        let cy = top + head.h;
        for (const r of rows) {
          if (cy + r.h > foot) { page++; put(page, head.ops, b.x, MARGIN); cy = MARGIN + head.h; }
          put(page, r.ops, b.x, cy);
          cy += r.h;
        }
        frames.push({ id: b.id, page: first.page, x: b.x, y: first.top, w: b.w, h: page === first.page ? Math.max(b.h, cy - first.top) : foot - first.top });
        const end = page * size.h + Math.max(cy, page === first.page ? first.top + b.h : 0);
        if (end > y + b.h) grown.push([b.y + b.h, end - (y + b.h)]);
        continue;
      }
      const c = content(b, d, accent);
      const h = Math.max(b.h, c.h);
      if (top + h > foot && top > MARGIN && h < foot - MARGIN) { page++; top = MARGIN; }
      put(page, c.ops, b.x, top);
      frames.push({ id: b.id, page, x: b.x, y: top, w: b.w, h });
      const end = page * size.h + top + h;
      if (end > y + b.h) grown.push([b.y + b.h, end - (y + b.h)]);
    }
    for (const b of footers) {
      const c = content(b, d, accent);
      pages.forEach((_, i) => put(i, c.ops.map((o) => ({ ...o, foot: true })), b.x, b.y));
      frames.push({ id: b.id, page: 0, x: b.x, y: b.y, w: b.w, h: b.h, foot: true });
    }
    return { size, accent, pages, frames };
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const safeSrc = (u) => (/^(\/[\w\-./?=&%]*|data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+)$/.test(String(u || '')) ? u : '');
  // Pages as HTML, for the designer and the customer's page. Each page is a .dl-page of its size: in points, or with
  // fluid, in cqw of the box it sits in (container-type: inline-size), so it fills a phone's width or a desktop's.
  function toHtml(lay, opt = {}) {
    const W = lay.size.w;
    const u = opt.fluid ? (v) => `${+(v / W * 100).toFixed(3)}cqw` : (v) => `${v}pt`;
    const pageBox = opt.fluid ? `width:100%;aspect-ratio:${W}/${lay.size.h}` : `width:${W}pt;height:${lay.size.h}pt`;
    return lay.pages.map((ops0, i) => {
      // On a screen, the last page stops under what's on it (its footer moved up with it), instead of a blank sheet.
      let ops = ops0, box = pageBox;
      if (opt.fluid && opt.trim !== false && i === lay.pages.length - 1) {
        const bottom = (o) => (o.t === 'line' ? Math.max(o.y1, o.y2) : o.t === 'text' ? o.y + o.size * 1.3 : o.y + o.h);
        const body = ops0.filter((o) => !o.foot), feet = ops0.filter((o) => o.foot);
        const end = Math.max(MARGIN * 2, ...body.map(bottom)) + MARGIN;
        const footTop = feet.length ? Math.min(...feet.map((o) => (o.t === 'line' ? Math.min(o.y1, o.y2) : o.y))) : lay.size.h;
        const h = Math.min(lay.size.h, end + (lay.size.h - footTop));
        const up = lay.size.h - h;
        if (up > 0) {
          ops = [...body, ...feet.map((o) => (o.t === 'line' ? { ...o, y1: o.y1 - up, y2: o.y2 - up } : { ...o, y: o.y - up }))];
          box = `width:100%;aspect-ratio:${W}/${h}`;
        }
      }
      return `<div class="dl-page" data-page="${i}" style="position:relative;${box};background:#fff;overflow:hidden">${ops.map((o) => {
      if (o.t === 'rect') return `<div style="position:absolute;left:${u(o.x)};top:${u(o.y)};width:${u(o.w)};height:${u(o.h)};background:${o.fill};border-radius:${u(o.r || 0)}"></div>`;
      if (o.t === 'line') return `<div style="position:absolute;left:${u(Math.min(o.x1, o.x2))};top:${u(o.y1 - o.width / 2)};width:${u(Math.abs(o.x2 - o.x1))};height:${u(o.width)};background:${o.color}"></div>`;
      if (o.t === 'img') { const src = safeSrc(o.src); return src ? `<img src="${esc(src)}" alt="" style="position:absolute;left:${u(o.x)};top:${u(o.y)};width:${u(o.w)};height:${u(o.h)};object-fit:${o.cover ? 'cover' : 'contain'};object-position:${o.al === 'right' ? 'right' : o.al === 'center' ? 'center' : 'left'} center">` : ''; }
      return `<div style="position:absolute;left:${u(o.x)};top:${u(o.y)};width:${u(o.w)};font:${o.bold ? 700 : 400} ${u(o.size)}/1 Helvetica,Arial,sans-serif;color:${o.color};text-align:${o.align};white-space:pre">${esc(o.str)}</div>`;
    }).join('')}</div>`;
    }).join(opt.fluid ? '<div style="height:14px"></div>' : '');
  }

  // A template as saved: known blocks inside the page, numbers rounded, settings checked. Throws on what can't be fixed.
  function clean(t, mkId) {
    const bad = (m) => Object.assign(new Error(m), { status: 400 });
    if (!t || typeof t !== 'object') throw bad('A template is a set of settings.');
    const size = SIZES[t.size] ? t.size : 'letter';
    const S = SIZES[size];
    const name = String(t.name || '').trim().slice(0, 80) || 'My template';
    const kind = ['quote', 'invoice', 'any'].includes(t.kind) ? t.kind : 'any';
    if (!Array.isArray(t.blocks)) throw bad('A template has blocks.');
    if (t.blocks.length > 60) throw bad('Keep a template under 60 blocks.');
    const num = (v, lo, hi) => Math.round(Math.min(hi, Math.max(lo, Number(v) || 0)) * 10) / 10;
    const blocks = t.blocks.filter((b) => b && TYPES[b.type]).map((b) => {
      const s = {};
      const bs = b.s && typeof b.s === 'object' ? b.s : {};
      for (const k of ['color', 'bg']) if (HEX.test(bs[k] || '')) s[k] = bs[k].toLowerCase();
      for (const k of ['text', 'label']) if (bs[k] != null && String(bs[k]).trim()) s[k] = String(bs[k]).slice(0, k === 'text' ? 2000 : 60);
      if (bs.size != null && Number(bs.size)) s.size = num(bs.size, 6, 72);
      if (bs.radius != null) s.radius = num(bs.radius, 0, 30);
      if (bs.cols != null) s.cols = num(bs.cols, 1, 6);
      if (bs.width != null) s.width = num(bs.width, 0.3, 6);
      for (const k of ['bold', 'sub', 'stripes']) if (typeof bs[k] === 'boolean') s[k] = bs[k];
      if (['left', 'center', 'right'].includes(bs.align)) s.align = bs.align;
      if (b.type === 'image' && bs.src != null) { if (!/^\/brand\/[\w-]{6,64}$/.test(String(bs.src))) throw bad('An image comes from an upload here.'); s.src = String(bs.src); }
      const w = num(b.w, 6, S.w), h = num(b.h, 2, S.h);
      return { id: /^[\w-]{1,40}$/.test(String(b.id || '')) ? String(b.id) : mkId(), type: b.type, x: num(b.x, 0, S.w - 6), y: num(b.y, 0, S.h - 2), w: Math.min(w, S.w), h, s };
    });
    return { name, kind, size, accent: HEX.test(t.accent || '') ? t.accent.toLowerCase() : null, blocks };
  }

  // Starting points.
  const PRESETS = [
    { key: 'classic', name: 'Classic', blocks: [
      ['logo', 36, 36, 140, 56], ['heading', 356, 36, 220, 50, { align: 'right' }], ['business', 36, 104, 260, 70], ['meta', 376, 104, 200, 54],
      ['client', 36, 190, 260, 70], ['lines', 36, 276, 540, 80], ['totals', 356, 372, 220, 80], ['terms', 36, 470, 300, 50], ['signature', 376, 470, 200, 80]] },
    { key: 'band', name: 'Bold band', blocks: [
      ['band', 0, 0, 612, 110], ['logo', 36, 27, 140, 56], ['heading', 356, 30, 220, 50, { align: 'right', color: '#ffffff' }], ['business', 36, 130, 260, 70], ['client', 336, 130, 240, 70],
      ['meta', 36, 214, 240, 54], ['lines', 36, 284, 540, 80], ['totals', 356, 380, 220, 80], ['terms', 36, 478, 300, 50], ['signature', 376, 478, 200, 80], ['band', 0, 772, 612, 20, { text: '{business} · {phone} · {website}', size: 8, align: 'center' }]] },
    { key: 'simple', name: 'Simple', blocks: [
      ['business', 36, 36, 300, 70], ['heading', 356, 36, 220, 50, { align: 'right', color: '#16161a' }], ['divider', 36, 116, 540, 6], ['client', 36, 132, 260, 70], ['meta', 376, 132, 200, 54],
      ['lines', 36, 216, 540, 80, { bg: '#16161a' }], ['totals', 356, 312, 220, 80], ['terms', 36, 410, 540, 50]] },
  ];
  function preset(key, mkId) {
    const p = PRESETS.find((x) => x.key === key) || PRESETS[0];
    return { name: p.name, kind: 'any', size: 'letter', accent: null, blocks: p.blocks.map(([type, x, y, w, h, s]) => ({ id: mkId(), type, x, y, w, h, s: s || {} })) };
  }
  // Pretend data, for the designer and a sample PDF.
  function sample(kind = 'quote', over = {}) {
    return {
      kind, number: kind === 'invoice' ? 'INV-1042' : 'Q-1042', title: 'Kitchen remodel', issued: '2026-11-29', due: '2026-12-29', validUntil: '2026-12-29',
      wsName: 'Your business', business: { name: 'Your business', address: '120 Main St, Springfield', phone: '(555) 010-2030', email: 'office@yourbusiness.com', website: 'yourbusiness.com', license: 'LIC-4471' },
      to: { name: 'Jordan Lee', lines: ['48 Oak Avenue', 'Springfield'] },
      rows: [{ desc: 'Demolition and haul-away of existing cabinets and counters', qty: 1, price: 85000 }, { desc: 'Shaker cabinets, installed', qty: 14, unit: 'ft', price: 32000 }, { desc: 'Quartz countertop with undermount sink cut-out', qty: 1, price: 296000 }, { desc: 'Backsplash tile and labor', qty: 32, unit: 'sq ft', price: 2400 }],
      showPrices: true, totals: { subtotal: 904800, discount: 0, tax: 0, total: 904800 },
      terms: '50% deposit to schedule. Balance due on completion. One-year workmanship warranty.', note: '', signature: null, photos: [], ...over,
    };
  }

  root.DocLayout = { SIZES, TYPES, ALL_TYPES, PRESETS, layout, toHtml, clean, preset, sample, wrap, textW, money, dayText };
})(typeof window !== 'undefined' ? window : globalThis);
