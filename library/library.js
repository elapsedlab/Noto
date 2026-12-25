// Library: every paper or page you have highlighted, asked about or summarized, searchable across papers.
// Data is read straight from chrome.storage.local (meta:, hl:, chat:, digest: keys); nothing leaves the browser.
import { renderMarkdown } from '../lib/markdown.js';
import { docToMarkdown, downloadMarkdown, sortHighlights } from '../lib/exportmd.js';
import { digestText } from '../lib/longdoc.js';

const L = (k, v) => globalThis.NotoI18n.t(k, v);
const $ = (id) => document.getElementById(id);
const VIEWER = chrome.runtime.getURL('viewer/viewer.html');
const SWATCH = { yellow: '#f2c200', green: '#34d399', blue: '#60a5fa', pink: '#f472b6' };

let docs = [];       // [{ key, title, url, reader, updated, hl: [], chat: [], digest }]
let selected = null; // key

// ---------- loading ----------

function buildDocs(all) {
  const map = new Map();
  const get = (key) => {
    if (!map.has(key)) map.set(key, { key, title: '', url: '', reader: false, updated: 0, hl: [], chat: [], digest: null });
    return map.get(key);
  };
  for (const [k, v] of Object.entries(all)) {
    if (k.startsWith('meta:') && v) Object.assign(get(k.slice(5)), { title: v.title || '', url: v.url || '', reader: !!v.reader, updated: v.updated || 0, pages: v.pages || 0 });
    else if (k.startsWith('hl:') && Array.isArray(v) && v.length) get(k.slice(3)).hl = sortHighlights(v);
    else if (k.startsWith('chat:') && Array.isArray(v) && v.length) get(k.slice(5)).chat = v;
    else if (k.startsWith('digest:') && v?.docKey && v.complete) {
      const d = get(v.docKey);
      if (!d.digest || (v.at || 0) > (d.digest.at || 0)) d.digest = v;
      if (!d.title && v.title) d.title = v.title;
    }
  }
  const out = [];
  for (const d of map.values()) {
    if (!d.hl.length && !d.chat.length && !d.digest) continue; // only documents with something to show
    if (!d.title) d.title = d.key.startsWith('local:') ? d.key.slice(6).replace(/:\d+$/, '') : d.key;
    if (!d.updated) d.updated = Math.max(0, ...d.hl.map((h) => h.created || 0));
    out.push(d);
  }
  return out;
}

async function load() {
  docs = buildDocs(await chrome.storage.local.get(null));
  render();
}

// ---------- search ----------

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const terms = (q) => q.toLowerCase().split(/\s+/).filter(Boolean);

function snippet(text, ts) {
  const flat = String(text).replace(/\s+/g, ' ');
  const low = flat.toLowerCase();
  let at = -1;
  for (const t of ts) { const i = low.indexOf(t); if (i >= 0 && (at < 0 || i < at)) at = i; }
  if (at < 0) return null;
  const from = Math.max(0, at - 50), to = Math.min(flat.length, at + 110);
  let html = esc(flat.slice(from, to));
  for (const t of ts) html = html.replace(new RegExp(esc(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), (m) => `<mark>${m}</mark>`);
  return (from > 0 ? '…' : '') + html + (to < flat.length ? '…' : '');
}

/** Documents matching every term somewhere (title, highlights, chat, notes), each with up to 3 snippets. */
function search(list, q) {
  const ts = terms(q);
  if (!ts.length) return list.map((d) => ({ d, snips: [] }));
  const out = [];
  for (const d of list) {
    const fields = [
      ['lib.inTitle', d.title + ' ' + d.url],
      ...d.hl.map((h) => ['lib.inHl', h.quote]),
      ...d.chat.map((m) => [m.role === 'user' ? 'lib.inQuestion' : 'lib.inAnswer', m.role === 'user' ? (m.label || m.text || m.content || '') : m.content]),
      ...(d.digest ? [['lib.inNotes', digestText(d.digest)]] : [])
    ];
    const haystack = fields.map((f) => f[1]).join('\n').toLowerCase();
    if (!ts.every((t) => haystack.includes(t))) continue;
    const snips = [];
    for (const [kind, text] of fields) {
      if (snips.length >= 3) break;
      const s = snippet(text, ts);
      if (s) snips.push({ kind, html: s });
    }
    out.push({ d, snips });
  }
  return out;
}

// ---------- rendering ----------

function sortList(rows) {
  const by = $('sort').value;
  return rows.sort((a, b) => (by === 'title' ? a.d.title.localeCompare(b.d.title) : by === 'hl' ? b.d.hl.length - a.d.hl.length : b.d.updated - a.d.updated));
}

function openUrl(d) {
  if (!d.url) return '';
  return d.reader ? `${VIEWER}?file=${encodeURIComponent(d.url)}` : d.url;
}

function render() {
  const rows = sortList(search(docs, $('q').value));
  const box = $('list');
  box.textContent = '';
  if (!rows.length) {
    const e = document.createElement('div');
    e.className = 'empty';
    e.textContent = docs.length ? L('lib.noMatch') : L('lib.empty');
    box.append(e);
  }
  for (const { d, snips } of rows) {
    const el = document.createElement('div');
    el.className = 'doc';
    el.setAttribute('role', 'listitem');
    el.tabIndex = 0;
    el.setAttribute('aria-current', String(d.key === selected));
    const t = document.createElement('div');
    t.className = 't';
    t.textContent = d.title;
    const m = document.createElement('div');
    m.className = 'm';
    m.textContent = [L('lib.counts', { h: d.hl.length, q: d.chat.filter((x) => x.role === 'user').length }), d.digest ? L('lib.hasNotes') : '', d.updated ? new Date(d.updated).toLocaleDateString() : ''].filter(Boolean).join(' · ');
    el.append(t, m);
    for (const s of snips) {
      const p = document.createElement('div');
      p.className = 'snip';
      const b = document.createElement('b');
      b.textContent = L(s.kind);
      const span = document.createElement('span');
      span.innerHTML = s.html; // escaped in snippet(); only <mark> is added
      p.append(b, span);
      el.append(p);
    }
    const pick = () => { selected = d.key; render(); };
    el.onclick = pick;
    el.onkeydown = (e) => { if (e.key === 'Enter') pick(); };
    box.append(el);
  }
  renderDetail(docs.find((d) => d.key === selected));
}

function renderDetail(d) {
  const box = $('detail');
  box.textContent = '';
  if (!d) {
    const e = document.createElement('div');
    e.className = 'empty';
    e.textContent = L('lib.pick');
    box.append(e);
    return;
  }
  const h = document.createElement('h2');
  h.textContent = d.title;
  const u = document.createElement('div');
  u.className = 'url';
  u.textContent = d.url || '';
  const actions = document.createElement('div');
  actions.className = 'actions';
  const link = openUrl(d);
  if (link) {
    const open = document.createElement('a');
    open.className = 'btn primary';
    open.href = link;
    open.target = '_blank';
    open.rel = 'noopener';
    open.textContent = L('lib.open');
    actions.append(open);
  }
  const exp = document.createElement('button');
  exp.className = 'btn';
  exp.textContent = L('lib.exportMd');
  exp.onclick = () => downloadMarkdown(d.title, docToMarkdown(d, d.digest ? { highlights: d.hl, chat: d.chat, digest: d.digest } : { highlights: d.hl, chat: d.chat }));
  const del = document.createElement('button');
  del.className = 'btn ghost';
  del.textContent = L('lib.delete');
  del.onclick = async () => {
    if (!confirm(L('lib.deleteConfirm', { title: d.title }))) return;
    const all = await chrome.storage.local.get(null);
    const drop = ['meta:' + d.key, 'hl:' + d.key, 'chat:' + d.key, 'pos:' + d.key, ...Object.entries(all).filter(([k, v]) => k.startsWith('digest:') && v?.docKey === d.key).map(([k]) => k)];
    await chrome.storage.local.remove(drop);
    selected = null;
    load();
  };
  actions.append(exp, del);
  box.append(h, u, actions);

  if (d.hl.length) {
    const t = document.createElement('h3');
    t.textContent = L('exp.highlights') + ` (${d.hl.length})`;
    box.append(t);
    for (const x of d.hl) {
      const row = document.createElement('div');
      row.className = 'hl';
      const sw = document.createElement('span');
      sw.className = 'sw';
      sw.style.background = SWATCH[x.color] || SWATCH.yellow;
      const body = document.createElement('div');
      const q = document.createElement('div');
      q.className = 'q';
      q.textContent = x.quote;
      const mt = document.createElement('div');
      mt.className = 'mt';
      mt.textContent = [x.page ? L('notes.page', { p: x.page }) : '', x.type ? L('hl.type.' + x.type) : '', x.auto ? L('notes.ai') : ''].filter(Boolean).join(' · ');
      body.append(q, mt);
      row.append(sw, body);
      box.append(row);
    }
  }
  if (d.chat.length) {
    const t = document.createElement('h3');
    t.textContent = L('exp.chat');
    box.append(t);
    for (const m of d.chat) {
      if (m.role === 'user') {
        const q = document.createElement('div');
        q.className = 'q-user';
        q.textContent = m.action ? L('qa.' + m.action) : m.label || m.text || m.content || '';
        box.append(q);
      } else if (m.role === 'assistant') {
        const a = document.createElement('div');
        a.className = 'a md';
        a.innerHTML = renderMarkdown(m.content); // renderMarkdown escapes the model's text
        box.append(a);
      }
    }
  }
  if (d.digest) {
    const t = document.createElement('h3');
    t.textContent = L('exp.notes');
    const n = document.createElement('div');
    n.className = 'md';
    n.innerHTML = renderMarkdown(digestText(d.digest));
    box.append(t, n);
  }
}

async function exportAll() {
  const parts = docs.map((d) => docToMarkdown(d, { highlights: d.hl, chat: d.chat, digest: d.digest }));
  if (parts.length) downloadMarkdown('Noto library', parts.join('\n---\n\n'));
}

async function init() {
  await globalThis.NotoI18n.ready;
  globalThis.NotoI18n.apply();
  document.title = L('lib.docTitle');
  $('q').oninput = render;
  $('sort').onchange = render;
  $('exportAll').onclick = exportAll;
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && Object.keys(ch).some((k) => /^(meta|hl|chat|digest):/.test(k))) load(); });
  await load();
}

init();
