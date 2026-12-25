// First-run setup: choose where the model runs, pick a model, test it. Saves into the same provider list
// the settings page edits.
import { getSettings, saveSettings, PRESETS, newId } from '../lib/storage.js';
import { requestAccess, requestAllSites } from '../lib/perms.js';

const L = (k, v) => globalThis.NotoI18n.t(k, v);
const $ = (id) => document.getElementById(id);

// Servers worth looking for on this computer.
const PROBES = [
  { key: 'ollama', url: 'http://localhost:11434/api/tags' },
  { key: 'lmstudio', url: 'http://localhost:1234/v1/models' },
  { key: 'vllm', url: 'http://localhost:8000/v1/models' }
];
const CHOICES = ['ollama', 'ollama-cloud', 'lmstudio', 'vllm', 'openai', 'anthropic', 'custom-openai'];

let settings;
let choice = null;   // preset
let provider = null; // working copy of the provider being set up

const show = (el, ok, text) => { el.className = 'result ' + (ok ? 'ok' : 'bad'); el.textContent = text; };

async function probe(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return r.ok || r.status === 403; // Ollama answers 403 to extension origins until Noto rewrites the header
  } catch { return false; }
}

function drawChoices(found) {
  const box = $('choices');
  box.textContent = '';
  for (const key of CHOICES) {
    const preset = PRESETS.find((p) => p.key === key);
    const b = document.createElement('button');
    b.className = 'choice';
    b.setAttribute('aria-pressed', String(choice?.key === key));
    b.dataset.key = key;
    const t = document.createElement('b');
    t.textContent = L('preset.' + key);
    const s = document.createElement('small');
    s.textContent = L('w.where.' + key);
    b.append(t, s);
    if (found.has(key)) {
      const f = document.createElement('span');
      f.className = 'found';
      f.textContent = '● ' + L('w.found');
      b.append(document.createElement('br'), f);
    }
    b.onclick = () => select(preset, found);
    box.append(b);
  }
}

function select(preset, found) {
  choice = preset;
  const existing = settings.providers.find((p) => p.type === preset.type && p.baseUrl === preset.baseUrl);
  provider = existing ? { ...existing } : {
    id: newId(), name: L('preset.' + preset.key), type: preset.type, baseUrl: preset.baseUrl, apiKey: '', model: preset.model,
    headers: '', think: 'auto', fixOrigin: !!preset.fixOrigin,
    ...(preset.numCtx ? { numCtx: preset.numCtx } : {}), ...(preset.ctx ? { ctx: preset.ctx } : {})
  };
  drawChoices(found);
  $('setup').hidden = false;
  $('baseUrl').value = provider.baseUrl;
  $('apiKey').value = provider.apiKey || '';
  $('model').value = provider.model || '';
  const local = !!preset.fixOrigin;
  // Always shown: local servers can sit behind a proxy that needs a key, and ollama.com needs one.
  $('apiKey').placeholder = local ? L('o.keyPh') : '';
  $('modelHint').textContent = L(local ? 'w.modelHintLocal' : 'w.modelHintCloud');
  $('loadResult').textContent = '';
  $('testResult').textContent = '';
  $('thinkOff').hidden = true;
  $('setup').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

/** Save the provider and make it the active one. Rewriting the Origin header for local servers happens in the
 *  service worker when the settings change, so give it a moment before the first request. */
async function persist() {
  provider.baseUrl = $('baseUrl').value.trim().replace(/\/+$/, '') || provider.baseUrl;
  provider.apiKey = $('apiKey').value.trim();
  provider.model = $('model').value.trim();
  const providers = settings.providers.some((p) => p.id === provider.id)
    ? settings.providers.map((p) => (p.id === provider.id ? provider : p))
    : [...settings.providers, provider];
  settings = await saveSettings({ providers, activeProviderId: provider.id });
  await new Promise((r) => setTimeout(r, 400));
}

async function access() {
  if (await requestAccess($('baseUrl').value.trim())) return true;
  let host = $('baseUrl').value;
  try { host = new URL(host).host; } catch { /* keep text */ }
  show($('loadResult'), false, L('o.accessDenied', { host }));
  return false;
}

async function loadModels() {
  if (!(await access())) return;
  show($('loadResult'), true, L('o.loadingModels'));
  await persist();
  const r = await chrome.runtime.sendMessage({ type: 'listModels', provider });
  if (!r.ok) return show($('loadResult'), false, '✗ ' + r.error);
  const dl = $('models');
  dl.textContent = '';
  for (const m of r.models) dl.append(new Option(m, m));
  show($('loadResult'), true, L('o.foundModels', { n: r.models.length }) + (r.models.length ? L('o.listSep') + r.models.slice(0, 12).join(L('o.listJoin')) + (r.models.length > 12 ? '…' : '') : ''));
  if (!$('model').value && r.models.length) $('model').value = r.models[0];
}

async function detectContext() {
  if (provider.type === 'anthropic' || !choice.fixOrigin || !provider.model) return;
  const r = await chrome.runtime.sendMessage({ type: 'detectContext', provider });
  if (!r?.ok || !r.tokens) return;
  const key = provider.type === 'ollama' ? 'numCtx' : 'ctx';
  provider[key] = provider.type === 'ollama' ? Math.min(r.tokens, 32768) : r.tokens;
  await persist();
}

async function test() {
  if (!(await access())) return;
  if (!$('model').value.trim()) return show($('testResult'), false, L('w.pickModel'));
  show($('testResult'), true, L('o.testing'));
  await persist();
  await detectContext();
  const r = await chrome.runtime.sendMessage({ type: 'testProvider', provider });
  $('thinkOff').hidden = true;
  if (!r.ok) return show($('testResult'), false, '✗ ' + r.error);
  const secs = (r.ms / 1000).toFixed(1);
  if (!r.text && r.thought) {
    $('thinkOff').hidden = provider.think === 'off';
    return show($('testResult'), false, L('o.thinkOnlyResult', { n: r.thought, s: secs }));
  }
  show($('testResult'), true, L('o.testOk', { s: secs, text: r.text || L('o.emptyReply') }) + (r.thought ? L('o.reasoningNote', { n: r.thought }) : ''));
}

async function finish() {
  if (provider && $('model').value.trim()) await persist();
  if ($('allSites').checked) await requestAllSites();
  settings = await saveSettings({ onboarded: true });
  location.href = chrome.runtime.getURL('viewer/viewer.html');
}

async function init() {
  await globalThis.NotoI18n.ready;
  globalThis.NotoI18n.apply();
  document.title = L('w.title');
  settings = await getSettings();
  $('uiLang').value = settings.uiLang || 'auto';
  $('uiLang').onchange = async (e) => { await saveSettings({ uiLang: e.target.value }); location.reload(); };
  drawChoices(new Set());
  const found = new Set((await Promise.all(PROBES.map(async (p) => ((await probe(p.url)) ? p.key : null)))).filter(Boolean));
  drawChoices(found);
  const first = PRESETS.find((p) => p.key === [...found][0]);
  if (first) select(first, found);
  $('load').onclick = loadModels;
  $('test').onclick = test;
  $('thinkOff').onclick = async () => { provider.think = 'off'; await persist(); test(); };
  $('done').onclick = finish;
  $('skip').onclick = async () => { await saveSettings({ onboarded: true }); location.href = chrome.runtime.getURL('options/options.html'); };
}

init();
