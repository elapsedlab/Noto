// Noto in-page layer — shared context: shadow-DOM host, colours, document key.
// Runs as a content script on web pages and as a plain <script> inside the bundled PDF reader.
// The other content/*.js files are loaded after this one and share state through globalThis.__notoCore.
(() => {
  if (globalThis.__notoCore) return;
  const N = { loaded: new Set() };
  globalThis.__notoCore = N;

  const isViewer = location.protocol === 'chrome-extension:';
  const L = (k, v) => globalThis.NotoI18n.t(k, v);
  const COLORS = {
    yellow: 'rgba(255, 212, 0, .42)',
    green: 'rgba(52, 211, 153, .40)',
    blue: 'rgba(96, 165, 250, .40)',
    pink: 'rgba(244, 114, 182, .40)'
  };


  const docKey = () => (isViewer ? window.__notoDoc?.key || null : globalThis.NotoDocKey.keyFromUrl(location.href));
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
  shadow.querySelector('style').textContent += `
      .consent, .notice { position: fixed; left: 50%; bottom: 72px; transform: translateX(-50%); background: #1d2433; color: #eef1f6; border-radius: 12px;
        box-shadow: 0 10px 36px rgba(10,15,30,.4), 0 0 0 1px rgba(255,255,255,.08) inset; font-size: 13px; line-height: 1.5; }
      .consent { width: min(440px, 92vw); padding: 14px 16px; }
      .consent p { margin: 6px 0 12px; color: #cfd5e0; }
      .consent .row { display: flex; flex-wrap: wrap; gap: 8px; }
      .consent button { all: unset; cursor: pointer; padding: 6px 12px; border-radius: 8px; background: rgba(255,255,255,.1); font-size: 12.5px; }
      .consent button.primary { background: #7c3aed; font-weight: 600; }
      .consent button:hover { filter: brightness(1.2); }
      .consent button:focus-visible { outline: 2px solid #b9a2ff; }
      .notice { padding: 8px 14px; max-width: 92vw; }`;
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
    .noto-trflash { outline: 2px solid rgba(139, 92, 246, .85); outline-offset: 3px; border-radius: 3px; }
    h1 > .noto-tr, h2 > .noto-tr, h3 > .noto-tr, h4 > .noto-tr { font-size: .8em; }
    .textLayer mark.noto-hl { color: transparent; border-radius: 0; }
    mark.noto-hl.noto-flash { outline: 3px solid #8b5cf6; outline-offset: 1px; }
    mark.noto-jump { background: rgba(139, 92, 246, .32); color: inherit; border-radius: 2px; padding: 0; box-shadow: 0 0 0 2px rgba(139, 92, 246, .85); animation: noto-jump 2.8s ease-out forwards; }
    .textLayer mark.noto-jump { color: transparent; }
    @keyframes noto-jump { 0%, 60% { background: rgba(139, 92, 246, .36); } 100% { background: rgba(139, 92, 246, 0); box-shadow: 0 0 0 2px rgba(139, 92, 246, 0); } }
    @media (prefers-reduced-motion: reduce) { mark.noto-jump { animation: none; } }`;
  (document.head || document.documentElement).appendChild(style);

  function btn(label, title, fn, cls) {
    const b = document.createElement('button');
    b.textContent = label;
    b.title = title;
    if (cls) b.className = cls;
    b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    return b;
  }
  const sep = () => Object.assign(document.createElement('span'), { className: 'sep' });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  Object.assign(N, { isViewer, L, COLORS, docKey, docTitle, host, shadow, bar, mount, btn, sep, wait });
})();
