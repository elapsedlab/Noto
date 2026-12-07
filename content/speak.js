// Noto in-page layer — read aloud with sentence highlighting (see lib/speech.js).
// Classic script; modules share state through globalThis.__notoCore (see content/core.js).
(() => {
  const N = globalThis.__notoCore;
  if (!N || N.loaded.has('speak')) return;
  N.loaded.add('speak');
  const { L, shadow, mount } = N;

  const RATES = [0.75, 1, 1.25, 1.5, 2];
  let ctl = null;
  let bar = null;
  let rebuild = null;   // (mode) → items, for paired reading
  let mode = 'both';
  let rate = 1;
  NotoStore.settings().then((s) => { rate = Number(s.ttsRate) || 1; }).catch(() => {});

  function ui() {
    if (bar) return bar;
    const st = document.createElement('style');
    st.textContent = `
      .speak { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); display: flex; align-items: center; gap: 6px; background: #1d2433; color: #eef1f6;
        border-radius: 999px; padding: 5px 8px 5px 12px; font-size: 13px; box-shadow: 0 6px 22px rgba(10,15,30,.35); white-space: nowrap; max-width: 96vw; }
      .speak .pos { color: #b3bccb; font-variant-numeric: tabular-nums; min-width: 44px; }
      .speak button, .speak select { all: unset; cursor: pointer; padding: 3px 9px; border-radius: 999px; background: rgba(255,255,255,.1); font-size: 12.5px; }
      .speak select { padding: 3px 6px; background: rgba(255,255,255,.1); color: #eef1f6; }
      .speak select option { color: #1d2433; }
      .speak button:hover { background: rgba(255,255,255,.2); }
      .speak button:focus-visible, .speak select:focus-visible { outline: 2px solid #b9a2ff; }`;
    bar = document.createElement('div');
    bar.className = 'speak';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', L('spk.aria'));
    const mk = (cls, label, title, fn) => {
      const b = document.createElement('button');
      b.className = cls;
      b.textContent = label;
      b.title = title;
      b.setAttribute('aria-label', title);
      b.addEventListener('click', fn);
      return b;
    };
    const pos = document.createElement('span');
    pos.className = 'pos';
    pos.setAttribute('aria-live', 'off');
    const toggle = mk('toggle', '⏸', L('spk.pause'), () => { if (!ctl) return; if (ctl.state === 'paused') ctl.resume(); else ctl.pause(); });
    const sp = document.createElement('select');
    sp.className = 'rate';
    sp.title = L('spk.rate');
    sp.setAttribute('aria-label', L('spk.rate'));
    for (const r of RATES) sp.append(new Option(r + '×', String(r)));
    sp.addEventListener('change', () => {
      rate = Number(sp.value); // takes effect from the next sentence
      if (ctl) ctl.rate = rate;
      NotoStore.consent('rate', rate).catch(() => {});
    });
    const md = document.createElement('select');
    md.className = 'mode';
    md.hidden = true;
    md.title = L('spk.mode');
    md.setAttribute('aria-label', L('spk.mode'));
    for (const [v, k] of [['both', 'spk.both'], ['orig', 'spk.orig'], ['trans', 'spk.trans']]) md.append(new Option(L(k), v));
    md.addEventListener('change', () => { mode = md.value; restart(); });
    bar.append(st, mk('prev', '⏮', L('spk.prev'), () => ctl?.prev()), toggle, mk('next', '⏭', L('spk.next'), () => ctl?.next()), pos, sp, md, mk('stop', '✕', L('spk.stop'), stop));
    return bar;
  }

  function sync() {
    if (!bar || !ctl) return;
    bar.querySelector('.toggle').textContent = ctl.state === 'paused' ? '▶' : '⏸';
    bar.querySelector('.toggle').title = L(ctl.state === 'paused' ? 'spk.resume' : 'spk.pause');
    bar.querySelector('.pos').textContent = `${ctl.index + 1} / ${ctl.count}`;
    bar.querySelector('.rate').value = String(rate);
  }

  function stop() {
    const c = ctl;
    ctl = null;
    rebuild = null;
    c?.stop();
    bar?.remove();
  }

  function begin(items, start = 0) {
    if (!items.length) { stop(); return false; }
    ctl?.stop();
    mount();
    const el = ui();
    if (!el.isConnected) shadow.append(el);
    el.querySelector('.mode').hidden = !rebuild;
    ctl = NotoSpeech.play(items, {
      rate, start,
      onItem: (i, it) => {
        sync();
        try { const r = it.range?.getBoundingClientRect(); if (r && (r.top < 0 || r.bottom > innerHeight)) it.range.startContainer.parentElement?.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch { /* ignore */ }
      },
      onState: (s) => { if (s === 'stopped') { bar?.remove(); ctl = null; } else sync(); }
    });
    return true;
  }

  /** Read the sentences of a selection, highlighting each as it is spoken. */
  function speakRange(range) {
    if (!NotoSpeech.supported) return false;
    rebuild = null;
    return begin(NotoSpeech.units(range));
  }

  /**
   * Paragraph pairs [{ orig: Range, trans: Element }] → read original then translation of each, sentence by sentence.
   * Changing the mode in the player restarts from the paragraph being read.
   */
  function speakPairs(pairs) {
    if (!NotoSpeech.supported || !pairs.length) return false;
    const build = (m, from = 0) => {
      const items = [];
      pairs.slice(from).forEach((p, k) => {
        const para = from + k;
        if (m !== 'trans') for (const u of NotoSpeech.units(p.orig)) items.push({ ...u, para });
        if (m !== 'orig') for (const u of NotoSpeech.units(p.trans)) items.push({ ...u, lang: p.transLang, para });
      });
      return items;
    };
    rebuild = (m, from) => build(m, from);
    mode = 'both';
    const ok = begin(build(mode));
    if (ok) bar.querySelector('.mode').value = 'both';
    return ok;
  }

  function restart() {
    if (!ctl || !rebuild) return;
    const cur = ctl.index;
    // Find the paragraph being read to keep the place.
    const items = rebuild('both', 0);
    const para = items[Math.min(cur, items.length - 1)]?.para ?? 0;
    const fresh = rebuild(mode, para);
    ctl.stop();
    begin(fresh);
  }

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ctl) stop(); }, true);

  Object.assign(N, { speakRange, speakPairs, stopSpeaking: stop, isSpeaking: () => !!ctl });
})();
