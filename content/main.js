// Noto in-page layer — messages from the side panel / service worker, and the "Open with Noto" button.
// Classic script; modules share state through globalThis.__notoCore (see content/core.js).
(() => {
  const N = globalThis.__notoCore;
  if (!N || N.loaded.has('main')) return;
  N.loaded.add('main');
  const { isViewer, L, docTitle, shadow, mount, normalize, reconcile, applyAutoHighlights, scrollToHighlight, jumpTo, openPopover, hideBar, openDock, closeDock, isDockOpen, trToggle, isTranslating, getSel, getDocText } = N;

  let myTabId = null;
  if (isViewer) chrome.tabs.getCurrent((t) => { myTabId = t?.id ?? null; });

  // ---------- messages from the side panel / service worker ----------

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string' || !msg.type.startsWith('noto-')) return;
    if (isViewer && msg.tabId !== myTabId) return;
    switch (msg.type) {
      case 'noto-getText':
        getDocText().then(sendResponse, (e) => sendResponse({ error: e.message }));
        return true;
      case 'noto-run': {
        const sel = getSel();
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
        sendResponse({ ok: true, isPdf: !isViewer && document.contentType === 'application/pdf', isViewer, dockOpen: isDockOpen(), translating: isViewer ? !!window.__notoViewer?.translating : isTranslating(), title: docTitle() });
        return;
      case 'noto-dock':
        if (msg.toggle && isDockOpen()) closeDock();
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
    try { mode = (await NotoStore.settings()).pdfOpenMode || 'button'; } catch { /* default */ }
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
  window.__notoApi = { openPopover, normalize, reconcile, jumpTo, openDock, trToggle, translateGate: N.translateGate };
})();
