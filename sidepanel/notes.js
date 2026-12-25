import { S, L, $, SWATCH } from './state.js';
import { toPage } from './page.js';
import { docToMarkdown, downloadMarkdown } from '../lib/exportmd.js';
import { loadDigest, digestKey } from '../lib/longdoc.js';
import { resolveProvider } from '../lib/run.js';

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
  const all = await getNotes();
  const q = ($('noteFilter')?.value || '').trim().toLowerCase();
  const color = $('noteColor')?.value || '';
  const list = all.filter((h) => (!color || h.color === color) && (!q || (h.quote + ' ' + (h.comment || '')).toLowerCase().includes(q)));
  if (token !== notesToken) return;
  $('noteCount').textContent = all.length ? `(${all.length})` : '';
  const box = $('notes');
  box.textContent = '';
  if (!list.length) {
    const e = document.createElement('div');
    e.className = 'empty';
    e.textContent = L(all.length ? 'notes.noMatch' : 'notes.empty');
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
    if (h.comment) {
      const cm = document.createElement('div');
      cm.className = 'cm';
      cm.textContent = h.comment;
      body.append(cm);
    }
    const edit = document.createElement('button');
    edit.className = 'edit';
    edit.textContent = '✎';
    edit.title = L(h.comment ? 'notes.editComment' : 'notes.addComment');
    edit.setAttribute('aria-label', edit.title);
    edit.onclick = (e) => { e.stopPropagation(); editComment(row, body, h); };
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
    row.append(sw, body, edit, del);
    box.append(row);
  }
}

/** Your own comment on a highlight, edited in place; stored with the highlight and included in the Markdown export. */
function editComment(row, body, h) {
  if (body.querySelector('textarea')) return;
  body.querySelector('.cm')?.remove();
  const ta = document.createElement('textarea');
  ta.className = 'cmEdit';
  ta.rows = 3;
  ta.value = h.comment || '';
  ta.placeholder = L('notes.commentPh');
  ta.setAttribute('aria-label', L('notes.commentPh'));
  ta.onclick = (e) => e.stopPropagation();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    if (save) {
      const text = ta.value.trim();
      const list = await getNotes();
      const cur = list.find((x) => x.id === h.id);
      if (cur) {
        if (text) cur.comment = text; else delete cur.comment;
        await chrome.storage.local.set({ [hlKey()]: list });
        return; // the storage listener redraws the list
      }
    }
    renderNotes();
  };
  ta.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') finish(false);
    else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) finish(true);
  };
  ta.onblur = () => finish(true);
  body.append(ta);
  ta.focus();
}

/** Everything Noto holds for this document as one Markdown file: highlights, chat and reading notes. */
export async function exportNotes() {
  const k = S.doc?.key;
  if (!k) return;
  const hl = await getNotes();
  const chat = (await chrome.storage.local.get('chat:' + k))['chat:' + k] || [];
  const digest = await loadDigest(digestKey(S.doc, resolveProvider(S.settings), S.settings.language));
  if (!hl.length && !chat.length && !digest?.complete) return;
  downloadMarkdown(S.doc.title, docToMarkdown(S.doc, { highlights: hl, chat, digest }));
}

/** Remember that this document has something in the library (see library/library.js). */
export function rememberDoc() {
  if (!S.doc?.key) return;
  chrome.storage.local.set({ ['meta:' + S.doc.key]: { key: S.doc.key, title: S.doc.title || '', url: /^(https?|file):/.test(S.doc.key) ? S.doc.key : '', pages: S.doc.pages || 0, reader: !!S.doc.paged, updated: Date.now() } });
}
