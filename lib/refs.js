// Reference list and in-text citations, found in the plain text Noto sends to the model.
// Best effort: PDF text is flattened, so entries are split by their numbering ([1], 1.) or, failing that, by
// the "Surname, I." pattern of author-year styles. Everything here is pure text work (no network).

const HEADING = /\b(References|REFERENCES|Bibliography|BIBLIOGRAPHY|Literature Cited|Works Cited|參考文獻|參考資料|参考文献)\b/g;
const TAIL = /\b(Appendix|APPENDIX|Appendices|Supplementary (?:Material|Information)|附錄|附录)\b/;
const YEAR = /\b(?:19|20)\d\d[a-z]?\b/;

/** Text without [p.N] page markers, plus a way to ask which page an offset in it came from. */
export function stripPages(text) {
  let out = '';
  const marks = [];
  let last = 0;
  for (const m of text.matchAll(/\[p\.(\d+)\]\n/g)) {
    out += text.slice(last, m.index);
    marks.push({ pos: out.length, page: Number(m[1]) });
    last = m.index + m[0].length;
  }
  out += text.slice(last);
  const pageAt = (pos) => {
    let p = null;
    for (const m of marks) { if (m.pos <= pos) p = m.page; else break; }
    return p;
  };
  return { text: out, pageAt, paged: marks.length > 0 };
}

/** → { start, end } of the reference list in `flat` (page markers already removed), or null. */
export function referenceSection(flat) {
  const found = [...flat.matchAll(HEADING)];
  for (let i = found.length - 1; i >= 0; i--) {
    const at = found[i].index + found[i][0].length;
    const rest = flat.slice(at);
    if (rest.length < 250) continue;
    const head = rest.slice(0, 2500);
    const entries = /^\s*(?:\[1\]|1\.|\(1\))\s/.test(rest) || (head.match(new RegExp(YEAR.source, 'g')) || []).length >= 3;
    if (!entries) continue;
    let end = flat.length;
    const t = TAIL.exec(rest.slice(400));
    if (t) end = at + 400 + t.index;
    return { start: at, end };
  }
  return null;
}

const DOI = /\b(10\.\d{4,9}\/[^\s"<>]+?)(?=[.,;)\]]*(?:\s|$))/;
const ARXIV = /arXiv:?\s*((?:\d{4}\.\d{4,5})|(?:[a-z\-]+(?:\.[A-Z]{2})?\/\d{7}))(?:v\d+)?/i;

function toEntry(n, text, page, start) {
  const t = text.replace(/\s+/g, ' ').trim();
  const author = /^(?:\[\d+\]\s*)?([\p{Lu}][\p{L}'’\-]+)/u.exec(t.replace(/^\d+\.\s*/, ''));
  return {
    n,
    text: t,
    page,
    start,
    doi: DOI.exec(t)?.[1] || '',
    arxiv: ARXIV.exec(t)?.[1] || '',
    year: (YEAR.exec(t) || [''])[0].replace(/[a-z]$/, ''),
    surname: author ? author[1] : ''
  };
}

function splitNumbered(sec, re, base, ctx) {
  const hits = [];
  let expect = 1;
  for (const m of sec.matchAll(re)) {
    const n = Number(m[1]);
    if (n === expect) { hits.push({ n, at: m.index, len: m[0].length }); expect++; }
  }
  if (hits.length < 3) return null;
  return hits.map((h, i) => {
    const from = h.at + h.len;
    const to = i + 1 < hits.length ? hits[i + 1].at : sec.length;
    return toEntry(h.n, sec.slice(from, to), ctx.pageAt(base + from), base + from);
  });
}

function splitAuthorYear(sec, base, ctx) {
  const parts = [];
  const starts = [0];
  const re = /(?<=[.)\]])\s+(?=[\p{Lu}][\p{L}'’\-]+(?:\s[\p{Lu}][\p{L}'’\-]+)?,\s(?:[\p{Lu}]\.[\s\-]*){1,3})/gu;
  for (const m of sec.matchAll(re)) starts.push(m.index + m[0].length);
  for (let i = 0; i < starts.length; i++) parts.push({ from: starts[i], to: i + 1 < starts.length ? starts[i + 1] - 1 : sec.length });
  // A fragment without a year belongs to the entry before it.
  const merged = [];
  for (const p of parts) {
    const piece = sec.slice(p.from, p.to);
    if (merged.length && !YEAR.test(piece)) merged[merged.length - 1].to = p.to;
    else merged.push({ ...p });
  }
  const real = merged.filter((p) => YEAR.test(sec.slice(p.from, p.to)));
  if (real.length < 3) return null;
  return real.map((p, i) => toEntry(i + 1, sec.slice(p.from, p.to), ctx.pageAt(base + p.from), base + p.from));
}

/**
 * Parse the reference list of a document text.
 * → { entries: [{ n, text, page, doi, arxiv, year, surname }], style: 'numeric' | 'author-year', startPage, body }
 *   body = the text before the list, with page markers removed (where citations are searched)
 */
export function parseReferences(docText) {
  const ctx = stripPages(String(docText || ''));
  const sec = referenceSection(ctx.text);
  if (!sec) return { entries: [], style: null, startPage: null, body: ctx.text };
  const raw = ctx.text.slice(sec.start, sec.end);
  const body = ctx.text.slice(0, sec.start);
  const lead = raw.length - raw.trimStart().length;
  const s = raw.trimStart();
  const base = sec.start + lead;
  let entries = splitNumbered(s, /(?:^|\s)\[(\d{1,3})\]\s+/g, base, ctx);
  let style = 'numeric';
  if (!entries) entries = splitNumbered(s, /(?:^|\s)(\d{1,3})\.\s+(?=[\p{Lu}])/gu, base, ctx);
  if (!entries) { entries = splitAuthorYear(s, base, ctx); style = 'author-year'; }
  return { entries: entries || [], style: entries ? style : null, startPage: ctx.pageAt(sec.start), body, pageAt: ctx.pageAt };
}

// ---------- in-text citations ----------

/** Numbers in a bracket group: "[3, 5-7]" → [3, 5, 6, 7]. */
export function expandNumbers(group) {
  const out = [];
  for (const part of group.split(/[,;]/)) {
    const r = /^\s*(\d{1,3})\s*[-–—]\s*(\d{1,3})\s*$/.exec(part);
    if (r) { for (let i = Number(r[1]); i <= Number(r[2]) && i - Number(r[1]) < 40; i++) out.push(i); }
    else if (/^\s*\d{1,3}\s*$/.test(part)) out.push(Number(part));
  }
  return out;
}

const CITE_NUM = /\[\s*(\d{1,3}(?:\s*[,–\-—;]\s*\d{1,3})*)\s*\]/g;

/** Where each reference is cited in the body: Map(n → [{ at, page, snippet }]). */
export function citations(parsed) {
  const { entries, style, body, pageAt } = parsed;
  const out = new Map(entries.map((e) => [e.n, []]));
  const add = (n, at, len) => {
    const list = out.get(n);
    if (!list) return;
    const from = Math.max(0, at - 110), to = Math.min(body.length, at + len + 110);
    list.push({ at, page: pageAt ? pageAt(at) : null, snippet: (from > 0 ? '…' : '') + body.slice(from, to).replace(/\s+/g, ' ').trim() + (to < body.length ? '…' : '') });
  };
  if (style === 'numeric') {
    for (const m of body.matchAll(CITE_NUM)) for (const n of expandNumbers(m[1])) add(n, m.index, m[0].length);
  } else if (style === 'author-year') {
    for (const e of entries) {
      if (!e.surname || !e.year) continue;
      const re = new RegExp(`${e.surname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s+et\\s+al\\.?|\\s+(?:and|&)\\s+[\\p{Lu}][\\p{L}'’\\-]+)?(?:'s)?,?\\s*\\(?${e.year}`, 'gu');
      for (const m of body.matchAll(re)) add(e.n, m.index, m[0].length);
    }
  }
  return out;
}

// ---------- a selection in the page → reference entries ----------

const SEL_NUM = /^[\[(]\s*(\d{1,3}(?:\s*[,–\-—;]\s*\d{1,3})*)\s*[\])]$/;
const SEL_AUTHOR = /^\(?\s*([\p{Lu}][\p{L}'’\-]+)(?:\s+et\s+al\.?|\s+(?:and|&)\s+[\p{Lu}][\p{L}'’\-]+)?,?\s*\(?((?:19|20)\d\d)[a-z]?\s*\)?$/u;

/** Does this selected text look like a citation marker, e.g. "[12]", "[3, 5]" or "(Vaswani et al., 2017)"? */
export function looksLikeCitation(text) {
  const t = String(text || '').trim();
  return t.length <= 80 && (SEL_NUM.test(t) || SEL_AUTHOR.test(t));
}

/** → entries the selected citation points to. */
export function resolveCitation(text, entries) {
  const t = String(text || '').trim();
  const num = SEL_NUM.exec(t);
  if (num) {
    const wanted = new Set(expandNumbers(num[1]));
    return entries.filter((e) => wanted.has(e.n));
  }
  const au = SEL_AUTHOR.exec(t);
  if (au) return entries.filter((e) => e.surname.toLowerCase() === au[1].toLowerCase() && e.year === au[2]);
  return [];
}
