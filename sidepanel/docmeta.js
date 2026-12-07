import { docStats, hasDigest } from '../lib/context.js';
import { S, L, $ } from './state.js';
import { buildNotesNow } from './chat.js';

let metaToken = 0;
export async function renderDocMeta() {
  const token = ++metaToken;
  const meta = $('docMeta');
  if (!S.doc?.text) { meta.textContent = ''; return; }
  const st = docStats(S.settings, S.doc);
  const ready = st.fits ? false : await hasDigest(S.settings, S.doc);
  if (token !== metaToken) return; // a newer refresh is already drawing
  meta.textContent = '';
  const parts = [];
  if (S.doc.pages) parts.push(L('meta.pages', { n: S.doc.pages }));
  parts.push(L('meta.tokens', { n: st.tokens.toLocaleString() }));
  meta.append(parts.join(' · '));
  if (S.doc.warning) {
    const w = document.createElement('div');
    w.className = 'warn';
    w.textContent = S.doc.warning;
    meta.append(w);
  }
  if (st.fits) return;
  const box = document.createElement('div');
  box.className = 'longmode';
  const head = document.createElement('div');
  const hb = document.createElement('b');
  hb.textContent = L('long.title');
  head.append(hb);
  head.append(L('long.over', { budget: st.budget.toLocaleString(), ctx: st.ctx.toLocaleString() }));
  const how = document.createElement('div');
  how.className = 'muted';
  how.textContent = ready
    ? L('long.ready')
    : L('long.how', { n: st.sectionCount });
  box.append(head, how);
  if (!ready) {
    const b = document.createElement('button');
    b.className = 'btn sm';
    b.textContent = L('long.build');
    b.onclick = () => buildNotesNow();
    box.append(b);
  }
  meta.append(box);
}
