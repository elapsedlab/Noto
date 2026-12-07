// Fitting long papers into a model's context window.
//
//   fits          → send the whole paper (as before)
//   free question → paper "map" (section notes, if already built) + the passages most relevant to the question
//   quick actions → first read the paper section by section and write notes (cached), then answer from the notes
//   auto-highlight→ ask for highlights section by section

const CJK = /[぀-ヿ㐀-䶿一-鿿가-힯豈-﫿]/g;

export function estTokens(s) {
  s = String(s || '');
  const cjk = (s.match(CJK) || []).length;
  return Math.ceil(cjk * 1.1 + (s.length - cjk) / 3.6);
}

export function isCJKText(s) {
  const sample = String(s || '').slice(0, 4000);
  return (sample.match(CJK) || []).length / Math.max(1, sample.replace(/\s/g, '').length) > 0.25;
}

/** Context window of a provider in tokens. */
export function contextTokens(p) {
  if (p.type === 'ollama') return Number(p.numCtx) > 0 ? Number(p.numCtx) : 4096;
  if (Number(p.ctx) > 0) return Number(p.ctx);
  if (p.type === 'anthropic') return 200000;
  if (/api\.openai\.com/.test(p.baseUrl || '')) return 128000;
  return 32768;
}

/** Tokens available for document text in one request. */
export function docBudget(s, p) {
  return Math.max(1500, Math.floor((contextTokens(p) - (s.maxTokens || 4096) - 1800) * 0.92));
}

// ---------- splitting ----------

/** [{ page, text }] — one entry per page for PDFs, one for a web page. */
export function pagesOf(doc) {
  if (!doc?.text) return [];
  if (!doc.paged) return [{ page: null, text: doc.text }];
  const parts = doc.text.split(/\[p\.(\d+)\]\n/);
  const out = [];
  for (let i = 1; i < parts.length; i += 2) out.push({ page: Number(parts[i]), text: (parts[i + 1] || '').trim() });
  return out;
}

function sentences(text) {
  return text.split(/(?<=[.!?。！？；;])\s+|\n{2,}/).filter((x) => x.trim());
}

/** Small passages (~size tokens) for retrieval, each tagged with its page. */
export function passages(doc, size = 320) {
  const out = [];
  for (const pg of pagesOf(doc)) {
    let cur = '';
    for (const s of sentences(pg.text)) {
      if (cur && estTokens(cur + ' ' + s) > size) { out.push({ page: pg.page, text: cur }); cur = ''; }
      cur = cur ? cur + ' ' + s : s;
    }
    if (cur.trim()) out.push({ page: pg.page, text: cur });
  }
  return out.map((x, i) => ({ ...x, i }));
}

/** Consecutive sections of at most maxTok tokens, keeping [p.N] markers. */
export function sections(doc, maxTok) {
  const out = [];
  let cur = null;
  const push = () => { if (cur?.text.trim()) out.push(cur); cur = null; };
  for (const pg of pagesOf(doc)) {
    const label = pg.page ? `[p.${pg.page}]\n` : '';
    const t = estTokens(pg.text);
    if (t > maxTok) {
      // A very dense page (or a long web page): split it by sentences.
      push();
      let part = '';
      for (const s of sentences(pg.text)) {
        if (part && estTokens(part + ' ' + s) > maxTok) {
          out.push({ from: pg.page, to: pg.page, text: label + part });
          part = '';
        }
        part = part ? part + ' ' + s : s;
      }
      if (part) out.push({ from: pg.page, to: pg.page, text: label + part });
      continue;
    }
    if (cur && estTokens(cur.text) + t > maxTok) push();
    if (!cur) cur = { from: pg.page, to: pg.page, text: '' };
    cur.to = pg.page;
    cur.text += (cur.text ? '\n\n' : '') + label + pg.text;
  }
  push();
  return out;
}

// ---------- retrieval (BM25 over words + CJK bigrams) ----------

const STOP = new Set('the a an of to in and or for on with by is are was were be been this that these those it its as at from we our us their they which what how why when where who whom can could would should may might will do does did not no than then there here into over under about also such via using use used based between both each more most other some any all one two'.split(' '));

export function terms(s) {
  s = String(s || '').toLowerCase();
  const out = [];
  for (const w of s.match(/[a-z0-9][a-z0-9-]*[a-z0-9]|[a-z0-9]/g) || []) {
    if (w.length < 2 || STOP.has(w)) continue;
    out.push(w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w);
  }
  for (const run of s.match(/[぀-ヿ㐀-鿿가-힯]+/g) || []) {
    if (run.length === 1) out.push(run);
    for (let i = 0; i < run.length - 1; i++) out.push(run.slice(i, i + 2));
  }
  return out;
}

export function rank(items, query) {
  const q = [...new Set(terms(query))];
  if (!q.length) return [];
  const docs = items.map((it) => {
    const tf = new Map();
    for (const t of terms(it.text)) tf.set(t, (tf.get(t) || 0) + 1);
    return { it, tf, len: [...tf.values()].reduce((a, b) => a + b, 0) };
  });
  const N = docs.length;
  const avg = docs.reduce((a, d) => a + d.len, 0) / Math.max(1, N);
  const df = new Map(q.map((t) => [t, docs.filter((d) => d.tf.has(t)).length]));
  const k1 = 1.4, b = 0.75;
  return docs
    .map((d) => {
      let score = 0;
      for (const t of q) {
        const f = d.tf.get(t);
        if (!f) continue;
        const idf = Math.log(1 + (N - df.get(t) + 0.5) / (df.get(t) + 0.5));
        score += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.len / avg));
      }
      return { ...d.it, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b2) => b2.score - a.score);
}

/**
 * Build the document context for one request within `budget` tokens:
 * the opening (title/abstract), then the passages that best match the query, in reading order.
 */
export function excerpt(doc, query, budget) {
  const ps = passages(doc);
  const picked = new Set();
  let used = 0;
  const take = (p) => {
    if (picked.has(p.i)) return true;
    const t = estTokens(p.text) + 8;
    if (used + t > budget) return false;
    picked.add(p.i);
    used += t;
    return true;
  };
  // Opening: about 12% of the budget (title, abstract, start of the introduction).
  for (const p of ps) { if (used > budget * 0.12 || !take(p)) break; }
  for (const p of rank(ps, query)) { if (!take(p)) break; }
  // Leftover room: neighbours of what was picked, for continuity.
  for (const i of [...picked]) { const n = ps[i + 1]; if (n) take(n); }
  const chosen = ps.filter((p) => picked.has(p.i));
  const out = [];
  let lastPage = undefined, lastI = -2;
  for (const p of chosen) {
    if (p.i !== lastI + 1 && out.length) out.push('……');
    if (p.page !== lastPage && p.page) out.push(`[p.${p.page}]`);
    out.push(p.text);
    lastPage = p.page;
    lastI = p.i;
  }
  return { text: out.join('\n'), passages: chosen.length, total: ps.length };
}

// ---------- section notes (map-reduce), cached per paper + model + language ----------

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 7) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36) + s.length.toString(36);
}

export function digestKey(doc, provider, lang) {
  return 'digest:' + hash(`${doc.key}|${provider.id}|${provider.model}|${lang}|${doc.text}`);
}

export async function loadDigest(key) {
  return (await chrome.storage.local.get(key))[key] || null;
}

/**
 * Read the paper section by section and write notes.
 *   complete(req) → Promise<{ text }>; onProgress({ done, total, from, to })
 * Finished sections are saved as they complete, so an interrupted run resumes where it stopped.
 */
export async function buildDigest({ doc, settings, provider, complete, onProgress, signal, prompts }) {
  const key = digestKey(doc, provider, settings.language);
  const budget = docBudget(settings, provider);
  const secTok = Math.max(1200, Math.min(Math.floor(budget * 0.85), 9000));
  const secs = sections(doc, secTok);
  const saved = (await loadDigest(key)) || { notes: [], total: secs.length, complete: false };
  if (saved.complete) return saved; // finished notes stay valid even if the context setting changed since
  const notes = saved.total === secs.length ? saved.notes : [];
  for (let i = 0; i < secs.length; i++) {
    if (signal?.aborted) throw Object.assign(new Error(globalThis.NotoI18n.t('common.cancelled')), { name: 'AbortError' });
    if (notes[i]) continue;
    const s = secs[i];
    onProgress?.({ done: i, total: secs.length, from: s.from, to: s.to });
    const { text } = await complete(prompts.section(s, i, secs.length), signal);
    notes[i] = { from: s.from, to: s.to, text: text.replace(/<think>[\s\S]*?<\/think>/g, '').trim() };
    await chrome.storage.local.set({ [key]: { notes, total: secs.length, complete: false, docKey: doc.key, title: doc.title } });
  }
  onProgress?.({ done: secs.length, total: secs.length });
  const result = { notes, total: secs.length, complete: true, at: Date.now(), docKey: doc.key, title: doc.title };
  await chrome.storage.local.set({ [key]: result });
  return result;
}

export function digestText(d) {
  return d.notes
    .filter(Boolean)
    .map((n) => (n.from ? `### p.${n.from}${n.to && n.to !== n.from ? '–' + n.to : ''}\n` : '') + n.text)
    .join('\n\n');
}

/** Shrink notes that are themselves too long for the context by merging groups of them. */
export async function fitDigest(text, budget, complete, prompts, signal) {
  let rounds = 0;
  while (estTokens(text) > budget && rounds++ < 3) {
    const parts = text.split(/\n(?=### )/);
    const groups = [];
    let cur = '';
    for (const p of parts) {
      if (cur && estTokens(cur + p) > budget * 0.8) { groups.push(cur); cur = ''; }
      cur += (cur ? '\n' : '') + p;
    }
    if (cur) groups.push(cur);
    const merged = [];
    for (const g of groups) merged.push((await complete(prompts.merge(g), signal)).text.trim());
    text = merged.join('\n\n');
  }
  return text;
}
