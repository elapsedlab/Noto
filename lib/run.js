import { getSettings, activeProvider } from './storage.js';
import { streamChat } from './llm.js';

/**
 * Resolve which provider/model a request uses.
 *   req.purpose === 'translate' → the translation provider/model from settings (falls back to the active one)
 *   req.providerId / req.model  → explicit overrides
 */
export function resolveProvider(s, req = {}) {
  let p = activeProvider(s);
  let model = '';
  if (req.purpose === 'translate') {
    p = s.providers.find((x) => x.id === s.translateProviderId) || p;
    model = s.translateModel || '';
  }
  if (req.providerId) p = s.providers.find((x) => x.id === req.providerId) || p;
  if (req.model) model = req.model;
  return model ? { ...p, model } : p;
}

/** Async iterator of { type: 'text'|'think'|'limit', text } for one request. */
export async function* runRequest(req, signal) {
  const s = await getSettings();
  const provider = resolveProvider(s, req);
  yield* streamChat(provider, {
    system: req.system,
    messages: req.messages,
    temperature: req.temperature ?? s.temperature,
    maxTokens: req.maxTokens ?? s.maxTokens,
    think: req.think,
    signal
  });
}
