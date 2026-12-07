import { CONTENT_FILES } from '../lib/storage.js';
import { S, L, isViewer } from './state.js';

export async function toPage(msg) {
  if (!S.tab?.id) return undefined;
  if (isViewer(S.tab)) return chrome.runtime.sendMessage({ ...msg, tabId: S.tab.id }).catch(() => undefined);
  try {
    return await chrome.tabs.sendMessage(S.tab.id, msg);
  } catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId: S.tab.id }, files: CONTENT_FILES });
      return await chrome.tabs.sendMessage(S.tab.id, msg);
    } catch {
      return undefined;
    }
  }
}

export async function fetchDoc() {
  if (!S.tab?.url) return { error: L('doc.noTab') };
  if (/^(chrome|edge|about|devtools|chrome-search|view-source):/.test(S.tab.url) || /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/.test(S.tab.url)) {
    return { error: L('doc.restricted') };
  }
  if (S.tab.url.startsWith('chrome-extension:') && !isViewer(S.tab)) return { error: L('doc.extPage') };
  for (let i = 0; i < 24; i++) {
    const r = await toPage({ type: 'noto-getText' });
    if (r && r.code !== 'notReady') return r;
    if (!isViewer(S.tab) && r === undefined) break;
    await new Promise((res) => setTimeout(res, 500));
  }
  return { error: isViewer(S.tab) ? L('doc.pdfNotReadyRetry') : L('doc.unreadable') };
}
