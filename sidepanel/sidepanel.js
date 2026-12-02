import { getSettings, saveSettings, activeProvider, CONTENT_FILES } from '../lib/storage.js';
import { paperSystem, QUICK_ACTIONS, HL_TYPES, autoHighlightPrompt } from '../lib/prompts.js';
import { streamLLM, completeLLM, send } from '../lib/client.js';
import { renderMarkdown } from '../lib/markdown.js';
import { answerView } from '../lib/answer.js';
import { planContext, docStats, hasDigest } from '../lib/context.js';
import { sections, docBudget } from '../lib/longdoc.js';
import { resolveProvider } from '../lib/run.js';
import { pageIndex, locate, cleanQuote } from '../lib/anchor.js';

const L = (k, v) => globalThis.NotoI18n.t(k, v);
const $ = (id) => document.getElementById(id);
const VIEWER = chrome.runtime.getURL('viewer/viewer.html');
const SWATCH = { yellow: '#f2c200', green: '#34d399', blue: '#60a5fa', pink: '#f472b6' };
const thread = $('thread');
const params = new URLSearchParams(location.search);
const EMBED = params.has('embed'); // inside the floating in-page window: bound to its own tab

let settings;
let tab = null;      // active tab in this window
let doc = null;      // { title, url, key, text, paged, ... } or { error } / { isPdf }
let history = [];    // [{ role, content, label?, quote? }]
let cancel = null;
let loadToken = 0;
let quote = '';
let docIndex = []; // [{ page, norm }] for resolving quotes in answers

// ---------- talking to the page ----------

const isViewer = (t) => !!t?.url?.startsWith(VIEWER);

async function toPage(msg) {
  if (!tab?.id) return undefined;
  if (isViewer(tab)) return chrome.runtime.sendMessage({ ...msg, tabId: tab.id }).catch(() => undefined);
  try {
    return await chrome.tabs.sendMessage(tab.id, msg);
  } catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: CONTENT_FILES });
      return await chrome.tabs.sendMessage(tab.id, msg);
    } catch {
      return undefined;
    }
  }
}

async function fetchDoc() {
  if (!tab?.url) return { error: L('doc.noTab') };
  if (/^(chrome|edge|about|devtools|chrome-search|view-source):/.test(tab.url) || /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/.test(tab.url)) {
    return { error: L('doc.restricted') };
  }
  if (tab.url.startsWith('chrome-extension:') && !isViewer(tab)) return { error: L('doc.extPage') };
  for (let i = 0; i < 24; i++) {
    const r = await toPage({ type: 'noto-getText' });
    if (r && r.code !== 'notReady') return r;
    if (!isViewer(tab) && r === undefined) break;
    await new Promise((res) => setTimeout(res, 500));
  }
  return { error: isViewer(tab) ? L('doc.pdfNotReadyRetry') : L('doc.unreadable') };
}

async function loadDoc() {
  const token = ++loadToken;
  cancel?.();
  if (EMBED) tab = (await chrome.tabs.getCurrent()) || tab;
  else [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  $('docTitle').textContent = L('sp.loading');
  $('docMeta').textContent = '';
  const d = await fetchDoc();
  if (token !== loadToken) return;
  doc = d;
  docIndex = pageIndex(d);
  const meta = $('docMeta');
  meta.textContent = '';
  if (d.isPdf) {
    $('docTitle').textContent = d.title || 'PDF';
    meta.append(L('doc.nativePdf'));
    const b = document.createElement('button');
    b.className = 'btn primary sm';
    b.textContent = L('popup.openReader');
    b.onclick = () => chrome.tabs.update(tab.id, { url: `${VIEWER}?file=${encodeURIComponent(d.url)}` });
    meta.append(document.createElement('br'), b);
  } else if (d.error) {
    $('docTitle').textContent = tab?.title || L('doc.cantRead');
    meta.textContent = d.error;
  } else {
    $('docTitle').textContent = d.title || tab.title || L('doc.untitled');
    await renderDocMeta();
  }
  await loadHistory();
  renderNotes();
  const ping = d.text ? await toPage({ type: 'noto-ping' }) : null;
  const tb = $('trToggle');
  if (tb) tb.textContent = L(ping?.translating ? 'qa.translateOff' : 'qa.translateOn');
}

let metaToken = 0;
async function renderDocMeta() {
  const token = ++metaToken;
  const meta = $('docMeta');
  if (!doc?.text) { meta.textContent = ''; return; }
  const st = docStats(settings, doc);
  const ready = st.fits ? false : await hasDigest(settings, doc);
  if (token !== metaToken) return; // a newer refresh is already drawing
  meta.textContent = '';
  const parts = [];
  if (doc.pages) parts.push(L('meta.pages', { n: doc.pages }));
  parts.push(L('meta.tokens', { n: st.tokens.toLocaleString() }));
  meta.append(parts.join(' · '));
  if (doc.warning) {
    const w = document.createElement('div');
    w.className = 'warn';
    w.textContent = doc.warning;
    meta.append(w);
  }
  if (st.fits) return;
  const box = document.createElement('div');
  box.className = 'longmode';
  const head = document.createElement('div');
  const hb = document.createElement('b');
  hb.textContent = L('long.title');
  head.append(hb);
  head.append(L('long.over', { budget: st.budget.toLocaleString(), ctx: st.ctx.toLocaleString() }));
  const how = document.createElement('div');
  how.className = 'muted';
  how.textContent = ready
    ? L('long.ready')
    : L('long.how', { n: st.sectionCount });
  box.append(head, how);
  if (!ready) {
    const b = document.createElement('button');
    b.className = 'btn sm';
    b.textContent = L('long.build');
    b.onclick = () => buildNotesNow();
    box.append(b);
  }
  meta.append(box);
}

// ---------- chat ----------

const chatKey = () => (doc?.key ? 'chat:' + doc.key : null);

async function loadHistory() {
  const k = chatKey();
  history = k ? (await chrome.storage.local.get(k))[k] || [] : [];
  renderThread();
}
function persist() {
  const k = chatKey();
  if (k) chrome.storage.local.set({ [k]: history.slice(-80) });
}

function bubble(m) {
  const el = document.createElement('div');
  el.className = 'msg ' + (m.role === 'note' ? 'sys' : m.role);
  if (m.role === 'user') {
    if (m.quote) {
      const q = document.createElement('span');
      q.className = 'cite';
      q.textContent = m.quote;
      el.append(q);
    }
    el.append(m.action ? L('qa.' + m.action) : m.label || m.text || m.content);
  } else if (m.role === 'note') {
    el.textContent = m.content;
  } else {
    const body = document.createElement('div');
    body.className = 'md';
    body.innerHTML = renderMarkdown(m.content);
    el.append(body);
    const row = decorate(body);
    if (row) el.append(row);
    el.append(tools(() => m.content));
  }
  return el;
}

// ---------- jump links ----------

const pageCount = () => (doc?.paged ? doc.pages || docIndex.length : 0);

/** Resolve every quote in a rendered answer; returns a row of quick links (or null). */
function decorate(body) {
  const jumps = [];
  const seen = new Set();
  for (const a of body.querySelectorAll('a.quoteref')) {
    const block = a.closest('li, p, td, th, blockquote, h2, h3, h4, h5') || body;
    const refs = [...block.querySelectorAll('a.pageref')];
    const near = refs.find((r) => a.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING) || refs[refs.length - 1];
    const hint = Number(near?.dataset.page) || null;
    const loc = locate(a.dataset.q, docIndex, hint);
    if (loc) {
      a.dataset.needle = loc.needle;
      if (loc.page) a.dataset.page = loc.page;
      a.title = loc.page ? L('jump.sourcePage', { p: loc.page }) : L('jump.source');
      if (!seen.has(loc.needle)) {
        seen.add(loc.needle);
        jumps.push({ page: loc.page, needle: loc.needle, label: cleanQuote(a.dataset.q) });
      }
    } else {
      a.classList.add('miss');
      if (hint) a.dataset.page = hint;
      a.title = L('jump.miss') + (hint ? L('jump.missPage', { p: hint }) : '');
    }
  }
  const quoted = new Set(jumps.map((j) => j.page));
  const max = pageCount();
  for (const r of body.querySelectorAll('a.pageref')) {
    const n = Number(r.dataset.page);
    if (!max || n < 1 || n > max) { r.classList.add('miss'); r.removeAttribute('data-page'); r.title = L('jump.outOfRange'); continue; }
    if (!quoted.has(n) && !jumps.some((j) => !j.needle && j.page === n)) jumps.push({ page: n });
  }
  if (!jumps.length) return null;
  jumps.sort((a, b) => (a.page || 0) - (b.page || 0));
  const row = document.createElement('div');
  row.className = 'jumps';
  const lead = document.createElement('span');
  lead.textContent = L('jump.lead');
  row.append(lead);
  for (const j of jumps.slice(0, 12)) {
    const b = document.createElement('button');
    if (j.page) { const p = document.createElement('b'); p.textContent = 'p.' + j.page; b.append(p); }
    if (j.label) b.append(j.label.length > 26 ? j.label.slice(0, 26) + '…' : j.label);
    else if (!j.page) continue;
    if (j.needle) b.dataset.needle = j.needle;
    if (j.page) b.dataset.page = j.page;
    b.title = j.label || L('jump.page', { p: j.page });
    row.append(b);
  }
  return row;
}

async function jump(el) {
  let page = Number(el.dataset.page) || null;
  let needle = el.dataset.needle;
  if (!needle && el.dataset.q && !el.classList.contains('miss')) {
    // Answer still streaming: resolve on demand.
    const loc = locate(el.dataset.q, docIndex, page);
    if (loc) { needle = loc.needle; page = loc.page || page; }
  }
  if (needle) {
    const r = await toPage({ type: 'noto-jump', needle, page });
    if (r?.ok) return;
    page = r?.page || page;
  }
  if (page) toPage({ type: 'noto-gotoPage', page });
}

function tools(getText) {
  const t = document.createElement('div');
  t.className = 'tools';
  const c = document.createElement('button');
  c.className = 'btn ghost sm';
  c.textContent = L('common.copy');
  c.onclick = async () => { await navigator.clipboard.writeText(getText()).catch(() => {}); c.textContent = L('common.copied'); setTimeout(() => (c.textContent = L('common.copy')), 1200); };
  t.append(c);
  return t;
}

function renderThread() {
  thread.textContent = '';
  if (!history.length) {
    const e = document.createElement('div');
    e.className = 'empty';
    e.textContent = doc?.text ? L('chat.empty') : '';
    thread.append(e);
    return;
  }
  for (const m of history) thread.append(bubble(m));
  scrollEnd(true);
}
const main = $('chatView');
function scrollEnd(force) {
  if (force || main.scrollHeight - main.scrollTop - main.clientHeight < 60) main.scrollTop = main.scrollHeight;
}

function setBusy(on) {
  $('send').hidden = on;
  $('stop').hidden = !on;
  document.querySelectorAll('#quick button:not(#trToggle)').forEach((b) => (b.disabled = on));
}

function showError(message, actions = []) {
  const err = document.createElement('div');
  err.className = 'msg err';
  const t = document.createElement('div');
  t.textContent = message;
  err.append(t);
  if (actions.length) {
    const row = document.createElement('div');
    row.className = 'errActions';
    for (const [label, fn] of actions) {
      const b = document.createElement('button');
      b.className = 'btn sm';
      b.textContent = label;
      b.onclick = () => { err.remove(); fn(); };
      row.append(b);
    }
    err.append(row);
  }
  thread.append(err);
  scrollEnd(true);
  return err;
}

async function updateActiveProvider(patch) {
  const providers = settings.providers.map((p) => (p.id === settings.activeProviderId ? { ...p, ...patch } : p));
  settings = await saveSettings({ providers });
}

function requireDoc() {
  if (doc?.text) return true;
  showError(doc?.error || L('doc.nothing'));
  return false;
}

function ask(content, extra = {}, opts = {}) {
  if (cancel || !requireDoc()) return;
  thread.querySelector('.empty')?.remove();
  if (!opts.retry) {
    const userMsg = { role: 'user', content, ...extra };
    history.push(userMsg);
    thread.append(bubble(userMsg));
  }

  const el = document.createElement('div');
  el.className = 'msg assistant';
  thread.append(el);
  scrollEnd(true);
  const view = answerView(el);
  setBusy(true);
  const ctrl = new AbortController();
  let stop = null;
  let ctxInfo = '';
  let done = false;

  const retry = () => ask(content, extra, { retry: true });
  const finish = (ok) => {
    if (done) return;
    done = true;
    cancel = null;
    setBusy(false);
    view.finish();
    if (view.text.trim()) {
      history.push({ role: 'assistant', content: view.text });
      if (ctxInfo) { const i = document.createElement('div'); i.className = 'ctxinfo'; i.textContent = ctxInfo; el.append(i); }
      const row = decorate(view.body);
      if (row) el.append(row);
      el.append(tools(() => view.text));
    } else {
      const thought = view.thought.length;
      if (!thought) el.remove();
      else { view.body.remove(); }
      if (ok) emptyAnswer(thought, retry);
    }
    persist();
  };

  cancel = () => { ctrl.abort(); stop?.(); finish(false); };

  (async () => {
    let plan;
    try {
      plan = await planContext({
        settings, doc, query: extra.text || content, wantDigest: !!extra.action, signal: ctrl.signal,
        onStatus: (label, frac) => { view.setStatus(label, frac); scrollEnd(false); }
      });
    } catch (e) {
      if (e.name === 'AbortError' || done) return;
      finish(false);
      showError(e.message, [[L('common.retry'), retry]]);
      return;
    }
    if (done) return;
    ctxInfo = plan.info;
    view.resetWait();
    if (plan.mode !== 'full') renderDocMeta();
    const messages = history.filter((m) => m.role === 'user' || m.role === 'assistant').slice(-8).map((m) => ({ role: m.role, content: m.content }));
    stop = streamLLM({ system: paperSystem(settings, doc, plan), messages }, {
      onThink(t) { view.onThink(t); },
      onDelta(t) { view.onDelta(t); scrollEnd(false); },
      onLimit() { view.onLimit(); },
      onDone() { finish(true); },
      onError(e) { finish(false); showError(e.message, [[L('common.retry'), retry], [L('common.openSettings'), () => chrome.runtime.openOptionsPage()]]); }
    });
  })();
}

function emptyAnswer(thought, retry) {
  const p = resolveProvider(settings);
  if (thought) {
    showError(L('err.thinkOnly', { n: thought.toLocaleString() }), [
      [L('err.thinkOff'), async () => { await updateActiveProvider({ think: 'off' }); retry(); }],
      [L('err.doubleTokens'), async () => { settings = await saveSettings({ maxTokens: Math.min(64000, (settings.maxTokens || 4096) * 2) }); retry(); }],
      [L('common.retry'), retry]
    ]);
  } else {
    const hint = p.type === 'ollama' ? L('err.ollamaHint', { ctx: p.numCtx || L('common.default') }) : '';
    showError(L('err.empty') + hint, [[L('common.retry'), retry], [L('common.openSettings'), () => chrome.runtime.openOptionsPage()]]);
  }
}

async function buildNotesNow() {
  if (cancel || !requireDoc()) return;
  thread.querySelector('.empty')?.remove();
  const el = document.createElement('div');
  el.className = 'msg assistant';
  thread.append(el);
  const view = answerView(el);
  setBusy(true);
  const ctrl = new AbortController();
  const end = (msg) => { cancel = null; setBusy(false); view.finish(); view.body.remove(); if (msg) { const n = document.createElement('div'); n.className = 'muted'; n.textContent = msg; el.append(n); } };
  cancel = () => { ctrl.abort(); end(L('notes.paused')); };
  try {
    await planContext({ settings, doc, wantDigest: true, signal: ctrl.signal, onStatus: (l, f) => view.setStatus(l, f) });
    end(L('notes.built'));
    renderDocMeta();
  } catch (e) {
    if (e.name === 'AbortError') return;
    end('');
    el.remove();
    showError(e.message, [[L('common.retry'), buildNotesNow]]);
  }
}

function sendInput() {
  const text = $('input').value.trim();
  if (!text || cancel) return;
  const content = quote ? `關於文中這段文字：\n> ${quote.replace(/\n+/g, ' ')}\n\n${text}` : text;
  const extra = quote ? { quote, text } : {};
  if (!requireDoc()) return;
  $('input').value = '';
  autosize();
  setQuote('');
  ask(content, extra);
}

function setQuote(q) {
  quote = (q || '').trim();
  $('quoteChip').hidden = !quote;
  $('quoteText').textContent = quote;
}

function autosize() {
  const i = $('input');
  i.style.height = 'auto';
  i.style.height = Math.min(i.scrollHeight + 2, 160) + 'px';
}

// ---------- auto highlight ----------

function parseQuotes(text) {
  const clean = text.replace(/<think>[\s\S]*?<\/think>/g, '');
  const a = clean.indexOf('[');
  const b = clean.lastIndexOf(']');
  if (a < 0 || b <= a) return [];
  try {
    const arr = JSON.parse(clean.slice(a, b + 1));
    return Array.isArray(arr) ? arr.filter((x) => x && typeof x.quote === 'string') : [];
  } catch {
    return [];
  }
}

function autoHighlight() {
  if (cancel || !requireDoc()) return;
  thread.querySelector('.empty')?.remove();
  const note = bubble({ role: 'note', content: L('hl.picking') });
  thread.append(note);
  scrollEnd(true);
  setBusy(true);
  const ctrl = new AbortController();
  let applied = 0, total = 0;
  const done = () => { cancel = null; setBusy(false); };
  cancel = () => { ctrl.abort(); done(); note.textContent = applied ? L('hl.stopped', { n: applied }) : L('hl.cancelled'); };
  const legend = L('hl.legend');

  (async () => {
    const provider = resolveProvider(settings);
    const budget = docBudget(settings, provider);
    const st = docStats(settings, doc);
    const parts = st.fits
      ? [{ text: doc.text }]
      : sections(doc, Math.max(1200, Math.min(Math.floor(budget * 0.85), 9000)));
    for (let i = 0; i < parts.length; i++) {
      if (ctrl.signal.aborted) return;
      if (parts.length > 1) note.textContent = L('hl.progress', { i: i + 1, n: parts.length, a: applied });
      const sub = { ...doc, text: parts[i].text };
      let out;
      try {
        ({ text: out } = await completeLLM({
          system: paperSystem(settings, sub, { mode: 'full', text: sub.text }),
          messages: [{ role: 'user', content: autoHighlightPrompt(parts.length > 1 ? '2–4' : '8–14') }],
          temperature: 0
        }, { signal: ctrl.signal }));
      } catch (e) {
        if (e.name === 'AbortError') return;
        done(); note.remove(); showError(e.message, [[L('common.retry'), autoHighlight]]);
        return;
      }
      const items = parseQuotes(out).map((q) => {
        const t = HL_TYPES[q.type] || HL_TYPES.contribution;
        return { quote: q.quote, type: HL_TYPES[q.type] ? q.type : 'contribution', color: t.color };
      });
      total += items.length;
      if (items.length) {
        const r = await toPage({ type: 'noto-applyHighlights', items });
        if (!r || r.error) { done(); note.textContent = L('hl.cantMark', { msg: r?.error || L('hl.noResponse') }); return; }
        applied += r.applied;
      }
    }
    done();
    if (!total) { note.textContent = L('hl.none'); return; }
    note.textContent = L('hl.done', { a: applied, t: total }) + legend + (applied < total ? L('hl.doneMissing') : '');
  })();
}

// ---------- notes (highlights) ----------

const typeLabel = (h) => (h.type ? L('hl.type.' + h.type) : h.typeLabel || '');

const hlKey = () => (doc?.key ? 'hl:' + doc.key : null);
async function getNotes() {
  const k = hlKey();
  return k ? (await chrome.storage.local.get(k))[k] || [] : [];
}

let notesToken = 0;
async function renderNotes() {
  const token = ++notesToken;
  const list = await getNotes();
  if (token !== notesToken) return;
  $('noteCount').textContent = list.length ? `(${list.length})` : '';
  const box = $('notes');
  box.textContent = '';
  if (!list.length) {
    const e = document.createElement('div');
    e.className = 'empty';
    e.textContent = L('notes.empty');
    box.append(e);
    return;
  }
  const sorted = [...list].sort((a, b) => (a.page || 0) - (b.page || 0) || a.created - b.created);
  for (const h of sorted) {
    const row = document.createElement('div');
    row.className = 'note';
    row.tabIndex = 0;
    const sw = document.createElement('span');
    sw.className = 'sw';
    sw.style.background = SWATCH[h.color] || SWATCH.yellow;
    const body = document.createElement('div');
    body.className = 'body';
    const qt = document.createElement('div');
    qt.className = 'qt';
    qt.textContent = h.quote;
    const mt = document.createElement('div');
    mt.className = 'mt';
    mt.textContent = [h.page ? L('notes.page', { p: h.page }) : '', typeLabel(h), h.auto ? L('notes.ai') : ''].filter(Boolean).join(' · ');
    body.append(qt, mt);
    const del = document.createElement('button');
    del.textContent = '×';
    del.title = L('common.remove');
    del.onclick = async (e) => {
      e.stopPropagation();
      await chrome.storage.local.set({ [hlKey()]: (await getNotes()).filter((x) => x.id !== h.id) });
    };
    const go = () => toPage({ type: 'noto-scrollTo', id: h.id });
    row.onclick = go;
    row.onkeydown = (e) => { if (e.key === 'Enter') go(); };
    row.append(sw, body, del);
    box.append(row);
  }
}

async function exportNotes() {
  const list = (await getNotes()).sort((a, b) => (a.page || 0) - (b.page || 0) || a.created - b.created);
  if (!list.length) return;
  const md = [`# ${doc.title || L('notes.titleFallback')}`, '', doc.url || '', '', ...list.map((h) => `> ${h.quote.replace(/\s+/g, ' ')}\n>\n> — ${[h.page ? 'p.' + h.page : '', typeLabel(h)].filter(Boolean).join(' · ') || L('notes.hlFallback')}\n`)].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
  a.download = (doc.title || 'notes').replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 80) + '.md';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------- provider / model picker ----------

function renderProviders() {
  const sel = $('provider');
  sel.textContent = '';
  for (const p of settings.providers) sel.append(new Option(p.name, p.id, false, p.id === settings.activeProviderId));
  $('model').value = activeProvider(settings).model || '';
  $('models').textContent = '';
  modelsFor = null;
}
let modelsFor = null;
async function loadModels() {
  const p = activeProvider(settings);
  if (modelsFor === p.id) return;
  modelsFor = p.id;
  const r = await send({ type: 'listModels', provider: p });
  const dl = $('models');
  dl.textContent = '';
  if (r?.ok) for (const m of r.models) dl.append(new Option(m, m));
  else modelsFor = null;
}

// ---------- wiring ----------

function selectTab(notes) {
  $('tabChat').setAttribute('aria-selected', String(!notes));
  $('tabNotes').setAttribute('aria-selected', String(notes));
  $('chatView').hidden = notes;
  $('notesView').hidden = !notes;
  $('composer').hidden = notes;
}

function runCommand(run) {
  if (!run) return;
  selectTab(false);
  if (run === 'highlight') return autoHighlight();
  const a = QUICK_ACTIONS.find((x) => x.key === run);
  if (a) ask(a.prompt, { action: a.key });
}

async function takePending() {
  const { pendingAsk } = await chrome.storage.session.get('pendingAsk');
  if (!pendingAsk) return;
  await chrome.storage.session.remove('pendingAsk');
  if (Date.now() - pendingAsk.at > 30000) return;
  selectTab(false);
  setQuote(pendingAsk.quote);
  $('input').focus();
}

async function init() {
  await globalThis.NotoI18n.ready;
  globalThis.NotoI18n.apply();
  settings = await getSettings();
  renderProviders();

  const quick = $('quick');
  for (const a of QUICK_ACTIONS) {
    const b = document.createElement('button');
    b.textContent = L('qa.' + a.key);
    b.onclick = () => ask(a.prompt, { action: a.key });
    quick.append(b);
  }
  const hb = document.createElement('button');
  hb.textContent = L('qa.autoHl');
  hb.className = 'hl';
  hb.title = L('qa.autoHlTip');
  hb.onclick = autoHighlight;
  const tb = document.createElement('button');
  tb.id = 'trToggle';
  tb.className = 'hl';
  tb.textContent = L('qa.translateOn');
  tb.title = L('qa.translateTip');
  tb.onclick = async () => {
    const r = await toPage({ type: 'noto-translate' });
    if (!r?.ok) { showError(r?.error || L('qa.cantTranslate')); return; }
    tb.textContent = L(r.on ? 'qa.translateOff' : 'qa.translateOn');
  };
  quick.append(hb, tb);

  $('send').onclick = sendInput;
  $('stop').onclick = () => cancel?.();
  $('input').addEventListener('input', autosize);
  $('input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendInput(); } });
  $('quoteClear').onclick = () => setQuote('');
  $('reload').onclick = loadDoc;
  $('clearChat').onclick = () => { cancel?.(); history = []; persist(); renderThread(); };
  $('settings').onclick = () => chrome.runtime.openOptionsPage();
  $('tabChat').onclick = () => selectTab(false);
  $('tabNotes').onclick = () => { selectTab(true); renderNotes(); };
  $('exportNotes').onclick = exportNotes;
  $('clearNotes').onclick = async () => { if (hlKey() && confirm(L('notes.clearConfirm'))) await chrome.storage.local.set({ [hlKey()]: [] }); };

  $('provider').onchange = async (e) => { settings = await saveSettings({ activeProviderId: e.target.value }); renderProviders(); };
  $('model').addEventListener('focus', loadModels);
  $('model').addEventListener('change', async (e) => {
    const providers = settings.providers.map((p) => (p.id === settings.activeProviderId ? { ...p, model: e.target.value.trim() } : p));
    settings = await saveSettings({ providers });
  });

  thread.addEventListener('click', (e) => {
    const t = e.target.closest?.('a.quoteref, a.pageref, .jumps button');
    if (!t) return;
    e.preventDefault();
    jump(t);
  });

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area === 'local' && changes.settings) { settings = await getSettings(); renderProviders(); renderDocMeta(); }
    if (area === 'local' && hlKey() && changes[hlKey()]) renderNotes();
    if (area === 'session' && changes.pendingAsk?.newValue) takePending();
  });

  let timer = 0;
  const refresh = () => { clearTimeout(timer); timer = setTimeout(loadDoc, 250); };
  if (EMBED) {
    document.body.classList.add('embed');
    // Same-document navigations (single-page sites) keep this frame alive; re-read when the URL changes.
    chrome.tabs.onUpdated.addListener((id, change) => { if (id === tab?.id && change.url) refresh(); });
    chrome.runtime.onMessage.addListener((msg, sender) => {
      if (msg?.type === 'dockRun' && sender.tab?.id === tab?.id) {
        if (msg.quote) { selectTab(false); setQuote(msg.quote); $('input').focus(); }
        runCommand(msg.run);
      }
    });
  } else {
    // Follow the active tab of this window.
    const win = await chrome.windows.getCurrent();
    chrome.tabs.onActivated.addListener((info) => { if (info.windowId === win.id) refresh(); });
    chrome.tabs.onUpdated.addListener((id, change, t) => {
      if (t.windowId === win.id && t.active && (change.status === 'complete' || change.url)) refresh();
    });
  }
  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (msg?.type === 'viewerReady' && sender.tab?.id === tab?.id) refresh();
  });

  await loadDoc();
  if (EMBED) {
    if (params.get('quote')) { setQuote(params.get('quote')); $('input').focus(); }
    runCommand(params.get('run'));
  } else takePending();
}

init();
