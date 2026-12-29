// Noto in-page layer — bilingual page translation.
// Classic script; modules share state through globalThis.__notoCore (see content/core.js).
(() => {
  const N = globalThis.__notoCore;
  if (!N || N.loaded.has('translate')) return;
  N.loaded.add('translate');
  const { isViewer, L, docKey, shadow, mount } = N;

  // ---------- bilingual page translation (web pages; the PDF reader has its own pane) ----------
  // Translations go under each paragraph, or into a pane beside the page (settings.translateLayout 'side').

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

  let tr = null; // { translator, io, mo, items: Map, pill, lang, side, pane }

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
      el.dataset.notoTr = id;
      if (tr.side) { tr.items.set(id, { el, span: paneRow(el), clones: src.clones }); batch.push({ id, text: src.text }); continue; }
      const span = document.createElement('span');
      span.className = 'noto-tr loading';
      span.dataset.loading = L('tr.loading');
      span.lang = '';
      el.appendChild(span);
      tr.items.set(id, { el, span, clones: src.clones });
      batch.push({ id, text: src.text });
    }
    if (batch.length) tr.translator.add(batch);
  }

  function trFill(id, text) {
    const it = tr?.items.get(id);
    if (!it) return;
    const { span, clones } = it;
    it.ok = true;
    if (tr.side) span.parentElement.classList.remove('loading');
    else span.className = 'noto-tr';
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
    try { s = await NotoStore.settings(); } catch { /* defaults */ }
    if (!(await translateGate(s))) return false;
    const lang = s.translateLang || s.language || (globalThis.NotoI18n.lang === 'zh' ? '繁體中文' : 'English');
    const prov = (s.providers || []).find((p) => p.id === (s.translateProviderId || s.activeProviderId)) || {};
    tr = { lang, items: new Map(), seq: 0, side: s.translateLayout === 'side' };
    if (tr.side) paneOpen();
    tr.translator = new NotoTr.Translator({
      stream: streamBG,
      lang,
      cacheKey: docKey() + '|' + (s.translateModel || prov.model || ''),
      concurrency: prov.type === 'ollama' ? 1 : 3,
      onItem: (id, text) => trFill(id, text),
      onError: (id, msg) => {
        const it = tr?.items.get(id);
        if (!it) return;
        if (tr.side) it.span.parentElement.className = 'it failed';
        else it.span.className = 'noto-tr failed';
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
    if (tr.pane) paneClose();
    tr = null;
    return false;
  }

  // ---------- the pane beside the page ----------

  const PANE_W = 'clamp(300px, 38vw, 520px)';

  function paneOpen() {
    const st = document.createElement('style');
    st.textContent = `
      .trpane { position: fixed; top: 0; right: 0; bottom: 0; width: ${PANE_W}; display: flex; flex-direction: column; background: #fbfaf7; color: #23283a;
        border-left: 1px solid #e3dfd5; box-shadow: -8px 0 30px rgba(10,15,30,.08); font-size: 14.5px; line-height: 1.75; }
      .trpane header { flex: none; display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 16px; border-bottom: 1px solid #e3dfd5; font-size: 13px; }
      .trpane header b { color: #7c3aed; }
      .trpane header .n { flex: 1; color: #8a8fa0; font-size: 12px; font-variant-numeric: tabular-nums; }
      .trpane header label { display: flex; align-items: center; gap: 4px; color: #5b6070; font-size: 12px; cursor: pointer; }
      .trpane header button { all: unset; cursor: pointer; width: 26px; height: 26px; text-align: center; line-height: 26px; border-radius: 6px; font-size: 18px; color: #8a8fa0; }
      .trpane header button:hover { background: rgba(124,58,237,.1); color: #23283a; }
      .trpane .list { flex: 1; overflow-y: auto; padding: 6px 18px 40vh; }
      .trpane .it { margin: 0 0 .7em; padding: 4px 8px; margin-left: -8px; border-radius: 7px; cursor: pointer; border-left: 3px solid transparent; }
      .trpane .it:hover { background: rgba(124,58,237,.07); }
      .trpane .it.cur { border-left-color: #8b5cf6; }
      .trpane .it.loading .tx::before { content: attr(data-loading); color: #8a8fa0; font-size: 12.5px; }
      .trpane .it.failed { color: #c2410c; font-size: 12.5px; }
      .trpane .src { display: none; }
      .trpane.both .src { display: block; color: #8a8fa0; font-size: 12.5px; line-height: 1.55; margin-bottom: 3px; }
      @media (prefers-color-scheme: dark) {
        .trpane { background: #151a24; color: #e6e9f0; border-left-color: #2a3142; }
        .trpane header { border-bottom-color: #2a3142; }
        .trpane header b { color: #b9a2ff; }
        .trpane header button:hover { color: #fff; }
      }
      .trpill.side { left: calc((100vw - ${PANE_W}) / 2); }`;
    const pane = document.createElement('aside');
    pane.className = 'trpane';
    pane.setAttribute('aria-label', L('tr.paneAria'));
    const head = document.createElement('header');
    const lang = document.createElement('b');
    lang.textContent = '→ ' + tr.lang;
    const n = document.createElement('span');
    n.className = 'n';
    const both = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.addEventListener('change', () => pane.classList.toggle('both', box.checked));
    both.append(box, L('tr.both'));
    const x = document.createElement('button');
    x.textContent = '×';
    x.title = L('tr.close');
    x.addEventListener('click', trStop);
    head.append(lang, n, both, x);
    const list = document.createElement('div');
    list.className = 'list';
    pane.append(st, head, list);
    shadow.appendChild(pane);
    mount();
    // Make room: the page moves left of the pane (fixed-position page elements stay where they are).
    const root = document.documentElement;
    tr.pane = { el: pane, list, n, rows: [], follow: true, followTimer: 0, margin: root.style.marginRight };
    root.style.marginRight = PANE_W;
    // The reader scrolls the translation themselves: stop following the page for a few seconds.
    list.addEventListener('wheel', () => {
      tr.pane.follow = false;
      clearTimeout(tr.pane.followTimer);
      tr.pane.followTimer = setTimeout(() => { if (tr?.pane) tr.pane.follow = true; }, 4000);
    }, { passive: true });
    tr.pane.onScroll = () => {
      if (tr?.pane.raf) return;
      tr.pane.raf = requestAnimationFrame(() => { if (tr?.pane) { tr.pane.raf = 0; paneSync(); } });
    };
    addEventListener('scroll', tr.pane.onScroll, { passive: true });
  }

  function paneClose() {
    removeEventListener('scroll', tr.pane.onScroll);
    tr.pane.el.remove();
    document.documentElement.style.marginRight = tr.pane.margin;
  }

  /** A row in the pane for this paragraph, kept in page order; returns the element that will hold the translation. */
  function paneRow(el) {
    const row = document.createElement('div');
    row.className = 'it loading';
    row.title = L('tr.paraTip');
    const src = document.createElement('div');
    src.className = 'src';
    src.textContent = el.textContent.replace(/\s+/g, ' ').trim().slice(0, 600);
    const tx = document.createElement('div');
    tx.className = 'tx';
    tx.dataset.loading = L('tr.loading');
    row.append(src, tx);
    row.addEventListener('click', () => paneJump(el));
    const { rows, list } = tr.pane;
    const at = rows.findIndex((r) => el.compareDocumentPosition(r.el) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (at < 0) { rows.push({ el, row }); list.append(row); }
    else { list.insertBefore(row, rows[at].row); rows.splice(at, 0, { el, row }); }
    return tx;
  }

  /** Scroll the page to a paragraph and mark it for a moment. */
  function paneJump(el) {
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.add('noto-trflash');
    setTimeout(() => el.classList.remove('noto-trflash'), 1800);
  }

  /** Mark the row of the first paragraph on screen and, unless the reader is scrolling the pane, bring it to the top. */
  function paneSync() {
    const { rows, list } = tr.pane;
    const first = rows.find((r) => r.el.getBoundingClientRect().bottom > 60);
    if (!first || first.row.classList.contains('cur')) return;
    list.querySelectorAll('.it.cur').forEach((r) => r.classList.remove('cur'));
    first.row.classList.add('cur');
    if (tr.pane.follow) list.scrollTo({ top: first.row.offsetTop - 8, behavior: 'smooth' });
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
      tr.pill.append(label, n);
      if (NotoSpeech.supported) {
        const read = document.createElement('button');
        read.textContent = L('spk.pairs');
        read.title = L('spk.pairsTip');
        read.addEventListener('click', trRead);
        tr.pill.append(read);
      }
      tr.pill.append(off);
      tr.pill.prepend(st);
      if (tr.side) tr.pill.classList.add('side');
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
    if (tr.pane) { tr.pane.n.textContent = n.textContent; paneSync(); }
  }

  // ---------- consent: page text may only go to the cloud with the user's say-so ----------

  const siteHost = () => {
    if (!isViewer) return location.hostname.toLowerCase();
    try { return new URL(window.__notoDoc?.url || '').hostname.toLowerCase(); } catch { return ''; }
  };
  const isExcluded = (list, host) => !!host && (list || []).some((h) => host === h || host.endsWith('.' + h));

  function notice(text) {
    mount();
    const n = document.createElement('div');
    n.className = 'notice';
    n.setAttribute('role', 'status');
    n.textContent = text;
    shadow.append(n);
    setTimeout(() => n.remove(), 4000);
  }

  function askConsent(endpoint, site) {
    return new Promise((resolve) => {
      mount();
      const box = document.createElement('div');
      box.className = 'consent';
      box.setAttribute('role', 'alertdialog');
      const title = document.createElement('b');
      title.textContent = L('tr.consent.title');
      const body = document.createElement('p');
      body.textContent = L('tr.consent.body', { endpoint, site: site || '—' });
      const row = document.createElement('div');
      row.className = 'row';
      const done = (v) => () => { box.remove(); resolve(v); };
      const ok = document.createElement('button');
      ok.className = 'primary';
      ok.textContent = L('tr.consent.ok');
      ok.addEventListener('click', done('ok'));
      const no = document.createElement('button');
      no.textContent = L('common.cancel');
      no.addEventListener('click', done('cancel'));
      row.append(ok, no);
      if (site) {
        const never = document.createElement('button');
        never.textContent = L('tr.consent.never');
        never.addEventListener('click', done('exclude'));
        row.append(never);
      }
      box.append(title, body, row);
      shadow.append(box);
      ok.focus();
    });
  }

  /** May this page be translated? Checks the user's excluded sites and, for cloud endpoints, asks once per endpoint. */
  async function translateGate(s) {
    const host = siteHost();
    if (isExcluded(s.translateExcluded, host)) { notice(L('tr.excluded', { host })); return false; }
    const prov = (s.providers || []).find((p) => p.id === (s.translateProviderId || s.activeProviderId));
    if (!prov?.cloud || s.translateConsent?.[prov.host]) return true;
    const r = await askConsent(prov.host, host);
    if (r === 'ok') { await NotoStore.consent('translate', prov.host); return true; }
    if (r === 'exclude') { await NotoStore.consent('exclude', host); notice(L('tr.excludedNow', { host })); }
    return false;
  }

  /** Speech language for a target-language name such as "繁體中文" or "English" (undefined: detect from the text). */
  function langTag(name) {
    if (/繁體|繁体|traditional|zh-?tw/i.test(name)) return 'zh-TW';
    if (/简体|簡體|simplified|zh-?cn/i.test(name)) return 'zh-CN';
    if (/中文|chinese/i.test(name)) return 'zh-TW';
    if (/english|英文|英語/i.test(name)) return 'en-US';
    if (/日本|japanese/i.test(name)) return 'ja-JP';
    if (/한국|korean|韓/i.test(name)) return 'ko-KR';
    return undefined;
  }

  /** Read translated paragraphs aloud, original then translation, starting from the first one on screen. */
  function trRead() {
    if (N.isSpeaking()) { N.stopSpeaking(); return; }
    const done = [...tr.items.values()].filter((it) => it.ok && it.span.textContent)
      .sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    const from = Math.max(0, done.findIndex((it) => it.el.getBoundingClientRect().bottom > 40));
    const pairs = done.slice(from).map((it) => {
      const r = document.createRange();
      r.setStart(it.el, 0);
      if (tr.side) r.setEnd(it.el, it.el.childNodes.length);
      else r.setEndBefore(it.span);
      return { orig: r, trans: it.span, transLang: langTag(tr.lang) };
    });
    if (!N.speakPairs(pairs)) notice(L('spk.none'));
  }

  const isTranslating = () => !!tr;

  async function trToggle(want) {
    const on = want ?? (isViewer ? !window.__notoViewer?.translating : !tr);
    if (isViewer) return window.__notoViewer?.setTranslate(on) ?? false;
    return on ? trStart() : trStop();
  }

  Object.assign(N, { trToggle, isTranslating, translateGate: async () => translateGate(await NotoStore.settings()) });
})();
