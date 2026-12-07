import './lib/dockey.js';
import './lib/store.js';
import './lib/i18n.js';
import { getSettings, saveSettings, normalizeSettings, publicSettings, CONTENT_FILES } from './lib/storage.js';
import { streamChat, listModels, detectContext } from './lib/llm.js';
import { runRequest } from './lib/run.js';

const VIEWER = chrome.runtime.getURL('viewer/viewer.html');
const viewerUrl = (file) => `${VIEWER}?file=${encodeURIComponent(file)}`;
const isViewerTab = (tab) => !!tab?.url?.startsWith(VIEWER);

// ---------- setup ----------

// Content scripts share a process with untrusted web pages, so they get no direct access to storage.local
// (it holds API keys). They use the 'noto-store' messages below, which only expose an allow-list of keys.
const lockStorage = () => { try { chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {}); } catch { /* old Chrome */ } };
lockStorage();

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
  lockStorage();
  await migrateDocKeys();
  await setupMenus();
  await syncOriginRules();
  if (details.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('welcome/welcome.html') });
});
chrome.runtime.onStartup.addListener(() => { lockStorage(); syncOriginRules(); setupMenus(); });
// The toolbar icon opens the popup menu; the side panel is one of its entries.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});

chrome.commands.onCommand.addListener(async (command, tab) => {
  tab ||= (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (command === 'toggle-dock') sendToTab(tab, { type: 'noto-dock', toggle: true });
  else if (command === 'toggle-translate') sendToTab(tab, { type: 'noto-translate' });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  broadcastToTabs(changes);
  if (!changes.settings) return;
  syncOriginRules();
  if (changes.settings.oldValue?.uiLang !== changes.settings.newValue?.uiLang) setupMenus();
});

// ---------- storage bridge for content scripts ----------

const CONTENT_KEYS = /^(hl|trc|meta):/;

async function broadcastToTabs(changes) {
  const out = {};
  for (const [k, c] of Object.entries(changes)) {
    if (k.startsWith('hl:')) out[k] = { newValue: c.newValue };
    else if (k === 'settings') out[k] = { newValue: publicSettings(c.newValue) };
  }
  if (!Object.keys(out).length) return;
  for (const t of await chrome.tabs.query({})) {
    if (t.id != null) chrome.tabs.sendMessage(t.id, { type: 'noto-store-changed', changes: out }).catch(() => {});
  }
}

const hostOk = (h) => typeof h === 'string' && /^[a-z0-9.\-:\[\]]{1,253}$/i.test(h);

async function handleStore(msg) {
  switch (msg.op) {
    case 'get':
      if (!CONTENT_KEYS.test(msg.key || '')) return { error: 'key not allowed' };
      return { value: (await chrome.storage.local.get(msg.key))[msg.key] };
    case 'set':
      if (!CONTENT_KEYS.test(msg.key || '')) return { error: 'key not allowed' };
      await chrome.storage.local.set({ [msg.key]: msg.value });
      return { ok: true };
    case 'settings':
      return { settings: publicSettings((await chrome.storage.local.get('settings')).settings) };
    case 'consent': {
      const s = normalizeSettings((await chrome.storage.local.get('settings')).settings);
      if (msg.action === 'translate' && hostOk(msg.value)) await saveSettings({ translateConsent: { ...s.translateConsent, [msg.value]: true } });
      else if (msg.action === 'exclude' && hostOk(msg.value)) await saveSettings({ translateExcluded: [...new Set([...(s.translateExcluded || []), msg.value.toLowerCase()])] });
      else return { error: 'bad request' };
      return { ok: true };
    }
  }
  return { error: 'bad request' };
}

/** Highlights and chats were keyed by URLs that could carry tokens; re-key them with the sanitized URL. */
async function migrateDocKeys() {
  try {
    const all = await chrome.storage.local.get(null);
    const move = {};
    const drop = [];
    for (const k of Object.keys(all)) {
      const m = /^(hl|chat):(https?:|file:)(.*)$/s.exec(k);
      if (!m) continue;
      const nk = m[1] + ':' + globalThis.NotoDocKey.keyFromUrl(m[2] + m[3]);
      if (nk === k) continue;
      move[nk] = all[nk] && Array.isArray(all[nk]) && Array.isArray(all[k]) ? [...all[nk], ...all[k]] : (all[nk] ?? all[k]);
      drop.push(k);
    }
    if (drop.length) { await chrome.storage.local.set(move); await chrome.storage.local.remove(drop); }
  } catch (e) { console.warn('[Noto] key migration', e); }
}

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
        // usage events are recorded by runRequest itself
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
    case 'noto-store':
      handleStore(msg).then(sendResponse, (e) => sendResponse({ error: e.message }));
      return true;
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

// The webRequest events only cover sites the user has granted. Automatic opening on arbitrary sites needs
// the optional all-sites access, which is requested when the user picks "open PDFs automatically" in the
// settings (see lib/perms.js); the listener is registered again when access is granted.
function onPdfHeaders(d) {
  if (d.tabId < 0 || d.method !== 'GET' || d.statusCode !== 200) return;
  const h = Object.fromEntries((d.responseHeaders || []).map((x) => [x.name.toLowerCase(), x.value || '']));
  const type = (h['content-type'] || '').toLowerCase();
  const isPdf = type.startsWith('application/pdf') || (type.startsWith('application/octet-stream') && /\.pdf($|\?)/i.test(d.url));
  if (!isPdf || /attachment/i.test(h['content-disposition'] || '')) return;
  shouldRedirect(d.tabId).then((yes) => { if (yes) chrome.tabs.update(d.tabId, { url: viewerUrl(d.url) }); });
}

function registerPdfRedirect() {
  if (!chrome.webRequest?.onHeadersReceived) return;
  chrome.webRequest.onHeadersReceived.removeListener(onPdfHeaders);
  chrome.webRequest.onHeadersReceived.addListener(onPdfHeaders, { urls: ['http://*/*', 'https://*/*'], types: ['main_frame'] }, ['responseHeaders']);
}
registerPdfRedirect();
chrome.permissions.onAdded.addListener(registerPdfRedirect);

// file:// PDFs never reach webRequest with headers, so match them by URL.
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.url && /^file:\/\/.*\.pdf$/i.test(change.url)) {
    shouldRedirect(tabId).then((yes) => { if (yes) chrome.tabs.update(tabId, { url: viewerUrl(change.url) }); });
  }
});
chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove('bypass:' + tabId));
