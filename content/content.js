// Noto in-page layer: selection toolbar, answer popovers, persistent highlights and text extraction.
// Runs as a content script on web pages and as a plain <script> inside the bundled PDF reader.
(() => {
  if (window.__notoLoaded) return;
  window.__notoLoaded = true;

  const isViewer = location.protocol === 'chrome-extension:';
  const L = (k, v) => globalThis.NotoI18n.t(k, v);
  const COLORS = {
    yellow: 'rgba(255, 212, 0, .42)',
    green: 'rgba(52, 211, 153, .40)',
    blue: 'rgba(96, 165, 250, .40)',
    pink: 'rgba(244, 114, 182, .40)'
  };
  let myTabId = null;
  if (isViewer) chrome.tabs.getCurrent((t) => { myTabId = t?.id ?? null; });

  const docKey = () => {
    if (isViewer) return window.__notoDoc?.key || null;
    const u = new URL(location.href);
    u.hash = '';
    return u.toString();
  };
  const docTitle = () => (isViewer ? window.__notoDoc?.title : document.title) || '';

  // ---------- UI host (shadow DOM keeps page CSS out) ----------

  const host = document.createElement('div');
  host.id = 'noto-root';
  host.style.cssText = 'all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; font-family: -apple-system, "Segoe UI", "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif; }
      .bar { position: fixed; display: none; align-items: center; gap: 2px; padding: 4px; background: #1d2433; color: #eef1f6;
        border-radius: 10px; box-shadow: 0 6px 24px rgba(10,15,30,.28), 0 0 0 1px rgba(255,255,255,.06) inset; font-size: 13px; user-select: none; white-space: nowrap; }
      .bar.on { display: flex; }
      .bar button { all: unset; cursor: pointer; padding: 5px 9px; border-radius: 7px; line-height: 1.2; font-size: 13px; color: inherit; }
      .bar button:hover { background: rgba(255,255,255,.13); }
      .bar button:focus-visible { outline: 2px solid #8b5cf6; }
      .bar .sep { width: 1px; height: 18px; background: rgba(255,255,255,.16); margin: 0 3px; }
      .bar .dot { width: 16px; height: 16px; padding: 0; border-radius: 50%; margin: 0 3px; border: 1.5px solid rgba(255,255,255,.55); }
      .bar .dot:hover { transform: scale(1.18); }
      .pop { position: fixed; display: flex; flex-direction: column; width: 440px; height: 400px; min-width: 300px; min-height: 200px; max-width: 96vw; max-height: 94vh;
        background: #fff; border-radius: 12px; overflow: hidden; resize: both; box-shadow: 0 14px 48px rgba(10,15,30,.3), 0 0 0 1px rgba(10,15,30,.12); }
      .pop header { display: flex; align-items: center; gap: 8px; padding: 7px 8px 7px 12px; background: #1d2433; color: #eef1f6; cursor: move; font-size: 13px; font-weight: 600; user-select: none; }
      .pop header span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .pop header button { all: unset; cursor: pointer; width: 24px; height: 24px; text-align: center; border-radius: 6px; font-size: 16px; line-height: 24px; }
      .pop header button:hover { background: rgba(255,255,255,.15); }
      .pop iframe { flex: 1; width: 100%; border: 0; background: #fff; }
      .pop.drag iframe, .dock.drag iframe { pointer-events: none; }
      .fab { position: fixed; right: 22px; bottom: 22px; width: 46px; height: 46px; border-radius: 50%; background: #1d2433; display: none;
        align-items: center; justify-content: center; cursor: pointer; box-shadow: 0 6px 22px rgba(10,15,30,.32), 0 0 0 1px rgba(255,255,255,.08) inset;
        transition: transform .15s ease; }
      .fab.on { display: flex; }
      .fab:hover { transform: scale(1.07); }
      .fab:focus-visible { outline: 2px solid #8b5cf6; outline-offset: 2px; }
      .fab img { width: 28px; height: 28px; border-radius: 7px; pointer-events: none; }
      .fab .tip { position: absolute; right: 54px; background: #1d2433; color: #eef1f6; font-size: 12.5px; padding: 4px 9px; border-radius: 7px;
        white-space: nowrap; opacity: 0; pointer-events: none; transition: opacity .15s; }
      .fab:hover .tip { opacity: 1; }
      .fab .hide { position: absolute; top: -5px; right: -5px; width: 18px; height: 18px; border-radius: 50%; background: #4a5568; color: #fff;
        font-size: 12px; line-height: 18px; text-align: center; opacity: 0; transition: opacity .15s; }
      .fab:hover .hide { opacity: 1; }
      .dock { position: fixed; display: flex; flex-direction: column; min-width: 320px; min-height: 280px; max-width: 96vw; max-height: 96vh;
        background: #fbfaf7; border-radius: 14px; overflow: hidden; resize: both; box-shadow: 0 18px 60px rgba(10,15,30,.34), 0 0 0 1px rgba(10,15,30,.14); }
      .dock[hidden] { display: none; }
      .dock header { display: flex; align-items: center; gap: 4px; padding: 6px 6px 6px 12px; background: #1d2433; color: #eef1f6; cursor: move; user-select: none; font-size: 13px; }
      .dock header .t { flex: 1; font-weight: 700; color: #b9a2ff; letter-spacing: .02em; font-family: "Iowan Old Style", Palatino, "Noto Serif TC", serif; font-size: 14px; }
      .dock header button { all: unset; cursor: pointer; height: 24px; padding: 0 7px; border-radius: 6px; font-size: 12.5px; line-height: 24px; color: #cfd5e0; }
      .dock header button:hover { background: rgba(255,255,255,.14); color: #fff; }
      .dock header button.x { font-size: 17px; padding: 0 6px; }
      .dock iframe { flex: 1; width: 100%; border: 0; background: #fbfaf7; }
      @media (prefers-color-scheme: dark) { .dock, .dock iframe { background: #151a24; } }
    </style>
    <div class="bar" role="toolbar" aria-label="Noto"></div>`;
  const bar = shadow.querySelector('.bar');
  const mount = () => { if (!host.isConnected) (document.body || document.documentElement).appendChild(host); };
  mount();

  const style = document.createElement('style');
  style.textContent = `
    mark.noto-hl { background: var(--noto-c, ${COLORS.yellow}); color: inherit; border-radius: 2px; padding: 0; cursor: pointer; }
    .noto-tr { display: block; margin: .35em 0 .1em; color: inherit; opacity: .86; font-size: .97em; line-height: inherit; font-style: normal; }
    .noto-tr.loading { opacity: .45; }
    .noto-tr.loading::before { content: attr(data-loading); font-size: .85em; }
    .noto-tr.failed { opacity: .5; font-size: .85em; }
    h1 > .noto-tr, h2 > .noto-tr, h3 > .noto-tr, h4 > .noto-tr { font-size: .8em; }
    .textLayer mark.noto-hl { color: transparent; border-radius: 0; }
    mark.noto-hl.noto-flash { outline: 3px solid #8b5cf6; outline-offset: 1px; }
    mark.noto-jump { background: rgba(139, 92, 246, .32); color: inherit; border-radius: 2px; padding: 0; box-shadow: 0 0 0 2px rgba(139, 92, 246, .85); animation: noto-jump 2.8s ease-out forwards; }
    .textLayer mark.noto-jump { color: transparent; }
    @keyframes noto-jump { 0%, 60% { background: rgba(139, 92, 246, .36); } 100% { background: rgba(139, 92, 246, 0); box-shadow: 0 0 0 2px rgba(139, 92, 246, 0); } }
    @media (prefers-reduced-motion: reduce) { mark.noto-jump { animation: none; } }`;
  (document.head || document.documentElement).appendChild(style);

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
    return (await chrome.storage.local.get(k))[k] || [];
  }
  async function saveHighlights(list) {
    const k = hlKey();
    if (k) await chrome.storage.local.set({ [k]: list });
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

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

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

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && hlKey() && changes[hlKey()]) reconcile();
  });
  document.addEventListener('noto-textlayer', (e) => reconcile(e.detail.pageNumber));
  document.addEventListener('noto-docready', () => reconcile());
  if (!isViewer) { reconcile(); setTimeout(reconcile, 2500); }

  // ---------- selection toolbar ----------

  let sel = null; // { text, range, rect, context }
  let barMode = null;

  function contextAround(range) {
    let el = range.commonAncestorContainer;
    if (el.nodeType !== 1) el = el.parentElement;
    while (el && el !== document.body && (el.textContent || '').length < 700 && el.parentElement) el = el.parentElement;
    const full = (el?.textContent || '').replace(/\s+/g, ' ');
    const t = range.toString().replace(/\s+/g, ' ');
    if (full.length <= 3000) return full === t ? '' : full;
    const at = Math.max(0, full.indexOf(t.slice(0, 60)));
    return full.slice(Math.max(0, at - 1200), at + t.length + 1200);
  }

  function btn(label, title, fn, cls) {
    const b = document.createElement('button');
    b.textContent = label;
    b.title = title;
    if (cls) b.className = cls;
    b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    return b;
  }
  const sep = () => Object.assign(document.createElement('span'), { className: 'sep' });

  function showBar(rect, mode, hlId) {
    barMode = mode;
    bar.textContent = '';
    if (mode === 'selection') {
      bar.append(
        btn(L('bar.explain'), L('bar.explainTip'), () => runAction('explain')),
        btn(L('bar.translate'), L('bar.translateTip'), () => runAction('translate')),
        btn(L('bar.ask'), L('bar.askTip'), () => runAction('ask')),
        sep()
      );
      for (const c of Object.keys(COLORS)) {
        const d = btn('', L('bar.highlight'), () => { addHighlightFromSelection(sel.range, c); hideBar(); }, 'dot');
        d.style.background = COLORS[c].replace(/[\d.]+\)$/, '1)');
        d.setAttribute('aria-label', L('bar.highlight') + ' ' + c);
        bar.append(d);
      }
      bar.append(
        sep(),
        btn('Scholar', L('bar.scholarTip'), () => { window.open('https://scholar.google.com/scholar?q=' + encodeURIComponent(sel.text.slice(0, 300)), '_blank', 'noopener'); hideBar(); }),
        btn(L('common.copy'), L('bar.copyTip'), () => { navigator.clipboard.writeText(sel.text).catch(() => {}); hideBar(); })
      );
    } else {
      for (const c of Object.keys(COLORS)) {
        const d = btn('', L('bar.recolor'), async () => {
          const list = await loadHighlights();
          const h = list.find((x) => x.id === hlId);
          if (h) { h.color = c; await saveHighlights(list); }
          hideBar();
        }, 'dot');
        d.style.background = COLORS[c].replace(/[\d.]+\)$/, '1)');
        bar.append(d);
      }
      bar.append(sep(), btn(L('bar.explain'), L('bar.explainHl'), async () => {
        const h = (await loadHighlights()).find((x) => x.id === hlId);
        if (h) openPopover({ action: 'explain', text: h.quote }, rect);
        hideBar();
      }), btn(L('common.remove'), L('bar.removeHl'), async () => {
        await saveHighlights((await loadHighlights()).filter((x) => x.id !== hlId));
        hideBar();
      }));
    }
    mount();
    bar.classList.add('on');
    const bw = bar.offsetWidth, bh = bar.offsetHeight;
    let top = rect.top - bh - 8;
    if (top < 6) top = Math.min(rect.bottom + 8, innerHeight - bh - 6);
    const left = Math.max(6, Math.min(rect.left + rect.width / 2 - bw / 2, innerWidth - bw - 6));
    bar.style.top = top + 'px';
    bar.style.left = left + 'px';
  }
  function hideBar() { bar.classList.remove('on'); barMode = null; }

  function readSelection() {
    const s = getSelection();
    if (!s || s.isCollapsed || !s.rangeCount) return null;
    const text = s.toString().trim();
    if (text.length < 2) return null;
    const a = s.anchorNode?.nodeType === 1 ? s.anchorNode : s.anchorNode?.parentElement;
    if (!a || a.closest('input, textarea, [contenteditable=""], [contenteditable="true"], #noto-root, .noto-noselect')) return null;
    const range = s.getRangeAt(0).cloneRange();
    const b = range.getBoundingClientRect();
    return { text, range, rect: { top: b.top, bottom: b.bottom, left: b.left, width: b.width, height: b.height }, context: contextAround(range) };
  }

  document.addEventListener('mouseup', (e) => {
    if (e.composedPath().includes(host)) return;
    setTimeout(() => {
      const s = readSelection();
      if (s) { sel = s; showBar(s.rect, 'selection'); return; }
      const m = e.target instanceof Element ? e.target.closest('mark.noto-hl') : null;
      if (m) showBar(m.getBoundingClientRect(), 'highlight', m.dataset.notoId);
      else hideBar();
    }, 10);
  }, true);
  document.addEventListener('mousedown', (e) => { if (!e.composedPath().includes(host)) hideBar(); }, true);
  bar.addEventListener('mousedown', (e) => e.preventDefault());
  document.addEventListener('scroll', () => { if (barMode) hideBar(); }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    hideBar();
    const pops = shadow.querySelectorAll('.pop');
    if (pops.length) pops[pops.length - 1].remove();
  }, true);

  function runAction(action) {
    if (!sel) return;
    openPopover({ action, text: sel.text, context: sel.context }, sel.rect);
    hideBar();
  }

  // ---------- answer popover (an extension iframe, so page CSP/CSS cannot interfere) ----------


  async function openPopover(job, rect) {
    job = { title: docTitle(), url: location.href, ...job };
    if (job.action === 'ask') {
      // Answer questions about a passage with the whole paper as context.
      try {
        const d = await getDocText();
        if (d?.text) job.doc = { title: d.title, text: d.text, paged: !!d.paged, key: d.key };
      } catch { /* answer from the local context only */ }
    }
    let id;
    try {
      ({ id } = await chrome.runtime.sendMessage({ type: 'stashJob', job }));
    } catch {
      if (job.doc) {
        try { delete job.doc; ({ id } = await chrome.runtime.sendMessage({ type: 'stashJob', job })); } catch { /* fall through */ }
      }
      if (!id) { alert(L('pop.reloadNeeded')); return; }
    }
    mount();
    const pop = document.createElement('div');
    pop.className = 'pop';
    const w = Math.min(440, innerWidth - 16), h = Math.min(400, innerHeight - 16);
    rect = rect || { left: innerWidth / 2 - w / 2, bottom: innerHeight / 2 - h / 2, top: innerHeight / 2, width: w };
    let top = rect.bottom + 10;
    if (top + h > innerHeight - 8) top = Math.max(8, rect.top - h - 10);
    const left = Math.max(8, Math.min(rect.left, innerWidth - w - 8));
    pop.style.cssText = `left:${left}px;top:${top}px;width:${w}px;height:${h}px;`;
    const header = document.createElement('header');
    const label = document.createElement('span');
    label.textContent = 'Noto · ' + L('pop.title.' + (['explain', 'translate', 'explainImage', 'ask'].includes(job.action) ? job.action : 'default'));
    const close = document.createElement('button');
    close.textContent = '×';
    close.title = L('pop.closeEsc');
    close.addEventListener('click', () => pop.remove());
    header.append(label, close);
    const frame = document.createElement('iframe');
    frame.allow = 'clipboard-write';
    frame.src = chrome.runtime.getURL('popover/popover.html') + '#' + encodeURIComponent(id);
    pop.append(header, frame);
    shadow.appendChild(pop);

    header.addEventListener('mousedown', (e) => {
      if (e.target === close) return;
      e.preventDefault();
      const ox = e.clientX - pop.offsetLeft, oy = e.clientY - pop.offsetTop;
      pop.classList.add('drag');
      const move = (ev) => {
        pop.style.left = Math.max(0, Math.min(ev.clientX - ox, innerWidth - 60)) + 'px';
        pop.style.top = Math.max(0, Math.min(ev.clientY - oy, innerHeight - 30)) + 'px';
      };
      const up = () => { pop.classList.remove('drag'); removeEventListener('mousemove', move, true); removeEventListener('mouseup', up, true); };
      addEventListener('mousemove', move, true);
      addEventListener('mouseup', up, true);
    });
  }

  // ---------- floating AI window (the side panel UI, embedded in the page) ----------

  let dock = null;
  let dockFrame = null;
  let fabAllowed = false;
  let fabDismissed = false;

  const fab = document.createElement('div');
  fab.className = 'fab';
  fab.tabIndex = 0;
  fab.setAttribute('role', 'button');
  fab.setAttribute('aria-label', L('fab.aria'));
  const fabImg = document.createElement('img');
  fabImg.src = chrome.runtime.getURL('icons/icon48.png');
  fabImg.alt = '';
  const fabTip = document.createElement('span');
  fabTip.className = 'tip';
  fabTip.textContent = L('fab.tip');
  const fabHide = document.createElement('span');
  fabHide.className = 'hide';
  fabHide.textContent = '×';
  fabHide.title = L('fab.hideTip');
  fab.append(fabImg, fabTip, fabHide);
  shadow.appendChild(fab);
  fab.addEventListener('click', (e) => {
    if (e.target === fabHide) { fabDismissed = true; syncFab(); return; }
    openDock();
  });
  fab.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDock(); } });

  function syncFab() {
    fab.classList.toggle('on', fabAllowed && !fabDismissed && !(dock && !dock.hidden));
  }

  const ACADEMIC = /(^|\.)(arxiv\.org|openreview\.net|aclanthology\.org|semanticscholar\.org|ieeexplore\.ieee\.org|dl\.acm\.org|link\.springer\.com|sciencedirect\.com|nature\.com|science\.org|ncbi\.nlm\.nih\.gov|biorxiv\.org|medrxiv\.org|researchgate\.net|jstor\.org|wiley\.com|tandfonline\.com|mdpi\.com|frontiersin\.org|plos\.org|papers\.nips\.cc|proceedings\.mlr\.press|huggingface\.co)$/;

  async function initFab() {
    await globalThis.NotoI18n.ready;
    fab.setAttribute('aria-label', L('fab.aria'));
    fabTip.textContent = L('fab.tip');
    fabHide.title = L('fab.hideTip');
    if (window.top !== window || document.contentType === 'application/pdf') return;
    let mode = 'articles';
    try { mode = (await chrome.storage.local.get('settings')).settings?.fabMode || 'articles'; } catch { /* default */ }
    if (mode === 'off') fabAllowed = false;
    else if (isViewer || mode === 'all') fabAllowed = true;
    else if (mode === 'articles') {
      fabAllowed = ACADEMIC.test(location.hostname);
      if (!fabAllowed) {
        try { fabAllowed = typeof isProbablyReaderable === 'function' && isProbablyReaderable(document, { minContentLength: 200, minScore: 40 }); } catch { fabAllowed = false; }
      }
    } else fabAllowed = false; // 'reader': only inside the Noto reader
    mount();
    syncFab();
  }
  if (isViewer) document.addEventListener('noto-docready', initFab, { once: true });
  else setTimeout(initFab, 600);
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.settings) initFab(); });

  function openDock(opts = {}) {
    mount();
    hideBar();
    if (!dock) {
      dock = document.createElement('div');
      dock.className = 'dock';
      const w = Math.min(420, innerWidth - 24), h = Math.min(660, innerHeight - 24);
      dock.style.cssText = `left:${innerWidth - w - 16}px;top:${innerHeight - h - 16}px;width:${w}px;height:${h}px;`;
      const header = document.createElement('header');
      const t = document.createElement('span');
      t.className = 't';
      t.textContent = 'Noto';
      const toPanel = document.createElement('button');
      toPanel.textContent = L('dock.toPanel');
      toPanel.title = L('dock.toPanelTip');
      toPanel.addEventListener('click', () => { chrome.runtime.sendMessage({ type: 'openSidePanel' }); closeDock(); });
      const x = document.createElement('button');
      x.className = 'x';
      x.textContent = '×';
      x.title = L('dock.closeTip');
      x.setAttribute('aria-label', L('common.close'));
      x.addEventListener('click', closeDock);
      header.append(t, toPanel, x);
      const q = new URLSearchParams({ embed: '1' });
      if (opts.run) q.set('run', opts.run);
      if (opts.quote) q.set('quote', opts.quote.slice(0, 4000));
      dockFrame = document.createElement('iframe');
      dockFrame.allow = 'clipboard-write';
      dockFrame.src = chrome.runtime.getURL('sidepanel/sidepanel.html') + '?' + q;
      dock.append(header, dockFrame);
      shadow.appendChild(dock);
      header.addEventListener('mousedown', (e) => {
        if (e.target.closest('button')) return;
        e.preventDefault();
        const ox = e.clientX - dock.offsetLeft, oy = e.clientY - dock.offsetTop;
        dock.classList.add('drag');
        const move = (ev) => {
          dock.style.left = Math.max(0, Math.min(ev.clientX - ox, innerWidth - 80)) + 'px';
          dock.style.top = Math.max(0, Math.min(ev.clientY - oy, innerHeight - 40)) + 'px';
        };
        const up = () => { dock.classList.remove('drag'); removeEventListener('mousemove', move, true); removeEventListener('mouseup', up, true); };
        addEventListener('mousemove', move, true);
        addEventListener('mouseup', up, true);
      });
    } else {
      dock.hidden = false;
      if (opts.run || opts.quote) chrome.runtime.sendMessage({ type: 'dockRun', run: opts.run, quote: opts.quote }).catch(() => {});
    }
    syncFab();
  }

  function closeDock() {
    if (dock) dock.hidden = true;
    syncFab();
  }

  // ---------- bilingual page translation (web pages; the PDF reader has its own pane) ----------

  /** Same contract as lib/client.js streamLLM, but through the service worker (content scripts can't reach the model). */
  function streamBG(req, { onDelta, onThink, onDone, onError }) {
    let port;
    try { port = chrome.runtime.connect({ name: 'llm' }); } catch (e) { onError?.(e); return () => {}; }
    let finished = false;
    port.onMessage.addListener((m) => {
      if (m.type === 'delta') onDelta?.(m.text);
      else if (m.type === 'think') onThink?.(m.text);
      else if (m.type === 'done') { finished = true; onDone?.(); port.disconnect(); }
      else if (m.type === 'error') { finished = true; onError?.(new Error(m.message)); port.disconnect(); }
    });
    port.onDisconnect.addListener(() => { if (!finished) { finished = true; onError?.(new Error(L('bg.disconnected'))); } });
    port.postMessage({ type: 'start', req });
    return () => { if (!finished) { finished = true; port.disconnect(); } };
  }

  const TR_SEL = 'p, li, h1, h2, h3, h4, h5, h6, blockquote, dd, dt, figcaption, caption, td, th, summary';
  const TR_SKIP = 'nav, aside, footer, pre, code, script, style, noscript, button, select, textarea, svg, math, #noto-root, .noto-tr, [contenteditable=""], [contenteditable="true"], [aria-hidden="true"], .ltx_bibliography, [role="doc-bibliography"], #references, .references';
  const PH_SEL = 'math, mjx-container, .MathJax, .MathJax_Display, .katex, .ltx_Math, code, kbd, var, img, svg';
  const CJK_RE = /[぀-ヿ㐀-鿿가-힯]/g;

  let tr = null; // { translator, io, mo, items: Map, pill, lang }

  function alreadyInTarget(text, lang) {
    const letters = text.replace(/[\s\d\p{P}\p{S}]/gu, '').length || 1;
    const cjk = (text.match(CJK_RE) || []).length / letters;
    if (/中文|chinese|日本|japanese|한국|korean/i.test(lang)) return cjk > 0.3;
    if (/english|英文|英語/i.test(lang)) return cjk < 0.02 && /^[\x00-\x7f -ɏ -⁯]*$/.test(text.slice(0, 400));
    return false;
  }

  function trSource(el) {
    const clones = [];
    let out = '';
    (function walk(n) {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) out += c.data;
        else if (c.nodeType === 1) {
          if (c.matches('.noto-tr, script, style, #noto-root')) continue;
          if (c.matches(PH_SEL)) { out += `{{${clones.length}}}`; clones.push(c); }
          else if (c.tagName === 'BR') out += '\n';
          else walk(c);
        }
      }
    })(el);
    return { text: out.replace(/[ \t\r\n]+/g, ' ').trim(), clones };
  }

  function trCandidates() {
    const out = [];
    for (const el of document.body.querySelectorAll(TR_SEL)) {
      if (el.dataset.notoTr) continue;
      if (el.closest(TR_SKIP)) continue;
      const hd = el.closest('header');
      if (hd && !hd.closest('article, main')) continue; // site header, not the paper's title block
      if (el.querySelector(TR_SEL)) continue; // translate the innermost blocks only
      const t = el.textContent.trim();
      if (t.length < 8 || !/\p{L}{2}/u.test(t)) continue;
      if (alreadyInTarget(t, tr.lang)) continue;
      if (!el.getClientRects().length) continue;
      out.push(el);
    }
    return out;
  }

  function trScan() {
    if (!tr) return;
    for (const el of trCandidates()) {
      el.dataset.notoTr = 'waiting';
      tr.io.observe(el);
    }
    trPill();
  }

  function trQueue(els) {
    const batch = [];
    for (const el of els) {
      if (el.dataset.notoTr !== 'waiting') continue;
      tr.io.unobserve(el);
      const src = trSource(el);
      if (src.text.replace(/\{\{\d+\}\}/g, '').trim().length < 6) { el.dataset.notoTr = 'skip'; continue; }
      const id = 't' + (++tr.seq);
      const span = document.createElement('span');
      span.className = 'noto-tr loading';
      span.dataset.loading = L('tr.loading');
      span.lang = '';
      el.appendChild(span);
      el.dataset.notoTr = id;
      tr.items.set(id, { el, span, clones: src.clones });
      batch.push({ id, text: src.text });
    }
    if (batch.length) tr.translator.add(batch);
  }

  function trFill(id, text) {
    const it = tr?.items.get(id);
    if (!it) return;
    const { span, clones } = it;
    span.className = 'noto-tr';
    span.textContent = '';
    for (const part of text.split(/(\{\{\d+\}\})/)) {
      const m = /^\{\{(\d+)\}\}$/.exec(part);
      if (m && clones[+m[1]]) span.appendChild(clones[+m[1]].cloneNode(true));
      else if (part) span.appendChild(document.createTextNode(part));
    }
  }

  async function trStart() {
    if (tr || isViewer || document.contentType === 'application/pdf') return !!tr;
    let s = {};
    try { s = (await chrome.storage.local.get('settings')).settings || {}; } catch { /* defaults */ }
    const lang = s.translateLang || s.language || (globalThis.NotoI18n.lang === 'zh' ? '繁體中文' : 'English');
    const prov = (s.providers || []).find((p) => p.id === (s.translateProviderId || s.activeProviderId)) || {};
    tr = { lang, items: new Map(), seq: 0 };
    tr.translator = new NotoTr.Translator({
      stream: streamBG,
      lang,
      cacheKey: docKey() + '|' + (s.translateModel || prov.model || ''),
      concurrency: prov.type === 'ollama' ? 1 : 3,
      onItem: (id, text) => trFill(id, text),
      onError: (id, msg) => {
        const it = tr?.items.get(id);
        if (!it) return;
        it.span.className = 'noto-tr failed';
        it.span.textContent = '(' + L('tr.failed', { msg: String(msg).split('\n')[0].slice(0, 120) }) + ')';
        tr.lastError = msg;
      },
      onState: () => trPill()
    });
    tr.io = new IntersectionObserver((entries) => trQueue(entries.filter((e) => e.isIntersecting).map((e) => e.target)), { rootMargin: '900px 0px' });
    let t = 0;
    tr.mo = new MutationObserver((muts) => {
      if (!muts.some((m) => [...m.addedNodes].some((n) => n.nodeType === 1 && !n.closest?.('.noto-tr, #noto-root') && !n.classList?.contains('noto-tr')))) return;
      clearTimeout(t);
      t = setTimeout(trScan, 800);
    });
    tr.mo.observe(document.body, { childList: true, subtree: true });
    trScan();
    return true;
  }

  function trStop() {
    if (!tr) return false;
    tr.translator.stop();
    tr.io.disconnect();
    tr.mo.disconnect();
    document.querySelectorAll('.noto-tr').forEach((e) => e.remove());
    document.querySelectorAll('[data-noto-tr]').forEach((e) => delete e.dataset.notoTr);
    tr.pill?.remove();
    tr = null;
    return false;
  }

  function trPill() {
    if (!tr) return;
    if (!tr.pill) {
      const st = document.createElement('style');
      st.textContent = `
        .trpill { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); display: flex; align-items: center; gap: 10px;
          background: #1d2433; color: #eef1f6; border-radius: 999px; padding: 6px 8px 6px 14px; font-size: 13px; box-shadow: 0 6px 22px rgba(10,15,30,.3); white-space: nowrap; }
        .trpill b { color: #b9a2ff; font-weight: 700; }
        .trpill .n { color: #b3bccb; font-variant-numeric: tabular-nums; }
        .trpill button { all: unset; cursor: pointer; padding: 3px 10px; border-radius: 999px; background: rgba(255,255,255,.1); font-size: 12.5px; }
        .trpill button:hover { background: rgba(255,255,255,.2); }
        .trpill button:focus-visible { outline: 2px solid #8b5cf6; }`;
      tr.pill = document.createElement('div');
      tr.pill.className = 'trpill';
      tr.pill.setAttribute('role', 'status');
      const label = document.createElement('span');
      const n = document.createElement('span');
      n.className = 'n';
      const off = document.createElement('button');
      off.textContent = L('tr.off');
      off.addEventListener('click', trStop);
      tr.pill.append(label, n, off);
      tr.pill.prepend(st);
      shadow.appendChild(tr.pill);
      mount();
    }
    const [label, n] = tr.pill.querySelectorAll('span');
    label.innerHTML = '';
    const b = document.createElement('b');
    b.textContent = 'Noto';
    label.append(b, L('tr.pill', { lang: tr.lang }));
    const t = tr.translator;
    const busy = t.pending > 0;
    n.textContent = L(busy ? 'tr.progress' : 'tr.done', { n: t.done }) + (t.failed ? L('tr.failedCount', { n: t.failed }) : '');
    n.title = tr.lastError || '';
  }

  async function trToggle(want) {
    const on = want ?? (isViewer ? !window.__notoViewer?.translating : !tr);
    if (isViewer) return window.__notoViewer?.setTranslate(on) ?? false;
    return on ? trStart() : trStop();
  }

  // ---------- document text ----------

  async function getDocText() {
    if (isViewer) return window.__notoDoc ? window.__notoDoc.getText() : { error: L('doc.pdfNotReady'), code: 'notReady' };
    if (document.contentType === 'application/pdf') return { isPdf: true, url: location.href, title: document.title };
    let title = document.title;
    let text = '';
    const clone = document.cloneNode(true);
    const hasTr = !!clone.querySelector('.noto-tr');
    clone.querySelectorAll('.noto-tr, #noto-root').forEach((e) => e.remove()); // never send our own translations back
    try {
      if (typeof Readability !== 'undefined') {
        const art = new Readability(clone.cloneNode(true)).parse();
        if (art?.textContent && art.textContent.trim().length > 600) { text = art.textContent; title = art.title || title; }
      }
    } catch { /* fall back to innerText */ }
    if (!text) text = hasTr ? clone.body?.textContent || '' : document.body?.innerText || '';
    return { title, url: location.href, key: docKey(), paged: false, text: text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() };
  }

  // ---------- messages from the side panel / service worker ----------

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string' || !msg.type.startsWith('noto-')) return;
    if (isViewer && msg.tabId !== myTabId) return;
    switch (msg.type) {
      case 'noto-getText':
        getDocText().then(sendResponse, (e) => sendResponse({ error: e.message }));
        return true;
      case 'noto-run': {
        const same = sel && msg.text && normalize(sel.text) === normalize(msg.text);
        if (msg.action === 'explainImage') openPopover({ action: 'explainImage', imageUrl: msg.imageUrl }, null);
        else openPopover({ action: msg.action, text: same ? sel.text : msg.text, context: same ? sel.context : '' }, same ? sel.rect : null);
        hideBar();
        return;
      }
      case 'noto-applyHighlights':
        applyAutoHighlights(msg.items || []).then(sendResponse, (e) => sendResponse({ error: e.message }));
        return true;
      case 'noto-scrollTo':
        scrollToHighlight(msg.id).then((ok) => sendResponse({ ok }));
        return true;
      case 'noto-translate':
        Promise.resolve(trToggle(msg.on)).then((on) => sendResponse({ ok: true, on: !!on }), (e) => sendResponse({ ok: false, error: e.message }));
        return true;
      case 'noto-ping':
        sendResponse({ ok: true, isPdf: !isViewer && document.contentType === 'application/pdf', isViewer, dockOpen: !!(dock && !dock.hidden), translating: isViewer ? !!window.__notoViewer?.translating : !!tr, title: docTitle() });
        return;
      case 'noto-dock':
        if (msg.toggle && dock && !dock.hidden) closeDock();
        else openDock({ run: msg.run, quote: msg.quote });
        sendResponse({ ok: true });
        return;
      case 'noto-jump':
        jumpTo(msg).then(sendResponse, () => sendResponse({ ok: false }));
        return true;
      case 'noto-gotoPage':
        if (isViewer) window.__notoDoc?.gotoPage(msg.page);
        sendResponse({ ok: isViewer });
        return;
    }
  });

  // ---------- "Open with Noto" on Chrome's built-in PDF viewer ----------

  async function pdfButton() {
    if (isViewer || document.contentType !== 'application/pdf' || window.top !== window) return;
    await globalThis.NotoI18n.ready;
    let mode = 'button';
    try { mode = (await chrome.storage.local.get('settings')).settings?.pdfOpenMode || 'button'; } catch { /* default */ }
    if (mode === 'off') return;
    const s = document.createElement('style');
    s.textContent = `
      .pdfbtn { position: fixed; left: 18px; bottom: 18px; display: flex; align-items: center; gap: 2px; background: #1d2433; color: #eef1f6;
        border-radius: 999px; box-shadow: 0 6px 22px rgba(0,0,0,.35), 0 0 0 1px rgba(255,255,255,.08) inset; font-size: 13.5px; font-weight: 600;
        animation: noto-in .25s ease-out; }
      .pdfbtn button { all: unset; cursor: pointer; display: flex; align-items: center; gap: 8px; padding: 7px 8px 7px 8px; border-radius: 999px; }
      .pdfbtn .go { padding-right: 12px; }
      .pdfbtn .go:hover { background: rgba(255,255,255,.1); }
      .pdfbtn .go:focus-visible, .pdfbtn .x:focus-visible { outline: 2px solid #8b5cf6; }
      .pdfbtn img { width: 22px; height: 22px; border-radius: 6px; display: block; }
      .pdfbtn .x { width: 22px; height: 22px; padding: 0; justify-content: center; margin-right: 5px; color: rgba(255,255,255,.55); font-size: 15px; }
      .pdfbtn .x:hover { color: #fff; background: rgba(255,255,255,.12); }
      @keyframes noto-in { from { opacity: 0; transform: translateY(8px); } }`;
    const wrap = document.createElement('div');
    wrap.className = 'pdfbtn';
    const go = document.createElement('button');
    go.className = 'go';
    go.title = L('pdfbtn.tip');
    const img = document.createElement('img');
    img.src = chrome.runtime.getURL('icons/icon48.png');
    img.alt = '';
    go.append(img, L('pdfbtn.label'));
    go.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'openHereInViewer', url: location.href }).catch(() => {
        location.href = chrome.runtime.getURL('viewer/viewer.html') + '?file=' + encodeURIComponent(location.href);
      });
    });
    const x = document.createElement('button');
    x.className = 'x';
    x.textContent = '×';
    x.title = L('common.hide');
    x.setAttribute('aria-label', L('common.hide'));
    x.addEventListener('click', () => wrap.remove());
    wrap.append(go, x);
    shadow.append(s, wrap);
    mount();
  }
  pdfButton();

  // Shared with the bundled reader (same window there).
  window.__notoApi = { openPopover, normalize, reconcile, jumpTo, openDock, trToggle };
})();
