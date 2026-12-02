// Small, safe Markdown renderer with LaTeX (KaTeX is loaded as a classic script before this module).
// All model output is HTML-escaped before any tag is produced.

const L = (k, v) => globalThis.NotoI18n.t(k, v);
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function math(tex, display) {
  try {
    if (globalThis.katex) return globalThis.katex.renderToString(tex.trim(), { displayMode: display, throwOnError: false, strict: 'ignore', output: 'html' });
  } catch { /* fall through */ }
  return `<code>${esc(tex)}</code>`;
}

function stripThink(s) {
  // Reasoning models may emit <think>…</think>; hide it (also while still streaming).
  return s.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/<think>[\s\S]*$/, '');
}

const QUOTES = /「([^「」\n]{4,260})」|『([^『』\n]{4,260})』|“([^“”\n]{8,320})”|&quot;([^\n]{12,320}?)&quot;/g;
const OPEN = { '「': '」', '『': '』', '“': '”', '&': '&quot;' };

const pageLink = (n, text) => `<a class="pageref" data-page="${n}" title="${esc(L('md.gotoPage', { n }))}">${text}</a>`;

function pagerefs(s) {
  return s
    // 第 44 頁 (before the bracket pass, whose output must not be rescanned)
    .replace(/第\s?(\d{1,4})\s?頁/g, (m, n) => pageLink(n, m))
    // [p.44]  (p.44)  （p. 44, 49）  [pp. 3-5]  ［p.7］
    .replace(/([\[［(（])([^\[\]［］()（）<>\n]{0,30}?\bpp?\.\s?\d[^\[\]［］()（）<>\n]{0,30}?)([\]］)）])/g, (all, o, inner, c) =>
      o + inner.replace(/(pp?\.\s?|[-–~～,，、]\s?)(\d{1,4})/g, (m, pre, n) => (pre[0] === 'p' ? pageLink(n, pre + n) : pre + pageLink(n, n))) + c);
}

function quoterefs(s) {
  return s.replace(QUOTES, (all, a, b, c, d) => {
    const t = a ?? b ?? c ?? d;
    if (t.includes('<a ')) return all;
    const q = t.replace(/\*\*|__/g, '').replace(/\u0000\d+\u0000/g, ' ').trim();
    if (q.length < 4) return all;
    const open = all.startsWith('&quot;') ? '&quot;' : all[0];
    return `<a class="quoteref" data-q="${q}" title="${esc(L('jump.source'))}">${open}${t}${OPEN[open[0]]}</a>`;
  });
}

function inline(s) {
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  s = quoterefs(pagerefs(s));
  return s
    .replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?!\w)/g, '$1<em>$2</em>');
}

function splitRow(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

export function renderMarkdown(source) {
  let src = stripThink(String(source || '')).replace(/\r\n/g, '\n');
  const stash = [];
  const put = (html) => `\u0000${stash.push(html) - 1}\u0000`;

  src = src.replace(/```[^\n]*\n([\s\S]*?)(?:```|$)/g, (_, code) => put(`<pre><code>${esc(code.replace(/\n$/, ''))}</code></pre>`));
  src = src.replace(/\$\$([\s\S]+?)\$\$/g, (_, m) => put(math(m, true)));
  src = src.replace(/\\\[([\s\S]+?)\\\]/g, (_, m) => put(math(m, true)));
  src = src.replace(/\\\(([\s\S]+?)\\\)/g, (_, m) => put(math(m, false)));
  src = src.replace(/(^|[^\\$\w])\$(?!\s)([^$\n]+?)\$(?!\d)/g, (all, pre, m) => (/\s$/.test(m) ? all : pre + put(math(m, false))));
  src = src.replace(/`([^`\n]+)`/g, (_, c) => put(`<code>${esc(c)}</code>`));
  src = esc(src);

  const lines = src.split('\n');
  const out = [];
  let para = [];
  const lists = []; // stack of { tag, indent }
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join('<br>'))}</p>`); para = []; } };
  const closeLists = (toIndent = -1) => { while (lists.length && lists[lists.length - 1].indent > toIndent) out.push(`</li></${lists.pop().tag}>`); };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const li = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (li) {
      flushPara();
      const indent = li[1].length;
      const tag = /\d/.test(li[2]) ? 'ol' : 'ul';
      closeLists(indent);
      const top = lists[lists.length - 1];
      if (top && top.indent === indent && top.tag === tag) out.push('</li><li>');
      else {
        if (top && top.indent === indent) out.push(`</li></${lists.pop().tag}>`);
        lists.push({ tag, indent });
        out.push(`<${tag}><li>`);
      }
      out.push(inline(li[3]));
      continue;
    }
    if (!line.trim()) { flushPara(); closeLists(); continue; }
    if (lists.length && /^\s{2,}\S/.test(line)) { out.push('<br>' + inline(line.trim())); continue; }
    closeLists();

    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) { flushPara(); const n = Math.min(h[1].length + 1, 5); out.push(`<h${n}>${inline(h[2])}</h${n}>`); continue; }
    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) { flushPara(); out.push('<hr>'); continue; }
    if (/^&gt;\s?/.test(line)) {
      flushPara();
      const q = [];
      while (i < lines.length && /^&gt;\s?/.test(lines[i])) q.push(lines[i++].replace(/^&gt;\s?/, ''));
      i--;
      out.push(`<blockquote>${inline(q.join('<br>'))}</blockquote>`);
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      flushPara();
      const head = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(splitRow(lines[i++]));
      i--;
      out.push('<div class="tbl"><table><thead><tr>' + head.map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>' +
        rows.map((r) => '<tr>' + r.map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table></div>');
      continue;
    }
    para.push(line);
  }
  flushPara();
  closeLists();
  return out.join('\n').replace(/\u0000(\d+)\u0000/g, (_, n) => stash[+n]);
}

/** Throttled streaming renderer bound to an element. */
export function liveRenderer(el) {
  let text = '';
  let raf = 0;
  const paint = () => { raf = 0; el.innerHTML = renderMarkdown(text); };
  return {
    push(delta) { text += delta; if (!raf) raf = requestAnimationFrame(paint); },
    set(t) { text = t; paint(); },
    get text() { return text; },
    flush() { if (raf) cancelAnimationFrame(raf); paint(); }
  };
}
