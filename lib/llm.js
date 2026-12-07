// Provider adapters. Three wire formats cover everything:
//   openai    -> /chat/completions  (OpenAI, vLLM, LM Studio, llama.cpp, LiteLLM and most enterprise gateways)
//   anthropic -> /v1/messages       (Claude, or an Anthropic-compatible gateway)
//   ollama    -> /api/chat          (native, so num_ctx and think can be set)
//
// Message shape used internally: { role: 'user'|'assistant', content: string, images?: string[] (data URLs) }
// Streams yield events: { type: 'text', text } for the answer, { type: 'think', text } for reasoning,
// { type: 'limit' } when the output budget ran out and { type: 'usage', input, output } when the server reports token counts.

import { hasAccess } from './perms.js';

const L = (k, v) => globalThis.NotoI18n.t(k, v);

function trimSlash(u) {
  return String(u || '').trim().replace(/\/+$/, '');
}

function parseHeaders(text) {
  const out = {};
  for (const line of String(text || '').split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

function splitDataUrl(dataUrl) {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl || '');
  if (!m) throw new Error(L('llm.badImage'));
  return { mediaType: m[1] || 'image/png', data: m[3] };
}

async function* readLines(resp, signal) {
  const reader = resp.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  try {
    while (true) {
      if (signal?.aborted) return;
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, '');
        buf = buf.slice(i + 1);
        yield line;
      }
    }
    if (buf.trim()) yield buf;
  } finally {
    reader.cancel().catch(() => {});
  }
}

async function request(url, init, provider) {
  let resp;
  try {
    resp = await fetch(url, init);
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    // Hosts outside the built-in list need the user's approval (settings page → Test connection / Load list).
    const hint = (await hasAccess(url)) ? '' : L('llm.noAccess', { host: new URL(url).host });
    throw new Error(L('llm.connect', { url, msg: e.message }) + hint);
  }
  if (!resp.ok) {
    const body = (await resp.text().catch(() => '')).slice(0, 600);
    const err = new Error(`HTTP ${resp.status} ${resp.statusText}\n${body}`);
    err.status = resp.status;
    err.body = body;
    if (resp.status === 403 && provider?.type === 'ollama') {
      err.message += L('llm.ollama403');
    }
    throw err;
  }
  return resp;
}

/** Thinking requested off for this call (per-request override wins over the provider setting). */
const thinkOff = (provider, opts) => (opts.think ?? provider.think) === 'off';

// ---------- OpenAI-compatible ----------

function openaiBody(provider, opts, variant) {
  const messages = [];
  if (opts.system) messages.push({ role: 'system', content: opts.system });
  for (const m of opts.messages) {
    if (m.images?.length) {
      messages.push({
        role: m.role,
        content: [{ type: 'text', text: m.content }, ...m.images.map((url) => ({ type: 'image_url', image_url: { url } }))]
      });
    } else {
      messages.push({ role: m.role, content: m.content });
    }
  }
  const body = { model: provider.model, messages, stream: true };
  if (!variant.noUsage) body.stream_options = { include_usage: true };
  if (!variant.noTemperature && opts.temperature != null) body.temperature = opts.temperature;
  if (opts.maxTokens) body[variant.completionTokens ? 'max_completion_tokens' : 'max_tokens'] = opts.maxTokens;
  // vLLM / SGLang chat templates (Qwen3, GLM, DeepSeek…) read this; only sent when thinking is switched off.
  if (thinkOff(provider, opts) && !variant.noTemplateKwargs) body.chat_template_kwargs = { enable_thinking: false, thinking: false };
  return body;
}

async function* streamOpenAI(provider, opts) {
  const url = trimSlash(provider.baseUrl) + '/chat/completions';
  const headers = { 'Content-Type': 'application/json', ...parseHeaders(provider.headers) };
  if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
  // Servers disagree on parameter names; start from a guess and adapt to what the server says.
  const variant = { completionTokens: /api\.openai\.com/.test(url), noTemperature: false, noTemplateKwargs: false };
  let resp;
  for (let attempt = 0; ; attempt++) {
    try {
      resp = await request(url, { method: 'POST', headers, body: JSON.stringify(openaiBody(provider, opts, variant)), signal: opts.signal }, provider);
      break;
    } catch (e) {
      if (e.status !== 400 || attempt >= 3) throw e;
      if (/stream_options|include_usage/i.test(e.body) && !variant.noUsage) {
        variant.noUsage = true;
      } else if (/chat_template_kwargs|unrecognized|unknown/i.test(e.body) && !variant.noTemplateKwargs && thinkOff(provider, opts)) {
        variant.noTemplateKwargs = true;
      } else if (/max_tokens|max_completion_tokens/.test(e.body) && !variant.flippedTokens) {
        variant.completionTokens = !variant.completionTokens;
        variant.flippedTokens = true;
      } else if (/temperature/.test(e.body) && !variant.noTemperature) {
        variant.noTemperature = true;
      } else throw e;
    }
  }
  for await (const line of readLines(resp, opts.signal)) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') continue;
    let j;
    try { j = JSON.parse(data); } catch { continue; }
    if (j.error) throw new Error(j.error.message || JSON.stringify(j.error));
    if (j.usage && (j.usage.prompt_tokens != null || j.usage.completion_tokens != null)) {
      yield { type: 'usage', input: j.usage.prompt_tokens || 0, output: j.usage.completion_tokens || 0 };
    }
    const d = j.choices?.[0]?.delta || {};
    const think = d.reasoning_content ?? d.reasoning;
    if (typeof think === 'string' && think) yield { type: 'think', text: think };
    if (typeof d.content === 'string' && d.content) yield { type: 'text', text: d.content };
  }
}

// ---------- Anthropic ----------

function anthropicHeaders(provider) {
  const headers = {
    'Content-Type': 'application/json',
    'anthropic-version': '2023-06-01',
    'anthropic-dangerous-direct-browser-access': 'true',
    ...parseHeaders(provider.headers)
  };
  if (provider.apiKey) headers['x-api-key'] = provider.apiKey;
  return headers;
}

function anthropicBase(provider) {
  return trimSlash(provider.baseUrl).replace(/\/v1$/, '');
}

async function* streamAnthropic(provider, opts) {
  const url = anthropicBase(provider) + '/v1/messages';
  const messages = opts.messages.map((m) => {
    if (!m.images?.length) return { role: m.role, content: m.content };
    return {
      role: m.role,
      content: [
        ...m.images.map((u) => {
          const { mediaType, data } = splitDataUrl(u);
          return { type: 'image', source: { type: 'base64', media_type: mediaType, data } };
        }),
        { type: 'text', text: m.content }
      ]
    };
  });
  const build = (withTemp) => {
    const body = { model: provider.model, max_tokens: opts.maxTokens || 4096, messages, stream: true };
    if (opts.system) body.system = opts.system;
    if (withTemp && opts.temperature != null) body.temperature = opts.temperature;
    return JSON.stringify(body);
  };
  let resp;
  try {
    resp = await request(url, { method: 'POST', headers: anthropicHeaders(provider), body: build(true), signal: opts.signal }, provider);
  } catch (e) {
    if (e.status === 400 && /temperature/.test(e.body || '')) {
      resp = await request(url, { method: 'POST', headers: anthropicHeaders(provider), body: build(false), signal: opts.signal }, provider);
    } else throw e;
  }
  let usedIn = 0, usedOut = 0;
  for await (const line of readLines(resp, opts.signal)) {
    if (!line.startsWith('data:')) continue;
    let j;
    try { j = JSON.parse(line.slice(5)); } catch { continue; }
    if (j.type === 'message_start' && j.message?.usage) {
      const u = j.message.usage;
      usedIn = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
      usedOut = u.output_tokens || 0;
    } else if (j.type === 'message_delta' && j.usage) {
      if (j.usage.output_tokens != null) usedOut = j.usage.output_tokens;
      if (j.usage.input_tokens) usedIn = j.usage.input_tokens;
    } else if (j.type === 'content_block_delta') {
      if (j.delta?.type === 'text_delta') yield { type: 'text', text: j.delta.text };
      else if (j.delta?.type === 'thinking_delta') yield { type: 'think', text: j.delta.thinking };
    } else if (j.type === 'error') throw new Error(j.error?.message || 'Anthropic API error');
  }
  if (usedIn || usedOut) yield { type: 'usage', input: usedIn, output: usedOut };
}

// ---------- Ollama (native) ----------

async function* streamOllama(provider, opts) {
  const url = trimSlash(provider.baseUrl) + '/api/chat';
  const headers = { 'Content-Type': 'application/json', ...parseHeaders(provider.headers) };
  if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
  const messages = [];
  if (opts.system) messages.push({ role: 'system', content: opts.system });
  for (const m of opts.messages) {
    const o = { role: m.role, content: m.content };
    if (m.images?.length) o.images = m.images.map((u) => splitDataUrl(u).data);
    messages.push(o);
  }
  const off = thinkOff(provider, opts);
  const options = {};
  if (opts.temperature != null) options.temperature = opts.temperature;
  if (Number(provider.numCtx) > 0) options.num_ctx = Number(provider.numCtx);
  // num_predict counts reasoning tokens too; leave room so thinking models still reach the answer.
  if (opts.maxTokens) options.num_predict = off ? opts.maxTokens : opts.maxTokens + 12000;
  const build = (withThink) => {
    const body = { model: provider.model, messages, stream: true, options };
    if (withThink && off) body.think = false;
    return JSON.stringify(body);
  };
  let resp;
  try {
    resp = await request(url, { method: 'POST', headers, body: build(true), signal: opts.signal }, provider);
  } catch (e) {
    if (off && e.status === 400 && /think/i.test(e.body || '')) {
      resp = await request(url, { method: 'POST', headers, body: build(false), signal: opts.signal }, provider);
    } else throw e;
  }
  for await (const line of readLines(resp, opts.signal)) {
    if (!line.trim()) continue;
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    if (j.error) throw new Error(j.error);
    if (j.message?.thinking) yield { type: 'think', text: j.message.thinking };
    if (j.message?.content) yield { type: 'text', text: j.message.content };
    if (j.done && j.done_reason === 'length') yield { type: 'limit' };
    if (j.done && (j.prompt_eval_count != null || j.eval_count != null)) yield { type: 'usage', input: j.prompt_eval_count || 0, output: j.eval_count || 0 };
  }
}

// ---------- public ----------

export function streamChat(provider, opts) {
  if (!provider) throw new Error(L('llm.noProvider'));
  if (!provider.model) throw new Error(L('llm.noModel', { name: provider.name }));
  if (provider.type === 'anthropic') return streamAnthropic(provider, opts);
  if (provider.type === 'ollama') return streamOllama(provider, opts);
  return streamOpenAI(provider, opts);
}

export async function listModels(provider) {
  if (provider.type === 'ollama') {
    const headers = parseHeaders(provider.headers);
    if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
    const r = await request(trimSlash(provider.baseUrl) + '/api/tags', { headers }, provider);
    return ((await r.json()).models || []).map((m) => m.name || m.model).filter(Boolean);
  }
  if (provider.type === 'anthropic') {
    const r = await request(anthropicBase(provider) + '/v1/models?limit=100', { headers: anthropicHeaders(provider) }, provider);
    return ((await r.json()).data || []).map((m) => m.id);
  }
  const headers = parseHeaders(provider.headers);
  if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
  const r = await request(trimSlash(provider.baseUrl) + '/models', { headers }, provider);
  const j = await r.json();
  return (j.data || j.models || []).map((m) => m.id || m.name).filter(Boolean).sort();
}

/** The model's maximum context length in tokens, when the server reports it (Ollama, vLLM). */
export async function detectContext(provider) {
  if (provider.type === 'ollama') {
    const headers = { 'Content-Type': 'application/json', ...parseHeaders(provider.headers) };
    if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
    const r = await request(trimSlash(provider.baseUrl) + '/api/show', { method: 'POST', headers, body: JSON.stringify({ model: provider.model }) }, provider);
    const j = await r.json();
    const info = j.model_info || {};
    const k = Object.keys(info).find((x) => x.endsWith('.context_length'));
    return k ? Number(info[k]) : null;
  }
  if (provider.type === 'openai') {
    const headers = parseHeaders(provider.headers);
    if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
    const r = await request(trimSlash(provider.baseUrl) + '/models', { headers }, provider);
    const j = await r.json();
    const m = (j.data || []).find((x) => x.id === provider.model) || (j.data || [])[0];
    return Number(m?.max_model_len || m?.context_length || m?.context_window) || null;
  }
  return null;
}
