import { getSettings, activeProvider } from './storage.js';
import { streamChat } from './llm.js';
import { recordUsage, costOf, estimateInput } from './usage.js';
import { estTokens } from './longdoc.js';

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
  let reported = null;
  let outText = 0;
  let usage = null;
  try {
    for await (const ev of streamChat(provider, {
      system: req.system,
      messages: req.messages,
      temperature: req.temperature ?? s.temperature,
      maxTokens: req.maxTokens ?? s.maxTokens,
      think: req.think,
      signal
    })) {
      if (ev.type === 'usage') { reported = ev; continue; } // reported once, at the end, below
      if (ev.type === 'text' || ev.type === 'think') outText += estTokens(ev.text);
      yield ev;
    }
  } finally {
    // Count the request even when it was cancelled or failed half way: the tokens were still spent.
    const input = reported ? reported.input : estimateInput(req.system, req.messages);
    const output = reported ? reported.output : outText;
    if (input || output) recordUsage({ provider, input, output, estimated: !reported });
    if (input || output) usage = { type: 'usage', input, output, estimated: !reported, cost: costOf(provider, input, output), providerId: provider.id };
  }
  if (usage) yield usage;
}
