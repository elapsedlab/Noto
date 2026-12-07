// Settings shared by every extension page and the service worker.
// API keys live in chrome.storage.local only (never synced).

const CONTENT_MODULES = [
  'content/core.js', 'content/anchor.js', 'content/highlights.js', 'content/toolbar.js', 'content/dock.js', 'content/translate.js', 'content/extract.js', 'content/main.js'
];
export const CONTENT_FILES = ['vendor/Readability.js', 'vendor/Readability-readerable.js', 'lib/i18n.js', 'lib/trcore.js', ...CONTENT_MODULES];

// label = key into lib/i18n.js ('preset.<label>')
export const PRESETS = [
  { key: 'ollama', label: 'ollama', type: 'ollama', baseUrl: 'http://localhost:11434', model: '', numCtx: 16384, fixOrigin: true },
  { key: 'vllm', label: 'vllm', type: 'openai', baseUrl: 'http://localhost:8000/v1', model: '', ctx: 32768, fixOrigin: true },
  { key: 'lmstudio', label: 'lmstudio', type: 'openai', baseUrl: 'http://localhost:1234/v1', model: '', ctx: 32768, fixOrigin: true },
  { key: 'openai', label: 'openai', type: 'openai', baseUrl: 'https://api.openai.com/v1', model: '' },
  { key: 'anthropic', label: 'anthropic', type: 'anthropic', baseUrl: 'https://api.anthropic.com', model: '' },
  { key: 'custom-openai', label: 'custom-openai', type: 'openai', baseUrl: 'https://llm.your-company.com/v1', model: '' },
  { key: 'custom-anthropic', label: 'custom-anthropic', type: 'anthropic', baseUrl: 'https://llm.your-company.com', model: '' }
];

export const DEFAULT_SETTINGS = {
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
  pdfOpenMode: 'button', // 'button' | 'auto' | 'off'
  fabMode: 'articles', // floating AI button: 'articles' | 'all' | 'reader' | 'off'
  customPrompt: ''
};

export async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  const s = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  if (!Array.isArray(s.providers) || !s.providers.length) s.providers = structuredClone(DEFAULT_SETTINGS.providers);
  if (!s.providers.some((p) => p.id === s.activeProviderId)) s.activeProviderId = s.providers[0].id;
  return s;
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

/** Stable key for per-document data (highlights, chat history). */
export function docKeyFromUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'chrome-extension:' && u.pathname.endsWith('/viewer/viewer.html')) {
      const f = u.searchParams.get('file');
      if (f) return docKeyFromUrl(f);
      return 'local:' + (u.searchParams.get('name') || 'untitled');
    }
    u.hash = '';
    return u.toString();
  } catch {
    return String(url);
  }
}
