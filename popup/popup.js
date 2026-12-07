import { getSettings, saveSettings, activeProvider, CONTENT_FILES } from '../lib/storage.js';

const L = (k, v) => globalThis.NotoI18n.t(k, v);
const $ = (id) => document.getElementById(id);
const VIEWER = chrome.runtime.getURL('viewer/viewer.html');
const params = new URLSearchParams(location.search);
let tab = null;

const isViewer = (t) => !!t?.url?.startsWith(VIEWER);
const restricted = (url) =>
  !url || /^(chrome|edge|about|devtools|chrome-search|view-source):/.test(url) ||
  /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/.test(url) ||
  (url.startsWith('chrome-extension:') && !url.startsWith(VIEWER));

async function toPage(msg, inject = true) {
  if (isViewer(tab)) return chrome.runtime.sendMessage({ ...msg, tabId: tab.id }).catch(() => undefined);
  try {
    return await chrome.tabs.sendMessage(tab.id, msg);
  } catch {
    if (!inject) return undefined;
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: CONTENT_FILES });
      return await chrome.tabs.sendMessage(tab.id, msg);
    } catch {
      return undefined;
    }
  }
}

async function dock(run) {
  const r = await toPage({ type: 'noto-dock', run });
  if (r?.ok) window.close();
  else $('note').textContent = L('popup.noDock');
}

async function init() {
  await globalThis.NotoI18n.ready;
  globalThis.NotoI18n.apply();
  // Tests can pass ?tab=<id>; normally it is the active tab.
  tab = params.get('tab') ? await chrome.tabs.get(Number(params.get('tab'))) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];

  const s = await getSettings();
  for (const p of s.providers) $('provider').append(new Option(p.name, p.id, false, p.id === s.activeProviderId));
  const showModel = (st) => { $('model').textContent = activeProvider(st).model || L('common.noModel'); $('model').title = $('model').textContent; };
  showModel(s);
  $('provider').onchange = async (e) => showModel(await saveSettings({ activeProviderId: e.target.value }));

  try {
    const cmds = await chrome.commands.getAll();
    $('kDock').textContent = cmds.find((c) => c.name === 'toggle-dock')?.shortcut || '';
    $('kTr').textContent = cmds.find((c) => c.name === 'toggle-translate')?.shortcut || '';
  } catch { /* optional */ }

  $('panel').onclick = () => {
    // Must stay synchronous: sidePanel.open needs the click's user gesture.
    chrome.sidePanel.open({ tabId: tab.id }).then(() => window.close(), () => window.close());
  };
  $('library').onclick = () => { chrome.tabs.create({ url: chrome.runtime.getURL('library/library.html') }); window.close(); };
  $('settings').onclick = () => { chrome.runtime.openOptionsPage(); window.close(); };
  $('local').onclick = () => { chrome.tabs.create({ url: VIEWER }); window.close(); };
  $('dock').onclick = () => dock();
  $('summary').onclick = () => dock('summary');
  $('highlight').onclick = () => dock('highlight');
  $('translate').onclick = async () => {
    const r = await toPage({ type: 'noto-translate' });
    if (r?.ok) window.close();
    else $('note').textContent = L('popup.noTranslate');
  };

  const inPage = ['dock', 'summary', 'highlight', 'translate'];
  if (restricted(tab?.url)) {
    $('doc').textContent = tab?.title || '';
    $('note').textContent = L('doc.restricted');
    for (const id of inPage) $(id).disabled = true;
    return;
  }
  $('doc').textContent = tab.title || tab.url;

  const ping = await toPage({ type: 'noto-ping' }, false);
  if (ping?.translating) $('trLabel').textContent = L('popup.translateOff');
  const pdfUrl = ping?.isPdf || (!ping && /\.pdf($|[?#])/i.test(tab.url));
  if (pdfUrl) {
    // Chrome's own PDF viewer: nothing to read until it's opened in the reader.
    $('openReader').hidden = false;
    $('openReader').onclick = () => { chrome.tabs.update(tab.id, { url: `${VIEWER}?file=${encodeURIComponent(tab.url)}` }); window.close(); };
    for (const id of inPage) $(id).disabled = true;
    $('note').textContent = L('popup.nativePdf');
    $('openReader').focus();
  } else {
    $('dock').focus();
  }
}

init();
