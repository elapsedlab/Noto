// Noto in-page layer — persistent highlights and jumping to quoted passages.
// Classic script; modules share state through globalThis.__notoCore (see content/core.js).
(() => {
  const N = globalThis.__notoCore;
  if (!N || N.loaded.has('highlights')) return;
  N.loaded.add('highlights');
  const { isViewer, L, COLORS, docKey, docTitle, wait, normalize, buildIndex, findRange, textNodesIn, occurrenceOf } = N;

  // ---------- highlights ----------

  function wrapRange(range, hl) {
    const sc = range.startContainer, so = range.startOffset, ec = range.endContainer, eo = range.endOffset;
    const nodes = textNodesIn(range).filter((n) => !n.parentElement?.closest('#noto-root'));
    let made = 0;
    for (const node of nodes) {
      const s = node === sc ? so : 0;
      const e = node === ec ? eo : node.length;
      if (e <= s || !node.data.slice(s, e).trim()) continue;
      let t = node;
      if (s > 0) t = node.splitText(s);
      if (e - s < t.length) t.splitText(e - s);
      const m = document.createElement('mark');
      m.className = hl.cls || 'noto-hl';
      m.dataset.notoId = hl.id;
      m.style.setProperty('--noto-c', COLORS[hl.color] || COLORS.yellow);
      if (hl.type) m.title = L('hl.type.' + hl.type); else if (hl.typeLabel) m.title = hl.typeLabel;
      t.parentNode.insertBefore(m, t);
      m.appendChild(t);
      made++;
    }
    return made;
  }

  function unwrap(id) {
    for (const m of document.querySelectorAll(`mark[data-noto-id="${CSS.escape(id)}"]`)) {
      const p = m.parentNode;
      while (m.firstChild) p.insertBefore(m.firstChild, m);
      m.remove();
      p.normalize();
    }
  }

  const hlKey = () => (docKey() ? 'hl:' + docKey() : null);
  async function loadHighlights() {
    const k = hlKey();
    if (!k) return [];
    return (await NotoStore.get(k)) || [];
  }
  async function saveHighlights(list) {
    const k = hlKey();
    if (!k) return;
    await NotoStore.set(k, list);
    // The library lists every document that has highlights (see library/library.js).
    if (list.length) NotoStore.set('meta:' + docKey(), { key: docKey(), title: docTitle(), url: /^(https?|file):/.test(docKey()) ? docKey() : '', pages: window.__notoDoc?.pages || 0, reader: isViewer, updated: Date.now() }).catch(() => {});
  }

  const pageRoot = (n) => document.querySelector(`.page[data-page-number="${n}"] .textLayer`);
  const pageOf = (node) => {
    const el = (node.nodeType === 1 ? node : node.parentElement)?.closest('.page[data-page-number]');
    return el ? Number(el.dataset.pageNumber) : null;
  };

  /** Draw stored highlights that are not in the DOM yet; drop DOM marks whose record is gone. */
  async function reconcile(onlyPage) {
    const list = await loadHighlights();
    const ids = new Set(list.map((h) => h.id));
    for (const m of document.querySelectorAll('mark.noto-hl')) if (!ids.has(m.dataset.notoId)) unwrap(m.dataset.notoId);
    const cache = new Map();
    for (const h of list) {
      if (isViewer && onlyPage && h.page !== onlyPage) continue;
      const existing = document.querySelector(`mark.noto-hl[data-noto-id="${CSS.escape(h.id)}"]`);
      if (existing) {
        const c = COLORS[h.color] || COLORS.yellow;
        if (existing.style.getPropertyValue('--noto-c') !== c) document.querySelectorAll(`mark.noto-hl[data-noto-id="${CSS.escape(h.id)}"]`).forEach((m) => m.style.setProperty('--noto-c', c));
        continue;
      }
      const root = isViewer ? pageRoot(h.page) : document.body;
      if (!root) continue;
      if (!cache.has(root)) cache.set(root, buildIndex(root));
      const r = findRange(root, h.quote, h.occ || 0, cache.get(root));
      if (r) { wrapRange(r, h); cache.delete(root); }
    }
  }

  async function addHighlightFromSelection(range, color) {
    const quote = range.toString().trim();
    if (quote.length < 2) return;
    const page = isViewer ? pageOf(range.startContainer) : null;
    const root = isViewer ? pageRoot(page) : document.body;
    const hl = { id: 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), quote, color, page, occ: root ? occurrenceOf(root, range) : 0, created: Date.now() };
    wrapRange(range, hl);
    const list = await loadHighlights();
    list.push(hl);
    await saveHighlights(list);
    getSelection().removeAllRanges();
  }

  async function applyAutoHighlights(items) {
    const list = await loadHighlights();
    const have = new Set(list.map((h) => normalize(h.quote)));
    let applied = 0;
    const idxCache = new Map();
    for (const it of items) {
      const nq = normalize(it.quote || '');
      if (nq.length < 12 || have.has(nq)) continue;
      const hl = { id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), quote: it.quote, color: it.color || 'yellow', type: it.type, auto: true, occ: 0, page: null, created: Date.now() };
      if (isViewer) {
        hl.page = window.__notoDoc?.findPage(nq) ?? null;
        if (!hl.page) continue;
        const root = pageRoot(hl.page);
        if (root) { const r = findRange(root, hl.quote); if (r) wrapRange(r, hl); }
      } else {
        if (!idxCache.has('b')) idxCache.set('b', buildIndex(document.body));
        const r = findRange(document.body, hl.quote, 0, idxCache.get('b'));
        if (!r) continue;
        wrapRange(r, hl);
        idxCache.delete('b');
      }
      have.add(nq);
      list.push(hl);
      applied++;
    }
    await saveHighlights(list);
    return { applied, total: items.length };
  }

  async function scrollToHighlight(id) {
    const find = () => document.querySelector(`mark.noto-hl[data-noto-id="${CSS.escape(id)}"]`);
    let m = find();
    if (!m && isViewer) {
      const h = (await loadHighlights()).find((x) => x.id === id);
      if (h?.page) window.__notoDoc?.gotoPage(h.page);
      for (let i = 0; i < 30 && !m; i++) { await new Promise((r) => setTimeout(r, 120)); m = find(); }
    }
    if (!m) return false;
    m.scrollIntoView({ block: 'center', behavior: 'smooth' });
    m.classList.add('noto-flash');
    setTimeout(() => m.classList.remove('noto-flash'), 1600);
    return true;
  }

  // ---------- jump to a quoted passage ----------

  function candidates(quote) {
    const pieces = String(quote || '').replace(/\*\*|__|`/g, '')
      .split(/…+|\.{3,}|⋯+/).map(normalize).filter((x) => x.length >= 6).sort((a, b) => b.length - a.length);
    const out = [];
    for (const x of pieces) {
      out.push(x);
      if (x.length > 30) { const mid = x.length >> 1; out.push(x.slice(0, 24), x.slice(-24), x.slice(mid - 12, mid + 12)); }
    }
    return [...new Set(out)];
  }

  let activeJump = null; // { page, needle, until } — re-applied if pdf.js rebuilds the text layer meanwhile

  // Clear the previous jump mark *before* locating the range: unwrapping merges text nodes,
  // which would invalidate a range computed earlier.
  function markJump(root, needle, scroll) {
    for (const m of document.querySelectorAll('mark.noto-jump')) unwrap(m.dataset.notoId);
    const range = root && findRange(root, needle);
    if (!range) return false;
    const id = 'j' + Date.now().toString(36);
    if (!wrapRange(range, { id, cls: 'noto-jump' })) return false;
    const first = document.querySelector(`mark[data-noto-id="${id}"]`);
    if (scroll) first?.scrollIntoView({ block: 'center', behavior: document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    setTimeout(() => unwrap(id), Math.max(600, (activeJump?.until || Date.now() + 3200) - Date.now()));
    return true;
  }

  document.addEventListener('noto-textlayer', (e) => {
    const j = activeJump;
    if (!j || j.page !== e.detail.pageNumber || Date.now() > j.until) return;
    markJump(pageRoot(j.page), j.needle, false);
  });

  /** { needle?, quote?, page? } → { ok, page } */
  async function jumpTo({ needle, quote, page }) {
    const tries = needle ? [needle] : candidates(quote);
    if (!tries.length) return { ok: false };
    if (!isViewer) {
      for (const t of tries) if (markJump(document.body, t, true)) return { ok: true, page: null };
      return { ok: false };
    }
    const d = window.__notoDoc;
    if (!d) return { ok: false };
    let target = null, hit = null;
    await d.getText();
    for (const t of tries) {
      if (page && d.pageHas(page, t)) { target = page; hit = t; break; }
      const pg = d.findPage(t);
      if (pg) { target = pg; hit = t; break; }
    }
    if (!target) { if (page) d.gotoPage(page); return { ok: false, page: page || null }; }
    // Only mark a page pdf.js has finished rendering; stale text layers of unloaded pages get replaced.
    if (!d.isRendered(target)) d.gotoPage(target);
    for (let i = 0; i < 60; i++) {
      const root = pageRoot(target);
      if (d.isRendered(target) && root?.querySelector('span')) {
        if (findRange(root, hit)) {
          activeJump = { page: target, needle: hit, until: Date.now() + 3200 };
          return { ok: markJump(root, hit, true), page: target };
        }
      }
      await wait(100);
    }
    d.gotoPage(target);
    return { ok: false, page: target };
  }

  NotoStore.onChanged((changes) => {
    if (hlKey() && changes[hlKey()]) reconcile();
  });
  document.addEventListener('noto-textlayer', (e) => reconcile(e.detail.pageNumber));
  document.addEventListener('noto-docready', () => reconcile());
  if (!isViewer) { reconcile(); setTimeout(reconcile, 2500); }

  Object.assign(N, { wrapRange, unwrap, loadHighlights, saveHighlights, pageRoot, pageOf, reconcile, addHighlightFromSelection, applyAutoHighlights, scrollToHighlight, jumpTo });
})();
