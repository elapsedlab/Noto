// Noto in-page layer — selection toolbar and answer popover.
// Classic script; modules share state through globalThis.__notoCore (see content/core.js).
(() => {
  const N = globalThis.__notoCore;
  if (!N || N.loaded.has('toolbar')) return;
  N.loaded.add('toolbar');
  const { L, COLORS, docTitle, host, shadow, bar, mount, btn, sep, loadHighlights, saveHighlights, addHighlightFromSelection } = N;

  // ---------- selection toolbar ----------

  // Same patterns as looksLikeCitation() in lib/refs.js (content scripts cannot import modules).
  const CITE_NUM = /^[\[(]\s*\d{1,3}(?:\s*[,–\-—;]\s*\d{1,3})*\s*[\])]$/;
  const CITE_AUTHOR = /^\(?\s*[\p{Lu}][\p{L}'’\-]+(?:\s+et\s+al\.?|\s+(?:and|&)\s+[\p{Lu}][\p{L}'’\-]+)?,?\s*\(?(?:19|20)\d\d[a-z]?\s*\)?$/u;
  const looksLikeCitation = (t) => t.length <= 80 && (CITE_NUM.test(t) || CITE_AUTHOR.test(t));

  let sel = null; // { text, range, rect, context }
  let barMode = null;
  const getSel = () => sel;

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
      if (NotoSpeech.supported) bar.append(btn(L('bar.read'), L('bar.readTip'), () => { N.speakRange(sel.range); hideBar(); }));
      if (looksLikeCitation(sel.text.trim())) {
        bar.append(btn(L('bar.reference'), L('bar.referenceTip'), () => { N.openDock({ run: 'refs', quote: sel.text.trim() }); hideBar(); }), sep());
      }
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
        const d = await N.getDocText();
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

  Object.assign(N, { openPopover, hideBar, getSel });
})();
