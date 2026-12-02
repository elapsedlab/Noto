// Locating quoted passages in the document text. Must normalize exactly like content/content.js.

const SKIP = /[\s\-­‐‑]/;

export function normalize(str) {
  let out = '';
  for (const ch of String(str)) {
    for (const k of ch.normalize('NFKC').toLowerCase()) if (!SKIP.test(k)) out += k;
  }
  return out;
}

export function cleanQuote(q) {
  return String(q || '')
    .replace(/\*\*|__|`/g, '')
    .replace(/^[\s"“”「」『』'‘’]+|[\s"“”「」『』'‘’]+$/g, '');
}

/** Search strings to try, best first: the whole quote, then its longest pieces, then windows of it. */
export function candidates(quote) {
  const pieces = cleanQuote(quote)
    .split(/…+|\.{3,}|⋯+/)
    .map(normalize)
    .filter((p) => p.length >= 6)
    .sort((a, b) => b.length - a.length);
  const out = [];
  for (const p of pieces) {
    out.push(p);
    if (p.length > 30) {
      const mid = Math.floor(p.length / 2);
      out.push(p.slice(0, 24), p.slice(-24), p.slice(mid - 12, mid + 12));
    }
  }
  return [...new Set(out)];
}

/** Split the text sent to the model back into pages: [{ page, norm }]. */
export function pageIndex(doc) {
  if (!doc?.text) return [];
  if (!doc.paged) return [{ page: null, norm: normalize(doc.text) }];
  const parts = doc.text.split(/\[p\.(\d+)\]\n/);
  const out = [];
  for (let i = 1; i < parts.length; i += 2) out.push({ page: Number(parts[i]), norm: normalize(parts[i + 1] || '') });
  return out;
}

/** → { page, needle, exact } or null. `hint` is a page number the answer cited next to the quote. */
export function locate(quote, index, hint) {
  if (!index?.length) return null;
  const ordered = hint ? [...index].sort((a, b) => (b.page === hint) - (a.page === hint)) : index;
  const tries = candidates(quote);
  for (let i = 0; i < tries.length; i++) {
    for (const pg of ordered) if (pg.norm.includes(tries[i])) return { page: pg.page, needle: tries[i], exact: i === 0 };
  }
  return null;
}
