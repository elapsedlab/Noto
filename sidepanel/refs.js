// References tab: the paper's reference list, where each entry is cited, and quick lookups.
import { parseReferences, citations, resolveCitation } from '../lib/refs.js';
import { refQuestion } from '../lib/prompts.js';
import { S, L, $ } from './state.js';
import { toPage } from './page.js';

let cache = { key: '', len: -1, parsed: null, cites: null };

function refsOf() {
  const doc = S.doc;
  if (!doc?.text) return null;
  if (cache.key !== doc.key || cache.len !== doc.text.length) {
    const parsed = parseReferences(doc.text);
    cache = { key: doc.key, len: doc.text.length, parsed, cites: citations(parsed) };
  }
  return cache;
}

const scholar = (e) => 'https://scholar.google.com/scholar?q=' + encodeURIComponent(e.text.replace(/^\[?\d+\]?\.?\s*/, '').slice(0, 220));

function link(href, label, title) {
  const a = document.createElement('a');
  a.className = 'btn sm';
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = label;
  if (title) a.title = title;
  return a;
}

function entryRow(e, cites) {
  const row = document.createElement('div');
  row.className = 'ref';
  row.dataset.n = e.n;
  const head = document.createElement('div');
  head.className = 'refText';
  const num = document.createElement('b');
  num.textContent = S.refStyle === 'numeric' ? `[${e.n}]` : `${e.n}.`;
  head.append(num, ' ' + e.text);
  const meta = document.createElement('div');
  meta.className = 'mt';
  const n = cites.length;
  meta.textContent = [n ? L('refs.cited', { n }) : L('refs.notCited'), e.page ? L('notes.page', { p: e.page }) : ''].filter(Boolean).join(' · ');
  const actions = document.createElement('div');
  actions.className = 'refActions';
  actions.append(link(scholar(e), 'Scholar', L('bar.scholarTip')));
  if (e.doi) actions.append(link('https://doi.org/' + e.doi, 'DOI'));
  if (e.arxiv) actions.append(link('https://arxiv.org/abs/' + e.arxiv, 'arXiv'));
  const ask = document.createElement('button');
  ask.className = 'btn sm';
  ask.textContent = L('refs.ask');
  ask.title = L('refs.askTip');
  ask.onclick = () => { S.selectTab('chat'); S.ask(refQuestion(e, cites), { label: L('refs.askLabel', { n: e.n }) }); };
  actions.append(ask);
  const where = document.createElement('div');
  where.className = 'refWhere';
  where.hidden = true;
  if (n) {
    const toggle = document.createElement('button');
    toggle.className = 'btn sm';
    toggle.textContent = L('refs.where');
    toggle.onclick = () => { where.hidden = !where.hidden; };
    actions.append(toggle);
    for (const c of cites.slice(0, 20)) {
      const b = document.createElement('button');
      b.className = 'cite';
      if (c.page) { const p = document.createElement('b'); p.textContent = 'p.' + c.page; b.append(p); }
      b.append(c.snippet);
      b.onclick = async () => {
        const quote = c.snippet.replace(/^…/, '').replace(/…$/, '').slice(60, 100);
        const r = await toPage({ type: 'noto-jump', quote, page: c.page });
        if (!r?.ok && c.page) toPage({ type: 'noto-gotoPage', page: c.page });
      };
      where.append(b);
    }
  }
  row.append(head, meta, actions, where);
  return row;
}

/** Draw the tab. `focusText` is a citation selected in the page ("[12]", "(Smith et al., 2020)"). */
export function renderRefs(focusText) {
  const box = $('refs');
  const filter = $('refFilter').value.trim().toLowerCase();
  box.textContent = '';
  const info = refsOf();
  if (!info) { $('refCount').textContent = ''; return addEmpty(box, L('refs.noDoc')); }
  const { parsed, cites } = info;
  S.refStyle = parsed.style;
  $('refCount').textContent = parsed.entries.length ? `(${parsed.entries.length})` : '';
  if (!parsed.entries.length) return addEmpty(box, L('refs.none'));
  if (parsed.startPage && S.doc.paged) {
    const go = document.createElement('button');
    go.className = 'btn sm';
    go.textContent = L('refs.gotoList', { p: parsed.startPage });
    go.onclick = () => toPage({ type: 'noto-gotoPage', page: parsed.startPage });
    box.append(go);
  }
  let wanted = new Set();
  if (focusText) {
    const hit = resolveCitation(focusText, parsed.entries);
    wanted = new Set(hit.map((e) => e.n));
    const note = document.createElement('div');
    note.className = 'refNote';
    note.textContent = hit.length ? L('refs.found', { c: focusText }) : L('refs.notFound', { c: focusText });
    box.append(note);
  }
  const order = wanted.size ? [...parsed.entries].sort((a, b) => (wanted.has(b.n) ? 1 : 0) - (wanted.has(a.n) ? 1 : 0) || a.n - b.n) : parsed.entries;
  let shown = 0;
  for (const e of order) {
    if (filter && !e.text.toLowerCase().includes(filter)) continue;
    const row = entryRow(e, cites.get(e.n) || []);
    if (wanted.has(e.n)) { row.classList.add('focus'); row.querySelector('.refWhere')?.removeAttribute('hidden'); }
    box.append(row);
    shown++;
  }
  if (!shown) addEmpty(box, L('refs.noMatch'));
  box.querySelector('.focus')?.scrollIntoView({ block: 'nearest' });
}

function addEmpty(box, text) {
  const e = document.createElement('div');
  e.className = 'empty';
  e.textContent = text;
  box.append(e);
}
