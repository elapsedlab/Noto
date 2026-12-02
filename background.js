import './lib/i18n.js';
import { getSettings, CONTENT_FILES } from './lib/storage.js';
import { streamChat, listModels, detectContext } from './lib/llm.js';
import { runRequest } from './lib/run.js';

const VIEWER = chrome.runtime.getURL('viewer/viewer.html');
const viewerUrl = (file) => `${VIEWER}?file=${encodeURIComponent(file)}`;
const isViewerTab = (tab) => !!tab?.url?.startsWith(VIEWER);

// ---------- setup ----------

const L = (k, v) => globalThis.NotoI18n.t(k, v);

async function setupMenus() {
  await globalThis.NotoI18n.ready;
  await chrome.contextMenus.removeAll();
  const add = (id, contexts) => chrome.contextMenus.create({ id, title: L('menu.' + id), contexts });
  add('explain', ['selection']);
  add('translate', ['selection']);
  add('ask', ['selection']);
  add('dock', ['page']);
  add('translatePage', ['page']);
  add('explainImage', ['image']);
  add('openPdfLink', ['link']);
  add('openPdfPage', ['page']);
}

chrome.runtime.onInstalled.addListener(async (details) => {
  await setupMenus();
  await syncOriginRules();
  if (details.reason === 'install') chrome.runtime.openOptionsPage();
});
chrome.runtime.onStartup.addListener(() => { syncOriginRules(); setupMenus(); });
// The toolbar icon opens the popup menu; the side panel is one of its entries.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});

chrome.commands.onCommand.addListener(async (command, tab) => {
  tab ||= (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (command === 'toggle-dock') sendToTab(tab, { type: 'noto-dock', toggle: true });
  else if (command === 'toggle-translate') sendToTab(tab, { type: 'noto-translate' });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.settings) return;
  syncOriginRules();
  if (changes.settings.oldValue?.uiLang !== changes.settings.newValue?.uiLang) setupMenus();
});

// Local servers such as Ollama answer 403 to requests whose Origin is chrome-extension://….
// For providers that opt in, rewrite Origin on *this extension's own* requests to the server's origin.
async function syncOriginRules() {
  try {
    const s = await getSettings();
    const origins = new Set();
    for (const p of s.providers) {
      if (!p.fixOrigin) continue;
      try { origins.add(new URL(p.baseUrl).origin); } catch { /* ignore bad URL */ }
    }
    const old = await chrome.declarativeNetRequest.getDynamicRules();
    let id = 1;
    const addRules = [...origins].map((origin) => ({
      id: id++,
      priority: 1,
      action: { type: 'modifyHeaders', requestHeaders: [{ header: 'origin', operation: 'set', value: origin }] },
      condition: { urlFilter: `|${origin}/`, initiatorDomains: [chrome.runtime.id], resourceTypes: ['xmlhttprequest'] }
    }));
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: old.map((r) => r.id), addRules });
  } catch (e) {
    console.warn('[Noto] origin rules', e);
  }
}

// ---------- model streaming ----------

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'llm') return;
  const ctrl = new AbortController();
  let open = true;
  port.onDisconnect.addListener(() => { open = false; ctrl.abort(); });
  const post = (m) => { if (open) { try { port.postMessage(m); } catch { open = false; } } };
  port.onMessage.addListener(async (msg) => {
    if (msg.type !== 'start') return;
    // Keep the worker alive while a content-script request (page translation) is streaming.
    const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(() => {}), 20000);
    try {
      for await (const ev of runRequest(msg.req, ctrl.signal)) {
        if (ev.type === 'text') post({ type: 'delta', text: ev.text });
        else if (ev.type === 'think') post({ type: 'think', text: ev.text });
      }
      post({ type: 'done' });
    } catch (e) {
      if (e.name !== 'AbortError') post({ type: 'error', message: e.message || String(e) });
    } finally {
      clearInterval(keepAlive);
    }
  });
});

// ---------- messages ----------

async function sendToTab(tab, msg) {
  if (!tab?.id) return;
  try {
    if (isViewerTab(tab)) return await chrome.runtime.sendMessage({ ...msg, tabId: tab.id });
    return await chrome.tabs.sendMessage(tab.id, msg);
  } catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: CONTENT_FILES });
      return await chrome.tabs.sendMessage(tab.id, msg);
    } catch (e) {
      console.warn('[Noto] cannot reach tab', e);
    }
  }
}

function openPanel(tab, pending) {
  // sidePanel.open() must run inside the user gesture, so call it before any await.
  const p = tab?.id ? chrome.sidePanel.open({ tabId: tab.id }) : Promise.resolve();
  p.catch((e) => console.warn('[Noto] sidePanel.open', e));
  if (pending) chrome.storage.session.set({ pendingAsk: { ...pending, at: Date.now() } });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg?.type) {
    case 'listModels':
      listModels(msg.provider).then((models) => sendResponse({ ok: true, models }), (e) => sendResponse({ ok: false, error: e.message }));
      return true;
    case 'relayToTab':
      sendToTab(sender.tab, msg.msg).then(sendResponse, () => sendResponse(undefined));
      return true;
    case 'detectContext':
      detectContext(msg.provider).then((n) => sendResponse({ ok: true, tokens: n }), (e) => sendResponse({ ok: false, error: e.message }));
      return true;
    case 'testProvider':
      (async () => {
        try {
          let out = '';
          let thought = 0;
          const t0 = Date.now();
          for await (const ev of streamChat(msg.provider, { messages: [{ role: 'user', content: 'Reply with the single word: OK' }], maxTokens: 256, temperature: 0 })) {
            if (ev.type === 'text') out += ev.text;
            else if (ev.type === 'think') thought += ev.text.length;
          }
          sendResponse({ ok: true, text: out.trim().slice(0, 200), thought, ms: Date.now() - t0 });
        } catch (e) { sendResponse({ ok: false, error: e.message }); }
      })();
      return true;
    case 'stashJob': {
      const id = 'job:' + Math.random().toString(36).slice(2);
      chrome.storage.session.set({ [id]: msg.job }).then(() => sendResponse({ id }));
      return true;
    }
    case 'takeJob':
      chrome.storage.session.get(msg.id).then((r) => { chrome.storage.session.remove(msg.id); sendResponse({ job: r[msg.id] || null }); });
      return true;
    case 'openSidePanel':
      openPanel(sender.tab, msg.pending);
      sendResponse({ ok: true });
      return false;
    case 'openHereInViewer':
      if (sender.tab?.id) chrome.tabs.update(sender.tab.id, { url: viewerUrl(msg.url || sender.tab.url) });
      sendResponse({ ok: true });
      return false;
    case 'openViewer':
      chrome.tabs.create({ url: viewerUrl(msg.url) });
      return false;
    case 'openNative':
      // Let this tab show the original PDF once without being redirected back to the reader.
      if (sender.tab?.id) chrome.storage.session.set({ ['bypass:' + sender.tab.id]: Date.now() }).then(() => chrome.tabs.update(sender.tab.id, { url: msg.url }));
      return false;
    case 'openOptions':
      chrome.runtime.openOptionsPage();
      return false;
  }
});

// ---------- context menus ----------

chrome.contextMenus.onClicked.addListener((info, tab) => {
  switch (info.menuItemId) {
    case 'explain':
    case 'translate':
      sendToTab(tab, { type: 'noto-run', action: info.menuItemId, text: info.selectionText });
      break;
    case 'ask':
      sendToTab(tab, { type: 'noto-run', action: 'ask', text: info.selectionText });
      break;
    case 'dock':
      sendToTab(tab, { type: 'noto-dock' });
      break;
    case 'translatePage':
      sendToTab(tab, { type: 'noto-translate' });
      break;
    case 'explainImage':
      sendToTab(tab, { type: 'noto-run', action: 'explainImage', imageUrl: info.srcUrl });
      break;
    case 'openPdfLink':
      chrome.tabs.create({ url: viewerUrl(info.linkUrl) });
      break;
    case 'openPdfPage':
      if (tab?.url && !isViewerTab(tab)) chrome.tabs.update(tab.id, { url: viewerUrl(tab.url) });
      break;
  }
});

// ---------- open PDFs in the reader ----------

async function shouldRedirect(tabId) {
  const key = 'bypass:' + tabId;
  const [s, b] = await Promise.all([getSettings(), chrome.storage.session.get(key)]);
  if (b[key] && Date.now() - b[key] < 15000) return false;
  return s.pdfOpenMode === 'auto';
}

chrome.webRequest.onHeadersReceived.addListener(
  (d) => {
    if (d.tabId < 0 || d.method !== 'GET' || d.statusCode !== 200) return;
    const h = Object.fromEntries((d.responseHeaders || []).map((x) => [x.name.toLowerCase(), x.value || '']));
    const type = (h['content-type'] || '').toLowerCase();
    const isPdf = type.startsWith('application/pdf') || (type.startsWith('application/octet-stream') && /\.pdf($|\?)/i.test(d.url));
    if (!isPdf || /attachment/i.test(h['content-disposition'] || '')) return;
    shouldRedirect(d.tabId).then((yes) => { if (yes) chrome.tabs.update(d.tabId, { url: viewerUrl(d.url) }); });
  },
  { urls: ['http://*/*', 'https://*/*'], types: ['main_frame'] },
  ['responseHeaders']
);

// file:// PDFs never reach webRequest with headers, so match them by URL.
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.url && /^file:\/\/.*\.pdf$/i.test(change.url)) {
    shouldRedirect(tabId).then((yes) => { if (yes) chrome.tabs.update(tabId, { url: viewerUrl(change.url) }); });
  }
});
chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove('bypass:' + tabId));
