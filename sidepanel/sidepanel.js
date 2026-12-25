import { getSettings, saveSettings, activeProvider } from '../lib/storage.js';
import { QUICK_ACTIONS } from '../lib/prompts.js';
import { send } from '../lib/client.js';
import { pageIndex } from '../lib/anchor.js';
import { S, L, $, VIEWER, params, EMBED, thread } from './state.js';
import { toPage, fetchDoc } from './page.js';
import { renderDocMeta } from './docmeta.js';
import { loadHistory, persist, renderThread, showError, ask, sendInput, setQuote, autosize } from './chat.js';
import { jump } from './jumps.js';
import { autoHighlight } from './highlight.js';
import { hlKey, renderNotes, exportNotes } from './notes.js';
import { renderRefs } from './refs.js';

async function loadDoc() {
  const token = ++S.loadToken;
  S.cancel?.();
  if (EMBED) S.tab = (await chrome.tabs.getCurrent()) || S.tab;
  else [S.tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  $('docTitle').textContent = L('sp.loading');
  $('docMeta').textContent = '';
  const d = await fetchDoc();
  if (token !== S.loadToken) return;
  S.doc = d;
  S.docIndex = pageIndex(d);
  const meta = $('docMeta');
  meta.textContent = '';
  if (d.isPdf) {
    $('docTitle').textContent = d.title || 'PDF';
    meta.append(L('doc.nativePdf'));
    const b = document.createElement('button');
    b.className = 'btn primary sm';
    b.textContent = L('popup.openReader');
    b.onclick = () => chrome.tabs.update(S.tab.id, { url: `${VIEWER}?file=${encodeURIComponent(d.url)}` });
    meta.append(document.createElement('br'), b);
  } else if (d.error) {
    $('docTitle').textContent = S.tab?.title || L('doc.cantRead');
    meta.textContent = d.error;
  } else {
    $('docTitle').textContent = d.title || S.tab.title || L('doc.untitled');
    await renderDocMeta();
  }
  await loadHistory();
  renderNotes();
  const ping = d.text ? await toPage({ type: 'noto-ping' }) : null;
  const tb = $('trToggle');
  if (tb) tb.textContent = L(ping?.translating ? 'qa.translateOff' : 'qa.translateOn');
}

// ---------- provider / model picker ----------

function renderProviders() {
  $('setup').hidden = !!activeProvider(S.settings).model;
  const sel = $('provider');
  sel.textContent = '';
  for (const p of S.settings.providers) sel.append(new Option(p.name, p.id, false, p.id === S.settings.activeProviderId));
  $('model').value = activeProvider(S.settings).model || '';
  $('models').textContent = '';
  modelsFor = null;
}
let modelsFor = null;
async function loadModels() {
  const p = activeProvider(S.settings);
  if (modelsFor === p.id) return;
  modelsFor = p.id;
  const r = await send({ type: 'listModels', provider: p });
  const dl = $('models');
  dl.textContent = '';
  if (r?.ok) for (const m of r.models) dl.append(new Option(m, m));
  else modelsFor = null;
}

// ---------- wiring ----------

/** which: 'chat' | 'notes' | 'refs' (true / false from older callers mean notes / chat). */
function selectTab(which) {
  if (which === true) which = 'notes';
  else if (!which) which = 'chat';
  for (const [name, id] of [['chat', 'Chat'], ['notes', 'Notes'], ['refs', 'Refs']]) {
    $('tab' + id).setAttribute('aria-selected', String(which === name));
    $(name + 'View').hidden = which !== name;
  }
  $('composer').hidden = which !== 'chat';
}

/** run: a quick action key, 'highlight', or 'refs' (with `text` = a citation selected in the page). */
function runCommand(run, text) {
  if (!run) return;
  if (run === 'refs') { selectTab('refs'); renderRefs(text); return; }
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
  if (pendingAsk.run === 'refs') { runCommand('refs', pendingAsk.quote); return; }
  selectTab(false);
  setQuote(pendingAsk.quote);
  $('input').focus();
}

async function init() {
  await globalThis.NotoI18n.ready;
  globalThis.NotoI18n.apply();
  S.settings = await getSettings();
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
  $('stop').onclick = () => S.cancel?.();
  $('input').addEventListener('input', autosize);
  $('input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendInput(); } });
  $('quoteClear').onclick = () => setQuote('');
  $('reload').onclick = loadDoc;
  $('clearChat').onclick = () => { S.cancel?.(); S.history = []; persist(); renderThread(); };
  $('settings').onclick = () => chrome.runtime.openOptionsPage();
  $('setupBtn').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('welcome/welcome.html') });
  $('tabChat').onclick = () => selectTab(false);
  $('tabNotes').onclick = () => { selectTab('notes'); renderNotes(); };
  $('tabRefs').onclick = () => { selectTab('refs'); renderRefs(); };
  $('refFilter').oninput = () => renderRefs();
  $('noteFilter').oninput = () => renderNotes();
  $('noteColor').onchange = () => renderNotes();
  // hooks for modules that act on the chat
  Object.assign(S, { ask, selectTab, setQuote });
  $('exportNotes').onclick = exportNotes;
  $('openLibrary').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('library/library.html') });
  $('clearNotes').onclick = async () => { if (hlKey() && confirm(L('notes.clearConfirm'))) await chrome.storage.local.set({ [hlKey()]: [] }); };

  $('provider').onchange = async (e) => { S.settings = await saveSettings({ activeProviderId: e.target.value }); renderProviders(); };
  $('model').addEventListener('focus', loadModels);
  $('model').addEventListener('change', async (e) => {
    const providers = S.settings.providers.map((p) => (p.id === S.settings.activeProviderId ? { ...p, model: e.target.value.trim() } : p));
    S.settings = await saveSettings({ providers });
  });

  thread.addEventListener('click', (e) => {
    const t = e.target.closest?.('a.quoteref, a.pageref, .jumps button');
    if (!t) return;
    e.preventDefault();
    jump(t);
  });

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area === 'local' && changes.settings) { S.settings = await getSettings(); renderProviders(); renderDocMeta(); }
    if (area === 'local' && hlKey() && changes[hlKey()]) renderNotes();
    if (area === 'session' && changes.pendingAsk?.newValue) takePending();
  });

  let timer = 0;
  const refresh = () => { clearTimeout(timer); timer = setTimeout(loadDoc, 250); };
  if (EMBED) {
    document.body.classList.add('embed');
    // Same-document navigations (single-page sites) keep this frame alive; re-read when the URL changes.
    chrome.tabs.onUpdated.addListener((id, change) => { if (id === S.tab?.id && change.url) refresh(); });
    chrome.runtime.onMessage.addListener((msg, sender) => {
      if (msg?.type === 'dockRun' && sender.tab?.id === S.tab?.id) {
        if (msg.run === 'refs') { runCommand('refs', msg.quote); return; }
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
    if (msg?.type === 'viewerReady' && sender.tab?.id === S.tab?.id) refresh();
  });

  await loadDoc();
  if (EMBED) {
    if (params.get('run') === 'refs') runCommand('refs', params.get('quote'));
    else {
      if (params.get('quote')) { setQuote(params.get('quote')); $('input').focus(); }
      runCommand(params.get('run'));
    }
  } else takePending();
}

init();
