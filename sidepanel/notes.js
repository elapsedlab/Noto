import { S, L, $, SWATCH } from './state.js';
import { toPage } from './page.js';

// ---------- notes (highlights) ----------

export const typeLabel = (h) => (h.type ? L('hl.type.' + h.type) : h.typeLabel || '');

export const hlKey = () => (S.doc?.key ? 'hl:' + S.doc.key : null);
export async function getNotes() {
  const k = hlKey();
  return k ? (await chrome.storage.local.get(k))[k] || [] : [];
}

let notesToken = 0;
export async function renderNotes() {
  const token = ++notesToken;
  const list = await getNotes();
  if (token !== notesToken) return;
  $('noteCount').textContent = list.length ? `(${list.length})` : '';
  const box = $('notes');
  box.textContent = '';
  if (!list.length) {
    const e = document.createElement('div');
    e.className = 'empty';
    e.textContent = L('notes.empty');
    box.append(e);
    return;
  }
  const sorted = [...list].sort((a, b) => (a.page || 0) - (b.page || 0) || a.created - b.created);
  for (const h of sorted) {
    const row = document.createElement('div');
    row.className = 'note';
    row.tabIndex = 0;
    const sw = document.createElement('span');
    sw.className = 'sw';
    sw.style.background = SWATCH[h.color] || SWATCH.yellow;
    const body = document.createElement('div');
    body.className = 'body';
    const qt = document.createElement('div');
    qt.className = 'qt';
    qt.textContent = h.quote;
    const mt = document.createElement('div');
    mt.className = 'mt';
    mt.textContent = [h.page ? L('notes.page', { p: h.page }) : '', typeLabel(h), h.auto ? L('notes.ai') : ''].filter(Boolean).join(' · ');
    body.append(qt, mt);
    const del = document.createElement('button');
    del.textContent = '×';
    del.title = L('common.remove');
    del.onclick = async (e) => {
      e.stopPropagation();
      await chrome.storage.local.set({ [hlKey()]: (await getNotes()).filter((x) => x.id !== h.id) });
    };
    const go = () => toPage({ type: 'noto-scrollTo', id: h.id });
    row.onclick = go;
    row.onkeydown = (e) => { if (e.key === 'Enter') go(); };
    row.append(sw, body, del);
    box.append(row);
  }
}

export async function exportNotes() {
  const list = (await getNotes()).sort((a, b) => (a.page || 0) - (b.page || 0) || a.created - b.created);
  if (!list.length) return;
  const md = [`# ${S.doc.title || L('notes.titleFallback')}`, '', S.doc.url || '', '', ...list.map((h) => `> ${h.quote.replace(/\s+/g, ' ')}\n>\n> — ${[h.page ? 'p.' + h.page : '', typeLabel(h)].filter(Boolean).join(' · ') || L('notes.hlFallback')}\n`)].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
  a.download = (S.doc.title || 'notes').replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 80) + '.md';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
