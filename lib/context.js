// Decide what part of the paper goes into a request.
import { resolveProvider } from './run.js';
import { completeLLM } from './client.js';
import { digestPrompts, keywordPrompt } from './prompts.js';
const L = (k, v) => globalThis.NotoI18n.t(k, v);
import { estTokens, docBudget, contextTokens, isCJKText, excerpt, buildDigest, loadDigest, digestKey, digestText, fitDigest, sections } from './longdoc.js';

export function docStats(settings, doc) {
  const provider = resolveProvider(settings);
  const tokens = estTokens(doc.text);
  const budget = docBudget(settings, provider);
  const secTok = Math.max(1200, Math.min(Math.floor(budget * 0.85), 9000));
  return { provider, tokens, budget, ctx: contextTokens(provider), fits: tokens <= budget, sectionCount: tokens <= budget ? 1 : sections(doc, secTok).length };
}

export async function hasDigest(settings, doc) {
  const provider = resolveProvider(settings);
  const d = await loadDigest(digestKey(doc, provider, settings.language));
  return !!d?.complete;
}

const complete = (req, signal) => completeLLM(req, { signal });

/**
 * → { mode, text?, notes?, info }
 *   wantDigest: build the section notes first if they do not exist yet (quick actions)
 *   onStatus(label, fraction|null)
 */
export async function planContext({ settings, doc, query = '', wantDigest = false, onStatus, signal }) {
  const st = docStats(settings, doc);
  if (st.fits) return { mode: 'full', text: doc.text, info: '' };

  const key = digestKey(doc, st.provider, settings.language);
  let dg = await loadDigest(key);
  if (wantDigest && !dg?.complete) {
    dg = await buildDigest({
      doc, settings, provider: st.provider, signal, complete,
      prompts: digestPrompts(settings, doc),
      onProgress: ({ done, total, from, to }) => onStatus?.(
        done < total ? L('ctx.reading', { i: done + 1, n: total }) + (from ? ` (p.${from}${to !== from ? '–' + to : ''})` : '') : L('ctx.organizing'),
        done / total
      )
    });
  }

  let q = query;
  const remainingFor = (used) => st.budget - used;
  if (dg?.complete) {
    onStatus?.(L('ctx.fromNotes'), null);
    let notes = digestText(dg);
    if (estTokens(notes) > st.budget * 0.75) {
      onStatus?.(L('ctx.shrinking'), null);
      notes = await fitDigest(notes, Math.floor(st.budget * 0.75), complete, digestPrompts(settings, doc), signal);
    }
    const room = remainingFor(estTokens(notes));
    const ex = q && room > 1200 ? excerpt(doc, await expandQuery(q, doc, signal, onStatus), room).text : '';
    return { mode: 'digest', notes, text: ex, info: L('ctx.infoDigest', { n: dg.total }) };
  }

  q = await expandQuery(q, doc, signal, onStatus);
  const ex = excerpt(doc, q, st.budget);
  return { mode: 'excerpt', text: ex.text, info: L('ctx.infoExcerpt', { a: ex.passages, t: ex.total }) };
}

/** If the question and the paper are in different languages, add keywords in the paper's language. */
async function expandQuery(q, doc, signal, onStatus) {
  if (!q) return q;
  const docCJK = isCJKText(doc.text);
  if (isCJKText(q) === docCJK) return q;
  onStatus?.(L('ctx.searching'), null);
  try {
    const { text } = await completeLLM({ ...keywordPrompt(q, docCJK) }, { signal });
    return q + ' ' + text.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/[,，、;；\n]/g, ' ');
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    return q; // fall back to the opening of the paper + whatever matches
  }
}
