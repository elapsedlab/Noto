// Noto in-page layer — floating button and the in-page AI window.
// Classic script; modules share state through globalThis.__notoCore (see content/core.js).
(() => {
  const N = globalThis.__notoCore;
  if (!N || N.loaded.has('dock')) return;
  N.loaded.add('dock');
  const { isViewer, L, shadow, mount, hideBar } = N;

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

  const isDockOpen = () => !!(dock && !dock.hidden);

  function closeDock() {
    if (dock) dock.hidden = true;
    syncFab();
  }

  Object.assign(N, { openDock, closeDock, isDockOpen });
})();
