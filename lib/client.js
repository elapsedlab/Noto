// Extension pages (side panel, AI window, popover, reader) call the model directly: a request made
// from the service worker can be cut off by Chrome while a long paper is still being read.

import { runRequest } from './run.js';

const L = (k, v) => globalThis.NotoI18n.t(k, v);

/**
 * handlers: onDelta(text), onThink(text), onLimit(), onUsage(report), onDone(), onError(err)
 * Returns a cancel function.
 */
const watchers = new Set();
/** Called with every usage report ({ input, output, estimated, cost }) of every request made from this page. */
export function watchUsage(fn) {
  watchers.add(fn);
  return () => watchers.delete(fn);
}

export function streamLLM(req, { onDelta, onThink, onLimit, onUsage, onDone, onError }) {
  const ctrl = new AbortController();
  let finished = false;
  (async () => {
    try {
      for await (const ev of runRequest(req, ctrl.signal)) {
        if (finished) return;
        if (ev.type === 'text') onDelta?.(ev.text);
        else if (ev.type === 'think') onThink?.(ev.text);
        else if (ev.type === 'limit') onLimit?.();
        else if (ev.type === 'usage') { onUsage?.(ev); for (const w of watchers) w(ev); }
      }
      if (!finished) { finished = true; onDone?.(); }
    } catch (e) {
      if (finished) return;
      finished = true;
      if (e.name === 'AbortError') return;
      onError?.(e);
    }
  })();
  return () => { if (!finished) { finished = true; ctrl.abort(); } };
}

/** Collect a whole answer as a string (used for multi-step work such as reading a long paper). */
export function completeLLM(req, { signal, onThink } = {}) {
  return new Promise((resolve, reject) => {
    let text = '';
    let thought = 0;
    const cancel = streamLLM(req, {
      onDelta: (t) => { text += t; },
      onThink: (t) => { thought += t.length; onThink?.(t); },
      onDone: () => resolve({ text, thought }),
      onError: reject
    });
    signal?.addEventListener('abort', () => { cancel(); reject(Object.assign(new Error(L('common.cancelled')), { name: 'AbortError' })); }, { once: true });
  });
}

export function send(msg) {
  return chrome.runtime.sendMessage(msg);
}
