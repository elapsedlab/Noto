import * as pdfjsLib from '../vendor/pdfjs/build/pdf.min.mjs';
import { docKeyFromUrl, getSettings } from '../lib/storage.js';
import { originPattern, hasAccess, requestAccess, requestAllSites } from '../lib/perms.js';
import { streamLLM } from '../lib/client.js';

globalThis.pdfjsLib = pdfjsLib; // pdf_viewer.mjs reads the library from here
const { PDFViewer, EventBus, PDFLinkService, PDFFindController, RenderingStates } = await import('../vendor/pdfjs/web/pdf_viewer.mjs');

const VENDOR = chrome.runtime.getURL('vendor/pdfjs/');
pdfjsLib.GlobalWorkerOptions.workerSrc = VENDOR + 'build/pdf.worker.min.mjs';

const L = (k, v) => globalThis.NotoI18n.t(k, v);
const $ = (id) => document.getElementById(id);
await globalThis.NotoI18n.ready;
globalThis.NotoI18n.apply();
document.title = L('v.title');
const params = new URLSearchParams(location.search);
const fileUrl = params.get('file');

const container = $('viewerContainer');
const eventBus = new EventBus();
const linkService = new PDFLinkService({ eventBus });
const findController = new PDFFindController({ eventBus, linkService });
const viewer = new PDFViewer({
  container,
  viewer: $('viewer'),
  eventBus,
  linkService,
  findController,
  imageResourcesPath: VENDOR + 'web/images/'
});
linkService.setViewer(viewer);

let pdf = null;
let pageTexts = null; // string[] once extracted
let pageNorms = null;
let textPromise = null;

// ---------- status screen ----------

function status(title, text = '', showDrop = false) {
  $('status').hidden = false;
  $('statusTitle').textContent = title;
  $('statusText').textContent = text;
  $('drop').hidden = !showDrop;
  $('grant').hidden = true;
}

// ---------- loading ----------

async function openData(data, { key, name, url }) {
  status(L('v.parsing'));
  try {
    if (pdf) { await pdf.destroy(); pageTexts = pageNorms = textPromise = null; }
    pdf = await pdfjsLib.getDocument({
      data,
      cMapUrl: VENDOR + 'cmaps/',
      cMapPacked: true,
      standardFontDataUrl: VENDOR + 'standard_fonts/',
      isEvalSupported: false
    }).promise;
  } catch (e) {
    status(L('v.cantOpen'), e.message, true);
    return;
  }
  viewer.setDocument(pdf);
  linkService.setDocument(pdf, null);
  $('pages').textContent = '/ ' + pdf.numPages;
  let title = name;
  try {
    const meta = await pdf.getMetadata();
    const t = (meta.info?.Title || '').trim();
    if (t && t.length > 3 && !/^(untitled|microsoft word)/i.test(t)) title = t;
  } catch { /* keep file name */ }
  document.title = title + ' — Noto';
  $('title').textContent = title;
  window.__notoDoc = { key, title, url: url || location.href, getText, findPage, pageHas, gotoPage, isRendered };
  $('status').hidden = true;
  document.dispatchEvent(new CustomEvent('noto-docready'));
  chrome.runtime.sendMessage({ type: 'viewerReady' }).catch(() => {});
}

async function loadUrl(url) {
  const name = decodeURIComponent(url.split(/[?#]/)[0].split('/').pop() || 'document.pdf');
  $('title').textContent = name;
  $('native').hidden = false;
  status(L('v.downloading'), url);
  let buf;
  try {
    const r = await fetch(url, { credentials: 'include' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    buf = await r.arrayBuffer();
  } catch (e) {
    const local = url.startsWith('file:');
    status(L('v.cantRead'), local ? L('v.localHint') : L('v.remoteHint', { msg: e.message }), true);
    // Reading a PDF from another site needs that site's access, which is optional (see lib/perms.js).
    if (!local && originPattern(url) && !(await hasAccess(url))) {
      $('statusText').textContent = L('v.needAccess', { host: new URL(url).host });
      $('grant').hidden = false;
      $('grantSite').textContent = L('v.grantSite', { host: new URL(url).host });
      $('grantSite').onclick = async () => { if (await requestAccess(url)) loadUrl(url); };
      $('grantAll').onclick = async () => { if (await requestAllSites()) loadUrl(url); };
    }
    return;
  }
  const head = new TextDecoder('latin1').decode(new Uint8Array(buf, 0, Math.min(1024, buf.byteLength)));
  if (!head.includes('%PDF')) {
    status(L('v.notPdf'), L('v.notPdfHint'), true);
    return;
  }
  await openData(buf, { key: docKeyFromUrl(url), name, url });
}

async function loadFile(file) {
  const buf = await file.arrayBuffer();
  $('native').hidden = true;
  history.replaceState(null, '', '?name=' + encodeURIComponent(file.name));
  await openData(buf, { key: `local:${file.name}:${file.size}`, name: file.name.replace(/\.pdf$/i, '') });
}

// ---------- text for the model ----------

async function getText() {
  if (!pdf) return { error: L('doc.pdfNotReady'), code: 'notReady' };
  textPromise ||= (async () => {
    const texts = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      let s = '';
      for (const it of tc.items) if ('str' in it) s += it.str + (it.hasEOL ? '\n' : '');
      texts.push(s);
    }
    pageTexts = texts;
    pageNorms = texts.map((t) => window.__notoApi.normalize(t));
  })();
  await textPromise;
  const body = pageTexts
    .map((t, i) => `[p.${i + 1}]\n` + t.replace(/-\n(?=\p{Ll})/gu, '').replace(/\s*\n\s*/g, ' ').trim())
    .join('\n\n');
  const scanned = body.replace(/\[p\.\d+\]/g, '').trim().length < 200;
  return {
    title: window.__notoDoc.title,
    url: window.__notoDoc.url,
    key: window.__notoDoc.key,
    paged: true,
    pages: pdf.numPages,
    text: body,
    warning: scanned ? L('v.scanned') : ''
  };
}

function findPage(normQuote) {
  if (!pageNorms) return null;
  const i = pageNorms.findIndex((t) => t.includes(normQuote));
  return i >= 0 ? i + 1 : null;
}

function isRendered(n) {
  return viewer.getPageView(n - 1)?.renderingState === RenderingStates.FINISHED;
}

function pageHas(n, normQuote) {
  return !!pageNorms?.[n - 1]?.includes(normQuote);
}

function gotoPage(n) {
  n = Math.max(1, Math.min(Number(n) || 1, pdf?.numPages || 1));
  viewer.currentPageNumber = n;
}

// ---------- toolbar ----------

eventBus.on('pagesinit', () => {
  viewer.currentScaleValue = 'auto';
  resumePosition();
});

// Remember the page you were on, per document, and return to it next time. Stored locally like the highlights.
const posKey = () => (window.__notoDoc?.key ? 'pos:' + window.__notoDoc.key : null);
let posReady = false; // don't overwrite the saved page with page 1 while the document is still opening
async function resumePosition() {
  if (!posKey()) await new Promise((r) => document.addEventListener('noto-docready', r, { once: true }));
  const k = posKey();
  const p = k ? (await chrome.storage.local.get(k))[k]?.page : 0;
  if (p > 1 && p <= pdf.numPages) viewer.currentPageNumber = p;
  posReady = true;
}
let posTimer;
eventBus.on('pagechanging', (e) => {
  clearTimeout(posTimer);
  posTimer = setTimeout(() => { const k = posKey(); if (k && posReady) chrome.storage.local.set({ [k]: { page: e.pageNumber, t: Date.now() } }); }, 800);
});
eventBus.on('pagechanging', (e) => { $('page').value = e.pageNumber; });
eventBus.on('scalechanging', (e) => { $('fit').textContent = Math.round(e.scale * 100) + '%'; });
eventBus.on('textlayerrendered', (e) => document.dispatchEvent(new CustomEvent('noto-textlayer', { detail: { pageNumber: e.pageNumber } })));
addEventListener('resize', () => { const v = viewer.currentScaleValue; if (pdf && (v === 'page-width' || v === 'auto')) viewer.currentScaleValue = v; });

$('page').addEventListener('change', (e) => gotoPage(e.target.value));
$('zoomIn').onclick = () => { viewer.currentScale = Math.min(viewer.currentScale * 1.15, 5); };
$('zoomOut').onclick = () => { viewer.currentScale = Math.max(viewer.currentScale / 1.15, 0.3); };
$('fit').onclick = () => { viewer.currentScaleValue = viewer.currentScaleValue === 'page-width' ? 'auto' : 'page-width'; };

function find(again, backwards = false) {
  eventBus.dispatch('find', {
    source: window, type: again ? 'again' : '', query: $('find').value,
    caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: backwards, matchDiacritics: false
  });
}
$('find').addEventListener('input', () => find(false));
$('find').addEventListener('keydown', (e) => { if (e.key === 'Enter') find(true, e.shiftKey); });
addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); $('find').focus(); $('find').select(); }
  if (e.key === 'Escape') setCapture(false);
});

$('panel').onclick = () => window.__notoApi.openDock();
$('native').onclick = () => chrome.runtime.sendMessage({ type: 'openNative', url: fileUrl });
$('openFile').onclick = $('pick').onclick = () => $('file').click();
$('file').addEventListener('change', (e) => { if (e.target.files[0]) loadFile(e.target.files[0]); });

addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('dragging'); });
addEventListener('dragleave', () => document.body.classList.remove('dragging'));
addEventListener('drop', (e) => {
  e.preventDefault();
  document.body.classList.remove('dragging');
  const f = [...(e.dataTransfer?.files || [])].find((x) => x.type === 'application/pdf' || /\.pdf$/i.test(x.name));
  if (f) loadFile(f);
});

// ---------- region capture → figure / table / formula explanation ----------

const shade = $('shade');
const box = $('box');
function setCapture(on) {
  document.body.classList.toggle('capturing', on);
  $('capture').setAttribute('aria-pressed', String(on));
  box.style.display = 'none';
}
$('capture').onclick = () => setCapture(!document.body.classList.contains('capturing'));

shade.addEventListener('mousedown', (e) => {
  e.preventDefault();
  const x0 = e.clientX, y0 = e.clientY;
  const rectOf = (ev) => ({ left: Math.min(x0, ev.clientX), top: Math.min(y0, ev.clientY), width: Math.abs(ev.clientX - x0), height: Math.abs(ev.clientY - y0) });
  const move = (ev) => {
    const r = rectOf(ev);
    Object.assign(box.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  };
  const up = async (ev) => {
    removeEventListener('mousemove', move, true);
    removeEventListener('mouseup', up, true);
    const r = rectOf(ev);
    setCapture(false);
    if (r.width < 12 || r.height < 12) return;
    try {
      await explainRegion(r);
    } catch (err) {
      console.error(err);
    }
  };
  addEventListener('mousemove', move, true);
  addEventListener('mouseup', up, true);
});

async function explainRegion(r) {
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const pageEl = [...document.querySelectorAll('#viewer .page')].find((p) => {
    const b = p.getBoundingClientRect();
    return cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom;
  });
  if (!pageEl) return;
  const n = Number(pageEl.dataset.pageNumber);
  const pr = (pageEl.querySelector('.canvasWrapper') || pageEl).getBoundingClientRect();
  const clamp = (v) => Math.max(0, Math.min(1, v));
  const fx0 = clamp((r.left - pr.left) / pr.width), fy0 = clamp((r.top - pr.top) / pr.height);
  const fx1 = clamp((r.left + r.width - pr.left) / pr.width), fy1 = clamp((r.top + r.height - pr.top) / pr.height);

  // Re-render the page off-screen at a fixed high scale so the crop is sharp at any zoom level.
  const page = await pdf.getPage(n);
  const vp = page.getViewport({ scale: 2.5, rotation: viewer.pagesRotation });
  const full = document.createElement('canvas');
  full.width = Math.ceil(vp.width);
  full.height = Math.ceil(vp.height);
  await page.render({ canvasContext: full.getContext('2d'), viewport: vp }).promise;
  const sx = Math.floor(fx0 * full.width), sy = Math.floor(fy0 * full.height);
  const sw = Math.max(1, Math.ceil((fx1 - fx0) * full.width)), sh = Math.max(1, Math.ceil((fy1 - fy0) * full.height));
  const k = Math.min(1, 1600 / Math.max(sw, sh));
  const out = document.createElement('canvas');
  out.width = Math.round(sw * k);
  out.height = Math.round(sh * k);
  const g = out.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, out.width, out.height);
  g.drawImage(full, sx, sy, sw, sh, 0, 0, out.width, out.height);

  await getText().catch(() => {});
  window.__notoApi.openPopover({ action: 'explainImage', image: out.toDataURL('image/png'), context: (pageTexts?.[n - 1] || '').slice(0, 3500) }, r);
}

// ---------- translation pane ----------

const trState = { on: false, inline: false, translator: null, built: new Set(), io: null, follow: true, followTimer: 0 };
window.__notoViewer = {
  get translating() { return trState.on; },
  setTranslate: (on) => setTranslate(on)
};

/** Group a page's text items into paragraphs using line positions. */
async function pageParagraphs(n) {
  const page = await pdf.getPage(n);
  const tc = await page.getTextContent();
  const lines = [];
  let cur = null;
  for (const it of tc.items) {
    if (!('str' in it)) continue;
    const x = it.transform[4], y = it.transform[5], h = Math.abs(it.transform[3]) || it.height || 10;
    if (!cur) cur = { text: '', x, y, h, w: 0 };
    cur.text += it.str;
    cur.w = Math.max(cur.w, x + (it.width || 0) - cur.x);
    cur.h = Math.max(cur.h, h);
    if (it.hasEOL) { lines.push(cur); cur = null; }
  }
  if (cur) lines.push(cur);
  const useful = lines.filter((l) => l.text.trim());
  const maxW = Math.max(1, ...useful.map((l) => l.w));
  const paras = [];
  let p = null, prev = null;
  for (const l of useful) {
    const t = l.text.replace(/\s+/g, ' ').trim();
    let brk = !p;
    if (prev && !brk) {
      const gap = prev.y - l.y;                     // PDF y grows upwards
      if (gap > prev.h * 1.75 || gap < -prev.h) brk = true;   // blank space, or jump to the next column
      else if (Math.abs(l.h - prev.h) > prev.h * 0.22) brk = true; // font size changes: heading ↔ body
      else if (prev.w < maxW * 0.72 && /[.:!?。：！？]$/.test(prev.text.trim())) brk = true; // short last line of a paragraph
    }
    if (brk) { if (p) paras.push(p); p = { text: t }; }
    else p.text = /-$/.test(p.text) && /^\p{Ll}/u.test(t) ? p.text.slice(0, -1) + t : p.text + ' ' + t;
    prev = l;
  }
  if (p) paras.push(p);
  return paras.map((x) => x.text).filter((t) => t.length > 2 && !/^[\d\s.,()[\]-]+$/.test(t));
}

async function setTranslate(on) {
  if (!pdf) return false;
  if (on === trState.on) return on;
  trState.on = on;
  $('translate').setAttribute('aria-pressed', String(on));
  document.body.classList.toggle('tr', on);
  $('trPane').hidden = !on;
  dispatchEvent(new Event('resize'));
  if (!on) {
    trState.translator?.stop();
    trState.translator = null;
    trState.io?.disconnect();
    trState.built.clear();
    $('trBody').textContent = '';
    return false;
  }
  if (!(await window.__notoApi.translateGate())) {
    trState.on = false;
    $('translate').setAttribute('aria-pressed', 'false');
    document.body.classList.remove('tr');
    return false;
  }
  const s = await getSettings();
  setLayout(s.translateLayout === 'inline', false); // the page sections do not exist yet
  const lang = s.translateLang || s.language;
  const prov = s.providers.find((p) => p.id === (s.translateProviderId || s.activeProviderId)) || s.providers[0];
  $('trLang').textContent = '→ ' + lang;
  const body = $('trBody');
  body.textContent = '';
  trState.translator = new NotoTr.Translator({
    stream: streamLLM,
    lang,
    cacheKey: window.__notoDoc.key + '|' + (s.translateModel || prov.model || ''),
    concurrency: prov.type === 'ollama' ? 1 : 3,
    onItem: (id, text) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.className = '';
      el.querySelector('.tx').textContent = text;
    },
    onError: (id, msg) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.className = 'failed';
      el.querySelector('.tx').textContent = L('tr.failed', { msg: String(msg).split('\n')[0].slice(0, 160) });
    },
    onState: () => {
      const t = trState.translator;
      if (t) $('trCount').textContent = L(t.pending ? 'tr.progress' : 'tr.done', { n: t.done }) + (t.failed ? L('tr.failedCount', { n: t.failed }) : '');
    }
  });
  // One section per page; paragraphs are extracted and translated when the section comes near view.
  trState.io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) buildPage(Number(e.target.dataset.page));
  }, { root: body, rootMargin: '600px 0px' });
  for (let i = 1; i <= pdf.numPages; i++) {
    const sec = document.createElement('section');
    sec.dataset.page = i;
    sec.id = 'trp-' + i;
    const h = document.createElement('h4');
    h.textContent = L('v.pageN', { n: i });
    h.onclick = () => gotoPage(i);
    sec.append(h);
    body.append(sec);
    trState.io.observe(sec);
  }
  syncPane(viewer.currentPageNumber, true);
  return true;
}

async function buildPage(n) {
  if (!trState.on || trState.built.has(n)) return;
  trState.built.add(n);
  const sec = document.getElementById('trp-' + n);
  const paras = await pageParagraphs(n);
  if (!trState.on) return;
  const items = [];
  paras.forEach((text, i) => {
    const p = document.createElement('p');
    p.id = `tr-${n}-${i}`;
    p.className = 'loading';
    p.dataset.loading = L('tr.loading');
    const src = document.createElement('span');
    src.className = 'src';
    src.textContent = text;
    const tx = document.createElement('span');
    tx.className = 'tx';
    p.append(src, tx);
    p.title = L('v.paraTip');
    p.onclick = () => {
      if (trState.inline) setLayout(false); // the original is under the bilingual text: show the PDF first
      window.__notoApi.jumpTo({ quote: text.slice(0, 160), page: n });
    };
    sec.append(p);
    items.push({ id: p.id, text });
  });
  if (!paras.length) { const e = document.createElement('p'); e.className = 'muted'; e.textContent = L('v.noText'); sec.append(e); }
  await trState.translator?.add(items);
}

/** Pane beside the PDF, or bilingual text over the whole width (each original paragraph, then its translation). */
function setLayout(inline, sync = true) {
  trState.inline = inline;
  document.body.classList.toggle('trInline', inline);
  $('trBody').classList.toggle('inline', inline);
  const swap = $('trSwap');
  swap.textContent = L(inline ? 'v.trToSide' : 'v.trToInline');
  swap.title = L(inline ? 'v.trToSideTip' : 'v.trToInlineTip');
  dispatchEvent(new Event('resize'));
  if (sync && trState.on) syncPane(viewer.currentPageNumber, true);
}

function syncPane(n, force) {
  if (!trState.on) return;
  buildPage(n);
  if (n < pdf.numPages) buildPage(n + 1);
  document.querySelectorAll('#trBody section.cur').forEach((s) => s.classList.remove('cur'));
  const sec = document.getElementById('trp-' + n);
  sec?.classList.add('cur');
  if (sec && (trState.follow || force)) $('trBody').scrollTo({ top: sec.offsetTop - 4, behavior: force ? 'auto' : 'smooth' });
}
eventBus.on('pagechanging', (e) => syncPane(e.pageNumber));
// While the reader scrolls the translation themselves, stop auto-following for a few seconds.
$('trBody').addEventListener('wheel', () => { trState.follow = false; clearTimeout(trState.followTimer); trState.followTimer = setTimeout(() => (trState.follow = true), 4000); }, { passive: true });
$('translate').onclick = () => setTranslate(!trState.on);
$('trClose').onclick = () => setTranslate(false);
$('trSwap').onclick = () => setLayout(!trState.inline);
$('trBoth').onchange = (e) => $('trBody').classList.toggle('both', e.target.checked);
addEventListener('keydown', (e) => { if (e.altKey && e.shiftKey && e.code === 'KeyT') { e.preventDefault(); setTranslate(!trState.on); } });

// ---------- go ----------

if (fileUrl) loadUrl(fileUrl);
else status(L('v.welcome'), L('v.welcomeHint'), true);
