// One-off data migrations, run when the extension is installed or updated.
import './dockey.js';

/** Highlights and chats were keyed by URLs that could carry tokens; re-key them with the sanitized URL. */
export async function migrateDocKeys() {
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
