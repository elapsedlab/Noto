// Read text aloud with the browser's own speech synthesis (no network, no extra permissions), one sentence at a
// time so the sentence being spoken can be highlighted. Classic script: exposes globalThis.NotoSpeech, for
// content scripts and extension pages alike.
(() => {
  if (globalThis.NotoSpeech) return;
  // Looked up when used, not when this script loads (the engine can be replaced, and voices appear late).
  const getSynth = () => globalThis.speechSynthesis;
  const CJK = /[㐀-䶿一-鿿]/g;
  const KANA = /[぀-ヿ]/g;
  const HANGUL = /[가-힯]/g;

  /** BCP-47 language to speak `text` in. */
  function langOf(text) {
    const s = String(text).slice(0, 600);
    const n = Math.max(1, s.replace(/\s/g, '').length);
    if ((s.match(KANA) || []).length / n > 0.1) return 'ja-JP';
    if ((s.match(HANGUL) || []).length / n > 0.1) return 'ko-KR';
    // A Chinese answer that quotes English phrases is still Chinese.
    if ((s.match(CJK) || []).length / n > 0.1) return 'zh-TW';
    return 'en-US';
  }

  function pickVoice(lang) {
    const voices = getSynth()?.getVoices?.() || [];
    const base = lang.slice(0, 2).toLowerCase();
    const same = voices.filter((v) => v.lang?.toLowerCase().startsWith(base));
    return same.find((v) => v.lang.toLowerCase() === lang.toLowerCase() && v.localService) || same.find((v) => v.lang.toLowerCase() === lang.toLowerCase())
      || same.find((v) => v.localService) || same[0] || null;
  }

  /** Split into sentences, keeping offsets: [{ text, start, end }]. */
  function sentences(text) {
    // Periods inside abbreviations ("e.g.", "Fig. 3", "et al.") and decimals ("3.14") do not end a sentence.
    // The substitute has the same length, so offsets still point into the original text.
    const protectedText = text
      .replace(/\b(?:e\.g|i\.e|et al|Figs?|Eqs?|Tab|Sec|vs|cf|No|Dr|Prof|approx|Inc|Ltd)\./gi, (m) => m.replace(/\./g, '\u0001'))
      .replace(/\bpp?\.(?=\s?\d)/g, (m) => m.replace('.', '\u0001')) // page references: p.3, pp. 4-5
      .replace(/(\d)\.(?=\d)/g, '$1\u0001');
    const out = [];
    const re = /[^.!?。！？；;\n]+(?:[.!?。！？；;]+["'”’)\]」』]*|\n|$)|\n+/g;
    for (const m of protectedText.matchAll(re)) {
      const raw = text.slice(m.index, m.index + m[0].length);
      const trimmed = raw.trim();
      if (!/[\p{L}\p{N}]/u.test(trimmed)) continue;
      const lead = raw.length - raw.trimStart().length;
      out.push({ text: trimmed, start: m.index + lead, end: m.index + lead + trimmed.length });
    }
    return out;
  }

  /**
   * Sentences of the text inside a Range (or all the text of an element), each with a Range of its own:
   * [{ text, range }]. Works in any document.
   */
  function units(target) {
    const doc = (target.commonAncestorContainer || target).ownerDocument || document;
    const range = target.commonAncestorContainer ? target : (() => { const r = doc.createRange(); r.selectNodeContents(target); return r; })();
    const root = range.commonAncestorContainer.nodeType === 3 ? range.commonAncestorContainer.parentNode : range.commonAncestorContainer;
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      // formulas are not read: their rendered text is just symbols
      acceptNode: (n) => (range.intersectsNode(n) && !/^(SCRIPT|STYLE|NOSCRIPT)$/.test(n.parentElement?.tagName || '') && !n.parentElement?.closest('.katex, mjx-container, math') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT)
    });
    const pieces = []; // { node, from, to, at } where `at` is the offset in the joined text
    const blockOf = (node) => node.parentElement?.closest('p, li, h1, h2, h3, h4, h5, h6, td, th, blockquote, pre, figcaption, dd, dt, section, article, div');
    let joined = '';
    let prev = null;
    let n;
    while ((n = walker.nextNode())) {
      const from = n === range.startContainer ? range.startOffset : 0;
      const to = n === range.endContainer ? range.endOffset : n.data.length;
      if (to <= from) continue;
      // A new block starts a new line (and ends the sentence); elsewhere text nodes are just spaced apart.
      if (prev) joined += blockOf(prev) !== blockOf(n) ? '\n' : ' ';
      pieces.push({ node: n, from, to, at: joined.length });
      joined += n.data.slice(from, to);
      prev = n;
    }
    const locate = (pos, end) => {
      for (let i = 0; i < pieces.length; i++) {
        const p = pieces[i];
        const len = p.to - p.from;
        if (pos >= p.at && (pos < p.at + len || (end && pos <= p.at + len))) return { node: p.node, offset: p.from + (pos - p.at) };
      }
      return null;
    };
    const out = [];
    for (const s of sentences(joined)) {
      const a = locate(s.start, false), b = locate(s.end, true);
      if (!a || !b) continue;
      const r = doc.createRange();
      try { r.setStart(a.node, a.offset); r.setEnd(b.node, b.offset); } catch { continue; }
      out.push({ text: spoken(joined.slice(s.start, s.end)), range: r });
    }
    return out;
  }

  /** Text as it is read: inline markup leaves stray spaces inside brackets and before punctuation. */
  const spoken = (s) => s.replace(/\s+/g, ' ').replace(/([\[(「『（])\s+/g, '$1').replace(/\s+([\])」』），。,.;:!?、])/g, '$1').trim();

  function ensureStyle(doc = document) {
    if (doc.getElementById('noto-speak-style')) return;
    const st = doc.createElement('style');
    st.id = 'noto-speak-style';
    st.textContent = '::highlight(noto-speak) { background: rgba(139, 92, 246, .38); color: inherit; }';
    (doc.head || doc.documentElement).appendChild(st);
  }

  function mark(range) {
    try {
      if (!globalThis.CSS?.highlights) return;
      if (range) CSS.highlights.set('noto-speak', new Highlight(range));
      else CSS.highlights.delete('noto-speak');
    } catch { /* highlight API missing: speak without highlighting */ }
  }

  /**
   * items: [{ text, range?, lang? }]  → controller { pause, resume, next, prev, stop, state, index, count }
   * opts: { rate, start, onItem(i, item), onState(state: 'playing' | 'paused' | 'stopped') }
   */
  function play(items, opts = {}) {
    const synth = getSynth();
    if (!synth) throw new Error('speechSynthesis unavailable');
    synth.cancel();
    ensureStyle(items.find((i) => i.range)?.range.startContainer.ownerDocument || document);
    let i = Math.max(0, opts.start || 0);
    let state = 'playing';
    let run = 0; // invalidates callbacks of utterances that were cancelled
    const ctl = {
      get state() { return state; },
      get index() { return i; },
      get count() { return items.length; },
      rate: opts.rate || 1,
      pause() { if (state === 'playing') { synth.pause(); state = 'paused'; opts.onState?.(state); } },
      resume() { if (state === 'paused') { synth.resume(); state = 'playing'; opts.onState?.(state); } },
      next() { go(Math.min(items.length - 1, i + 1)); },
      prev() { go(Math.max(0, i - 1)); },
      stop() { run++; synth.cancel(); mark(null); state = 'stopped'; opts.onState?.(state); }
    };
    function speak() {
      const my = ++run;
      const it = items[i];
      if (!it) return ctl.stop();
      mark(it.range || null);
      opts.onItem?.(i, it);
      const u = new SpeechSynthesisUtterance(it.text);
      const lang = it.lang || langOf(it.text);
      u.lang = lang;
      const v = pickVoice(lang);
      if (v) u.voice = v;
      u.rate = ctl.rate;
      u.onend = () => { if (my !== run) return; if (i + 1 < items.length) { i++; speak(); } else ctl.stop(); };
      u.onerror = (e) => { if (my !== run || e.error === 'interrupted' || e.error === 'canceled') return; ctl.stop(); };
      synth.speak(u);
    }
    function go(k) { i = k; if (state === 'paused') { state = 'playing'; opts.onState?.(state); } synth.cancel(); speak(); }
    opts.onState?.(state);
    speak();
    addEventListener('pagehide', () => ctl.stop(), { once: true });
    return ctl;
  }

  globalThis.NotoSpeech = { get supported() { return !!getSynth(); }, langOf, sentences, units, play, pickVoice };
})();
