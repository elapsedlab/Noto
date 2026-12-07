// Noto in-page layer — text anchoring (whitespace / hyphen / ligature insensitive).
// Classic script; modules share state through globalThis.__notoCore (see content/core.js).
(() => {
  const N = globalThis.__notoCore;
  if (!N || N.loaded.has('anchor')) return;
  N.loaded.add('anchor');

  // ---------- text anchoring (whitespace / hyphen / ligature insensitive) ----------

  const SKIP = /[\s\-­‐‑]/;
  function normalize(str) {
    let out = '';
    for (const ch of String(str)) {
      for (const k of ch.normalize('NFKC').toLowerCase()) if (!SKIP.test(k)) out += k;
    }
    return out;
  }

  function buildIndex(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = n.parentElement;
        if (!p || /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA)$/.test(p.tagName) || p.closest('#noto-root, .noto-tr')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    const nodes = [];
    const nodeIdx = [];
    const offs = [];
    const parts = [];
    let n;
    while ((n = walker.nextNode())) {
      const data = n.data;
      const ni = nodes.push(n) - 1;
      for (let i = 0; i < data.length; i++) {
        const ch = data[i];
        if (SKIP.test(ch)) continue;
        const k = ch > '\u007f' ? ch.normalize('NFKC').toLowerCase() : ch.toLowerCase();
        for (const c of k) {
          if (SKIP.test(c)) continue;
          parts.push(c);
          nodeIdx.push(ni);
          offs.push(i);
        }
      }
    }
    return { nodes, nodeIdx, offs, norm: parts.join('') };
  }

  function matchPositions(idx, q) {
    const out = [];
    for (let p = idx.norm.indexOf(q); p >= 0 && out.length < 200; p = idx.norm.indexOf(q, p + 1)) out.push(p);
    return out;
  }

  function findRange(root, quote, occ = 0, idx = buildIndex(root)) {
    const q = normalize(quote);
    if (q.length < 3) return null;
    const hits = matchPositions(idx, q);
    if (!hits.length) return null;
    const pos = hits[Math.min(occ, hits.length - 1)];
    const end = pos + q.length - 1;
    const r = document.createRange();
    r.setStart(idx.nodes[idx.nodeIdx[pos]], idx.offs[pos]);
    r.setEnd(idx.nodes[idx.nodeIdx[end]], idx.offs[end] + 1);
    return r;
  }

  function textNodesIn(range) {
    const c = range.commonAncestorContainer;
    if (c.nodeType === Node.TEXT_NODE) return [c];
    const walker = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
    const out = [];
    let n;
    while ((n = walker.nextNode())) if (range.intersectsNode(n)) out.push(n);
    return out;
  }

  /** Which occurrence of its own text the range is, within root. */
  function occurrenceOf(root, range) {
    const idx = buildIndex(root);
    const q = normalize(range.toString());
    const first = textNodesIn(range)[0];
    if (!first || q.length < 3) return 0;
    const ni = idx.nodes.indexOf(first);
    const off = first === range.startContainer ? range.startOffset : 0;
    let at = idx.nodeIdx.findIndex((n, i) => n > ni || (n === ni && idx.offs[i] >= off));
    if (at < 0) at = idx.norm.length;
    const hits = matchPositions(idx, q);
    let best = 0;
    hits.forEach((p, i) => { if (Math.abs(p - at) < Math.abs(hits[best] - at)) best = i; });
    return best;
  }

  Object.assign(N, { normalize, buildIndex, matchPositions, findRange, textNodesIn, occurrenceOf });
})();
