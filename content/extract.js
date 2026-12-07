// Noto in-page layer — document text for the model.
// Classic script; modules share state through globalThis.__notoCore (see content/core.js).
(() => {
  const N = globalThis.__notoCore;
  if (!N || N.loaded.has('extract')) return;
  N.loaded.add('extract');
  const { isViewer, L, docKey } = N;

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

  Object.assign(N, { getDocText });
})();
