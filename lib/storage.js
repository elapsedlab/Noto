// Settings shared by every extension page and the service worker.
// API keys live in chrome.storage.local only (never synced).
import './dockey.js';

const CONTENT_MODULES = [
  'content/core.js', 'content/anchor.js', 'content/highlights.js', 'content/speak.js', 'content/toolbar.js', 'content/dock.js', 'content/translate.js', 'content/extract.js', 'content/main.js'
];
export const CONTENT_FILES = ['vendor/Readability.js', 'vendor/Readability-readerable.js', 'lib/dockey.js', 'lib/store.js', 'lib/i18n.js', 'lib/speech.js', 'lib/trcore.js', ...CONTENT_MODULES];

// label = key into lib/i18n.js ('preset.<label>')
export const PRESETS = [
  { key: 'ollama', label: 'ollama', type: 'ollama', baseUrl: 'http://localhost:11434', model: '', numCtx: 16384, fixOrigin: true },
  { key: 'ollama-cloud', label: 'ollama-cloud', type: 'ollama', baseUrl: 'https://ollama.com', model: '', numCtx: 32768 },
  { key: 'vllm', label: 'vllm', type: 'openai', baseUrl: 'http://localhost:8000/v1', model: '', ctx: 32768, fixOrigin: true },
  { key: 'lmstudio', label: 'lmstudio', type: 'openai', baseUrl: 'http://localhost:1234/v1', model: '', ctx: 32768, fixOrigin: true },
  { key: 'openai', label: 'openai', type: 'openai', baseUrl: 'https://api.openai.com/v1', model: '' },
  { key: 'anthropic', label: 'anthropic', type: 'anthropic', baseUrl: 'https://api.anthropic.com', model: '' },
  { key: 'custom-openai', label: 'custom-openai', type: 'openai', baseUrl: 'https://llm.your-company.com/v1', model: '' },
  { key: 'custom-anthropic', label: 'custom-anthropic', type: 'anthropic', baseUrl: 'https://llm.your-company.com', model: '' }
];

export const DEFAULT_SETTINGS = {
  onboarded: false,         // first-run setup finished or skipped
  currency: '$',            // label for the prices below
  translateConsent: {},     // { 'api.openai.com': true } — cloud endpoints the user agreed to send page text to
  translateExcluded: [],    // host names where page translation is never started
  ttsRate: 1,
  providers: [
    { id: 'ollama', name: 'Ollama', type: 'ollama', baseUrl: 'http://localhost:11434', apiKey: '', model: '', headers: '', numCtx: 16384, think: 'auto', fixOrigin: true }
  ],
  activeProviderId: 'ollama',
  language: /^zh/i.test(globalThis.navigator?.language || '') ? '繁體中文' : 'English',
  uiLang: 'auto', // 'auto' | 'zh-TW' | 'en'
  level: 'graduate',
  temperature: 0.3,
  maxTokens: 4096,
  translateLang: '',        // '' = same as answer language
  translateProviderId: '',  // '' = the active provider
  translateModel: '',       // '' = that provider's model
  translateLayout: 'auto',  // 'auto' (web pages: under each paragraph, PDF reader: pane beside the page) | 'inline' | 'side'
  pdfOpenMode: 'button', // 'button' | 'auto' | 'off'
  fabMode: 'articles', // floating AI button: 'articles' | 'all' | 'reader' | 'off'
  customPrompt: '',
  followUps: false,    // suggest follow-up questions after each answer (one extra, small model call per answer)
};

export function normalizeSettings(settings) {
  const s = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  if (!Array.isArray(s.providers) || !s.providers.length) s.providers = structuredClone(DEFAULT_SETTINGS.providers);
  if (!s.providers.some((p) => p.id === s.activeProviderId)) s.activeProviderId = s.providers[0].id;
  return s;
}

export async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return normalizeSettings(settings);
}

/** True for localhost and private-network addresses: content sent there stays on the user's own network. */
export function isLocalUrl(url) {
  let h;
  try { h = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, ''); } catch { return false; }
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h === '::1') return true;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254);
  }
  return /^f[cd][0-9a-f]{2}:/.test(h) || /^fe80:/.test(h);
}

/**
 * What content scripts (which share a process with untrusted web pages) may see: no API keys, no custom
 * headers, no base URLs (they can carry credentials). `cloud` says whether the endpoint is off the user's network.
 */
export function publicSettings(s) {
  s = normalizeSettings(s);
  const { providers, ...rest } = s;
  return {
    ...rest,
    providers: providers.map((p) => {
      let host = '';
      try { host = new URL(p.baseUrl).host; } catch { /* keep empty */ }
      return { id: p.id, name: p.name, type: p.type, model: p.model, host, cloud: !isLocalUrl(p.baseUrl) };
    })
  };
}

export async function saveSettings(patch) {
  const s = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ settings: s });
  return s;
}

export function activeProvider(s) {
  return s.providers.find((p) => p.id === s.activeProviderId) || s.providers[0];
}

export function newId() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

/** Stable key for per-document data (highlights, chat history). See lib/dockey.js. */
export function docKeyFromUrl(url) {
  return globalThis.NotoDocKey.keyFromUrl(url);
}
