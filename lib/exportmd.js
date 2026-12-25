// Markdown export of everything Noto holds for one document: highlights, questions and answers, reading notes.
// Plain .md only: no third-party integrations.

import { digestText } from './longdoc.js';

const L = (k, v) => globalThis.NotoI18n.t(k, v);
const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const typeLabel = (h) => (h.type ? L('hl.type.' + h.type) : h.typeLabel || '');

/** Highlights sorted by page, then by when they were made. */
export const sortHighlights = (list) => [...list].sort((a, b) => (a.page || 0) - (b.page || 0) || (a.created || 0) - (b.created || 0));

function userLine(m) {
  if (m.action) return L('qa.' + m.action);
  return m.label || m.text || m.content || '';
}

/**
 * doc: { key, title, url }, data: { highlights, chat, digest } → Markdown text.
 * `sections` picks parts: { highlights, chat, notes } (all on by default).
 */
export function docToMarkdown(doc, data, sections = {}) {
  const want = { highlights: true, chat: true, notes: true, ...sections };
  const out = [`# ${doc.title || L('notes.titleFallback')}`, ''];
  if (/^https?:|^file:/.test(doc.url || '')) out.push(doc.url, '');
  out.push(L('exp.by', { date: new Date().toLocaleDateString() }), '');

  const hl = sortHighlights(data.highlights || []);
  if (want.highlights && hl.length) {
    out.push(`## ${L('exp.highlights')}`, '');
    for (const h of hl) {
      const where = [h.page ? 'p.' + h.page : '', typeLabel(h)].filter(Boolean).join(' · ') || L('notes.hlFallback');
      out.push(`> ${oneLine(h.quote)}`, '>', `> — ${where}`, '');
      if (h.comment) out.push(String(h.comment).trim(), '');
    }
  }

  const chat = (data.chat || []).filter((m) => m.role === 'user' || m.role === 'assistant');
  if (want.chat && chat.length) {
    out.push(`## ${L('exp.chat')}`, '');
    for (const m of chat) {
      if (m.role === 'user') {
        out.push(`**${L('exp.question')}** ${oneLine(userLine(m))}`);
        if (m.quote) out.push('', `> ${oneLine(m.quote)}`);
        out.push('');
      } else {
        out.push(String(m.content || '').trim(), '');
      }
    }
  }

  if (want.notes && data.digest?.complete) {
    out.push(`## ${L('exp.notes')}`, '', digestText(data.digest).replace(/^### /gm, '### '), '');
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export function safeFileName(title) {
  return (title || 'notes').replace(/[\\/:*?"<>|\n\r]+/g, ' ').trim().slice(0, 80) || 'notes';
}

/** Save text as a .md file (works in any extension page). */
export function downloadMarkdown(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
  a.download = safeFileName(name) + '.md';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
