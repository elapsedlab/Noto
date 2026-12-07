import { paperSystem, HL_TYPES, autoHighlightPrompt } from '../lib/prompts.js';
import { completeLLM } from '../lib/client.js';
import { docStats } from '../lib/context.js';
import { sections, docBudget } from '../lib/longdoc.js';
import { resolveProvider } from '../lib/run.js';
import { S, L, thread } from './state.js';
import { toPage } from './page.js';
import { bubble, scrollEnd, setBusy, showError, requireDoc } from './chat.js';

// ---------- auto highlight ----------

export function parseQuotes(text) {
  const clean = text.replace(/<think>[\s\S]*?<\/think>/g, '');
  const a = clean.indexOf('[');
  const b = clean.lastIndexOf(']');
  if (a < 0 || b <= a) return [];
  try {
    const arr = JSON.parse(clean.slice(a, b + 1));
    return Array.isArray(arr) ? arr.filter((x) => x && typeof x.quote === 'string') : [];
  } catch {
    return [];
  }
}

export function autoHighlight() {
  if (S.cancel || !requireDoc()) return;
  thread.querySelector('.empty')?.remove();
  const note = bubble({ role: 'note', content: L('hl.picking') });
  thread.append(note);
  scrollEnd(true);
  setBusy(true);
  const ctrl = new AbortController();
  let applied = 0, total = 0;
  const done = () => { S.cancel = null; setBusy(false); };
  S.cancel = () => { ctrl.abort(); done(); note.textContent = applied ? L('hl.stopped', { n: applied }) : L('hl.cancelled'); };
  const legend = L('hl.legend');

  (async () => {
    const provider = resolveProvider(S.settings);
    const budget = docBudget(S.settings, provider);
    const st = docStats(S.settings, S.doc);
    const parts = st.fits
      ? [{ text: S.doc.text }]
      : sections(S.doc, Math.max(1200, Math.min(Math.floor(budget * 0.85), 9000)));
    for (let i = 0; i < parts.length; i++) {
      if (ctrl.signal.aborted) return;
      if (parts.length > 1) note.textContent = L('hl.progress', { i: i + 1, n: parts.length, a: applied });
      const sub = { ...S.doc, text: parts[i].text };
      let out;
      try {
        ({ text: out } = await completeLLM({
          system: paperSystem(S.settings, sub, { mode: 'full', text: sub.text }),
          messages: [{ role: 'user', content: autoHighlightPrompt(parts.length > 1 ? '2–4' : '8–14') }],
          temperature: 0
        }, { signal: ctrl.signal }));
      } catch (e) {
        if (e.name === 'AbortError') return;
        done(); note.remove(); showError(e.message, [[L('common.retry'), autoHighlight]]);
        return;
      }
      const items = parseQuotes(out).map((q) => {
        const t = HL_TYPES[q.type] || HL_TYPES.contribution;
        return { quote: q.quote, type: HL_TYPES[q.type] ? q.type : 'contribution', color: t.color };
      });
      total += items.length;
      if (items.length) {
        const r = await toPage({ type: 'noto-applyHighlights', items });
        if (!r || r.error) { done(); note.textContent = L('hl.cantMark', { msg: r?.error || L('hl.noResponse') }); return; }
        applied += r.applied;
      }
    }
    done();
    if (!total) { note.textContent = L('hl.none'); return; }
    note.textContent = L('hl.done', { a: applied, t: total }) + legend + (applied < total ? L('hl.doneMissing') : '');
  })();
}
