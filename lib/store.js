// Storage access that works from every context.
//   Extension pages and the service worker talk to chrome.storage.local directly.
//   Content scripts (which run next to untrusted web pages) are denied storage.local (see background.js,
//   setAccessLevel) and go through the service worker, which only answers for a short allow-list of keys
//   and never returns API keys or custom headers.
// Classic script: exposes globalThis.NotoStore.
(() => {
  const trusted = location.protocol === 'chrome-extension:';
  const rpc = (msg) => chrome.runtime.sendMessage({ type: 'noto-store', ...msg });

  const NotoStore = {
    trusted,
    /** → value or undefined */
    async get(key) {
      if (trusted) return (await chrome.storage.local.get(key))[key];
      return (await rpc({ op: 'get', key }))?.value;
    },
    async set(key, value) {
      if (trusted) return chrome.storage.local.set({ [key]: value });
      const r = await rpc({ op: 'set', key, value });
      if (r?.error) throw new Error(r.error);
    },
    /** Settings without secrets (API keys, headers) and with a `cloud` flag per provider. */
    async settings() {
      const r = await rpc({ op: 'settings' });
      return r?.settings || {};
    },
    /** Ask the service worker to record a user decision (translation consent, excluded site). */
    consent(action, value) {
      return rpc({ op: 'consent', action, value });
    },
    /** cb(changes) with changes = { key: { newValue } } for allow-listed keys and the public settings. */
    onChanged(cb) {
      if (trusted) {
        chrome.storage.onChanged.addListener(async (changes, area) => {
          if (area !== 'local') return;
          const out = {};
          for (const [k, c] of Object.entries(changes)) out[k] = { newValue: c.newValue, oldValue: c.oldValue };
          cb(out);
        });
      } else {
        chrome.runtime.onMessage.addListener((msg) => {
          if (msg?.type === 'noto-store-changed') cb(msg.changes || {});
        });
      }
    }
  };
  globalThis.NotoStore = NotoStore;
})();
