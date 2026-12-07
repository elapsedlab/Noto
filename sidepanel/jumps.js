import { locate, cleanQuote } from '../lib/anchor.js';
import { S, L } from './state.js';
import { toPage } from './page.js';

// ---------- jump links ----------

export const pageCount = () => (S.doc?.paged ? S.doc.pages || S.docIndex.length : 0);

/** Resolve every quote in a rendered answer; returns a row of quick links (or null). */
export function decorate(body) {
  const jumps = [];
  const seen = new Set();
  for (const a of body.querySelectorAll('a.quoteref')) {
    const block = a.closest('li, p, td, th, blockquote, h2, h3, h4, h5') || body;
    const refs = [...block.querySelectorAll('a.pageref')];
    const near = refs.find((r) => a.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING) || refs[refs.length - 1];
    const hint = Number(near?.dataset.page) || null;
    const loc = locate(a.dataset.q, S.docIndex, hint);
    if (loc) {
      a.dataset.needle = loc.needle;
      if (loc.page) a.dataset.page = loc.page;
      a.title = loc.page ? L('jump.sourcePage', { p: loc.page }) : L('jump.source');
      if (!seen.has(loc.needle)) {
        seen.add(loc.needle);
        jumps.push({ page: loc.page, needle: loc.needle, label: cleanQuote(a.dataset.q) });
      }
    } else {
      a.classList.add('miss');
      if (hint) a.dataset.page = hint;
      a.title = L('jump.miss') + (hint ? L('jump.missPage', { p: hint }) : '');
    }
  }
  const quoted = new Set(jumps.map((j) => j.page));
  const max = pageCount();
  for (const r of body.querySelectorAll('a.pageref')) {
    const n = Number(r.dataset.page);
    if (!max || n < 1 || n > max) { r.classList.add('miss'); r.removeAttribute('data-page'); r.title = L('jump.outOfRange'); continue; }
    if (!quoted.has(n) && !jumps.some((j) => !j.needle && j.page === n)) jumps.push({ page: n });
  }
  if (!jumps.length) return null;
  jumps.sort((a, b) => (a.page || 0) - (b.page || 0));
  const row = document.createElement('div');
  row.className = 'jumps';
  const lead = document.createElement('span');
  lead.textContent = L('jump.lead');
  row.append(lead);
  for (const j of jumps.slice(0, 12)) {
    const b = document.createElement('button');
    if (j.page) { const p = document.createElement('b'); p.textContent = 'p.' + j.page; b.append(p); }
    if (j.label) b.append(j.label.length > 26 ? j.label.slice(0, 26) + '…' : j.label);
    else if (!j.page) continue;
    if (j.needle) b.dataset.needle = j.needle;
    if (j.page) b.dataset.page = j.page;
    b.title = j.label || L('jump.page', { p: j.page });
    row.append(b);
  }
  return row;
}

export async function jump(el) {
  let page = Number(el.dataset.page) || null;
  let needle = el.dataset.needle;
  if (!needle && el.dataset.q && !el.classList.contains('miss')) {
    // Answer still streaming: resolve on demand.
    const loc = locate(el.dataset.q, S.docIndex, page);
    if (loc) { needle = loc.needle; page = loc.page || page; }
  }
  if (needle) {
    const r = await toPage({ type: 'noto-jump', needle, page });
    if (r?.ok) return;
    page = r?.page || page;
  }
  if (page) toPage({ type: 'noto-gotoPage', page });
}
