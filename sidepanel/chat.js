import { saveSettings } from '../lib/storage.js';
import { paperSystem, followUpPrompt, parseFollowUps } from '../lib/prompts.js';
import { streamLLM, completeLLM, watchUsage } from '../lib/client.js';
import { formatCost } from '../lib/usage.js';
import { renderMarkdown } from '../lib/markdown.js';
import { answerView } from '../lib/answer.js';
import { planContext } from '../lib/context.js';
import { resolveProvider } from '../lib/run.js';
import { S, L, $, thread, main } from './state.js';
import { renderDocMeta } from './docmeta.js';
import { decorate } from './jumps.js';
import { rememberDoc } from './notes.js';

// ---------- chat ----------

export const chatKey = () => (S.doc?.key ? 'chat:' + S.doc.key : null);

export async function loadHistory() {
  const k = chatKey();
  S.history = k ? (await chrome.storage.local.get(k))[k] || [] : [];
  renderThread();
}
export function persist() {
  const k = chatKey();
  if (!k) return;
  chrome.storage.local.set({ [k]: S.history.slice(-80) });
  if (S.history.length) rememberDoc();
}

export function bubble(m) {
  const el = document.createElement('div');
  el.className = 'msg ' + (m.role === 'note' ? 'sys' : m.role);
  if (m.role === 'user') {
    if (m.quote) {
      const q = document.createElement('span');
      q.className = 'cite';
      q.textContent = m.quote;
      el.append(q);
    }
    el.append(m.action ? L('qa.' + m.action) : m.label || m.text || m.content);
  } else if (m.role === 'note') {
    el.textContent = m.content;
  } else {
    const body = document.createElement('div');
    body.className = 'md';
    body.innerHTML = renderMarkdown(m.content);
    el.append(body);
    const row = decorate(body);
    if (row) el.append(row);
    el.append(tools(() => m.content, body));
  }
  return el;
}

export function tools(getText, body) {
  const t = document.createElement('div');
  t.className = 'tools';
  const c = document.createElement('button');
  c.className = 'btn ghost sm';
  c.textContent = L('common.copy');
  c.onclick = async () => { await navigator.clipboard.writeText(getText()).catch(() => {}); c.textContent = L('common.copied'); setTimeout(() => (c.textContent = L('common.copy')), 1200); };
  t.append(c);
  if (body && globalThis.NotoSpeech?.supported) t.append(readButton(body));
  return t;
}

/** Read an answer aloud, highlighting the sentence being spoken; click again to stop. */
export function readButton(body) {
  const b = document.createElement('button');
  b.className = 'btn ghost sm';
  b.textContent = L('spk.read');
  let ctl = null;
  b.onclick = () => {
    if (ctl && ctl.state !== 'stopped') { ctl.stop(); return; }
    const items = NotoSpeech.units(body);
    if (!items.length) return;
    ctl = NotoSpeech.play(items, { rate: S.settings?.ttsRate || 1, onState: (s) => { b.textContent = L(s === 'stopped' ? 'spk.read' : 'spk.readStop'); } });
  };
  return b;
}

export function renderThread() {
  thread.textContent = '';
  if (!S.history.length) {
    const e = document.createElement('div');
    e.className = 'empty';
    e.textContent = S.doc?.text ? L('chat.empty') : '';
    thread.append(e);
    return;
  }
  for (const m of S.history) thread.append(bubble(m));
  scrollEnd(true);
}
export function scrollEnd(force) {
  if (force || main.scrollHeight - main.scrollTop - main.clientHeight < 60) main.scrollTop = main.scrollHeight;
}

export function setBusy(on) {
  $('send').hidden = on;
  $('stop').hidden = !on;
  document.querySelectorAll('#quick button:not(#trToggle)').forEach((b) => (b.disabled = on));
}

export function showError(message, actions = []) {
  const err = document.createElement('div');
  err.className = 'msg err';
  const t = document.createElement('div');
  t.textContent = message;
  err.append(t);
  if (actions.length) {
    const row = document.createElement('div');
    row.className = 'errActions';
    for (const [label, fn] of actions) {
      const b = document.createElement('button');
      b.className = 'btn sm';
      b.textContent = label;
      b.onclick = () => { err.remove(); fn(); };
      row.append(b);
    }
    err.append(row);
  }
  thread.append(err);
  scrollEnd(true);
  return err;
}

export async function updateActiveProvider(patch) {
  const providers = S.settings.providers.map((p) => (p.id === S.settings.activeProviderId ? { ...p, ...patch } : p));
  S.settings = await saveSettings({ providers });
}

export function requireDoc() {
  if (S.doc?.text) return true;
  showError(S.doc?.error || L('doc.nothing'));
  return false;
}

export function ask(content, extra = {}, opts = {}) {
  if (S.cancel || !requireDoc()) return;
  thread.querySelector('.empty')?.remove();
  thread.querySelectorAll('.followups').forEach((e) => e.remove());
  if (!opts.retry) {
    const userMsg = { role: 'user', content, ...extra };
    S.history.push(userMsg);
    thread.append(bubble(userMsg));
  }

  const el = document.createElement('div');
  el.className = 'msg assistant';
  thread.append(el);
  scrollEnd(true);
  const view = answerView(el);
  setBusy(true);
  const ctrl = new AbortController();
  let stop = null;
  let ctxInfo = '';
  let done = false;
  const used = { input: 0, output: 0, cost: 0, priced: false, estimated: false, calls: 0 };
  const unwatch = watchUsage((u) => {
    used.input += u.input; used.output += u.output; used.calls++;
    if (u.estimated) used.estimated = true;
    if (u.cost != null) { used.cost += u.cost; used.priced = true; }
  });

  const retry = () => ask(content, extra, { retry: true });
  const finish = (ok) => {
    if (done) return;
    done = true;
    unwatch();
    S.cancel = null;
    setBusy(false);
    view.finish();
    if (view.text.trim()) {
      S.history.push({ role: 'assistant', content: view.text });
      const info = [ctxInfo, usageLine(used)].filter(Boolean).join('\n');
      if (info) { const i = document.createElement('div'); i.className = 'ctxinfo'; i.textContent = info; el.append(i); }
      const row = decorate(view.body);
      if (row) el.append(row);
      el.append(tools(() => view.text, view.body));
      if (ok && S.settings.followUps) suggestFollowUps(el, content, view.text);
    } else {
      const thought = view.thought.length;
      if (!thought) el.remove();
      else { view.body.remove(); }
      if (ok) emptyAnswer(thought, retry);
    }
    persist();
  };

  S.cancel = () => { ctrl.abort(); stop?.(); finish(false); };

  (async () => {
    let plan;
    try {
      plan = await planContext({
        settings: S.settings, doc: S.doc, query: extra.text || content, wantDigest: !!extra.action, signal: ctrl.signal,
        onStatus: (label, frac) => { view.setStatus(label, frac); scrollEnd(false); }
      });
    } catch (e) {
      if (e.name === 'AbortError' || done) return;
      finish(false);
      showError(e.message, [[L('common.retry'), retry]]);
      return;
    }
    if (done) return;
    ctxInfo = plan.info;
    view.resetWait();
    if (plan.mode !== 'full') renderDocMeta();
    const messages = S.history.filter((m) => m.role === 'user' || m.role === 'assistant').slice(-8).map((m) => ({ role: m.role, content: m.content }));
    stop = streamLLM({ system: paperSystem(S.settings, S.doc, plan), messages }, {
      onThink(t) { view.onThink(t); },
      onDelta(t) { view.onDelta(t); scrollEnd(false); },
      onLimit() { view.onLimit(); },
      onDone() { finish(true); },
      onError(e) { finish(false); showError(e.message, [[L('common.retry'), retry], [L('common.openSettings'), () => chrome.runtime.openOptionsPage()]]); }
    });
  })();
}

/** Three clickable follow-up questions under the newest answer. Optional (settings.followUps); failures stay silent. */
async function suggestFollowUps(el, question, answer) {
  try {
    const { text } = await completeLLM(followUpPrompt(S.settings, question, answer));
    const qs = parseFollowUps(text);
    if (!qs.length || !el.isConnected || thread.lastElementChild !== el) return;
    const box = document.createElement('div');
    box.className = 'followups';
    box.setAttribute('aria-label', L('sp.followUps'));
    for (const q of qs) {
      const b = document.createElement('button');
      b.className = 'btn sm';
      b.textContent = q;
      b.onclick = () => { if (!S.cancel) ask(q); };
      box.append(b);
    }
    el.append(box);
    scrollEnd(false);
  } catch { /* the suggestions are a convenience */ }
}

export /** "Input 12,345 · Output 678 tokens · about $0.0123" for everything this answer cost, notes included. */
function usageLine(u) {
  if (!u.calls) return '';
  let s = L('chat.usage', { i: u.input.toLocaleString(), o: u.output.toLocaleString() });
  if (u.priced) s += L('chat.usageCost', { cost: formatCost(u.cost, S.settings.currency) });
  if (u.estimated) s += L('chat.usageEst');
  return s;
}

function emptyAnswer(thought, retry) {
  const p = resolveProvider(S.settings);
  if (thought) {
    showError(L('err.thinkOnly', { n: thought.toLocaleString() }), [
      [L('err.thinkOff'), async () => { await updateActiveProvider({ think: 'off' }); retry(); }],
      [L('err.doubleTokens'), async () => { S.settings = await saveSettings({ maxTokens: Math.min(64000, (S.settings.maxTokens || 4096) * 2) }); retry(); }],
      [L('common.retry'), retry]
    ]);
  } else {
    const hint = p.type === 'ollama' ? L('err.ollamaHint', { ctx: p.numCtx || L('common.default') }) : '';
    showError(L('err.empty') + hint, [[L('common.retry'), retry], [L('common.openSettings'), () => chrome.runtime.openOptionsPage()]]);
  }
}

export async function buildNotesNow() {
  if (S.cancel || !requireDoc()) return;
  thread.querySelector('.empty')?.remove();
  const el = document.createElement('div');
  el.className = 'msg assistant';
  thread.append(el);
  const view = answerView(el);
  setBusy(true);
  const ctrl = new AbortController();
  const end = (msg) => { S.cancel = null; setBusy(false); view.finish(); view.body.remove(); if (msg) { const n = document.createElement('div'); n.className = 'muted'; n.textContent = msg; el.append(n); } };
  S.cancel = () => { ctrl.abort(); end(L('notes.paused')); };
  try {
    await planContext({ settings: S.settings, doc: S.doc, wantDigest: true, signal: ctrl.signal, onStatus: (l, f) => view.setStatus(l, f) });
    end(L('notes.built'));
    renderDocMeta();
  } catch (e) {
    if (e.name === 'AbortError') return;
    end('');
    el.remove();
    showError(e.message, [[L('common.retry'), buildNotesNow]]);
  }
}

export function sendInput() {
  const text = $('input').value.trim();
  if (!text || S.cancel) return;
  const content = S.quote ? `關於文中這段文字：\n> ${S.quote.replace(/\n+/g, ' ')}\n\n${text}` : text;
  const extra = S.quote ? { quote: S.quote, text } : {};
  if (!requireDoc()) return;
  $('input').value = '';
  autosize();
  setQuote('');
  ask(content, extra);
}

export function setQuote(q) {
  S.quote = (q || '').trim();
  $('quoteChip').hidden = !S.quote;
  $('quoteText').textContent = S.quote;
}

export function autosize() {
  const i = $('input');
  i.style.height = 'auto';
  i.style.height = Math.min(i.scrollHeight + 2, 160) + 'px';
}
