import { getSettings, activeProvider } from '../lib/storage.js';
import { selectionJob, selectionAsk } from '../lib/prompts.js';
import { streamLLM, send } from '../lib/client.js';
import { answerView } from '../lib/answer.js';
import { planContext } from '../lib/context.js';

const L = (k, v) => globalThis.NotoI18n.t(k, v);
const $ = (id) => document.getElementById(id);
const thread = $('thread');
let settings, job, system;
let messages = [];
let cancel = null;
let lastAnswer = '';

async function toDataUrl(url) {
  const blob = await (await fetch(url)).blob();
  if (!blob.type.startsWith('image/')) throw new Error(L('pop.notImage'));
  let bmp;
  try { bmp = await createImageBitmap(blob); } catch { throw new Error(L('pop.badImage')); }
  // Re-encode: caps size and turns SVG/WebP/GIF into something every vision model accepts.
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * scale)), Math.max(1, Math.round(bmp.height * scale)));
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  const out = await c.convertToBlob({ type: 'image/png' });
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(out); });
}

/** prepare(view) may run first (e.g. finding the relevant parts of a long paper). */
function ask(prepare) {
  const box = document.createElement('div');
  thread.appendChild(box);
  const view = answerView(box);
  $('stop').hidden = false;
  let done = false;
  let stop = null;
  const ctrl = new AbortController();
  const end = () => { done = true; cancel = null; $('stop').hidden = true; view.finish(); };
  const keep = () => { if (view.text) { lastAnswer = view.text; messages.push({ role: 'assistant', content: view.text }); } };
  const fail = (msg) => {
    const err = document.createElement('div');
    err.className = 'err';
    err.textContent = msg;
    const link = document.createElement('button');
    link.className = 'btn sm';
    link.textContent = L('common.openSettings');
    link.style.marginTop = '6px';
    link.onclick = () => send({ type: 'openOptions' });
    thread.append(err, link);
  };
  cancel = () => { ctrl.abort(); stop?.(); if (!done) { end(); keep(); } };
  $('stop').onclick = () => cancel?.();
  (async () => {
    try { if (prepare) await prepare(view, ctrl.signal); } catch (e) {
      if (e.name === 'AbortError' || done) return;
      end(); box.remove(); fail(e.message); return;
    }
    if (done) return;
    view.resetWait();
    stop = streamLLM({ system, messages }, {
      onThink(t) { view.onThink(t); },
      onDelta(t) { view.onDelta(t); },
      onDone() {
        end();
        keep();
        if (!view.text.trim()) {
          view.body.innerHTML = view.thought
            ? `<p class="muted">${L('pop.thinkOnly')}</p>`
            : `<p class="muted">${L('err.empty')}</p>`;
        }
      },
      onError(e) { end(); if (!view.text) box.remove(); fail(e.message); }
    });
  })();
}

async function start() {
  thread.textContent = '';
  const p = selectionJob(settings, job);
  system = p.system;
  const first = { role: 'user', content: p.user };
  if (job.image) first.images = [job.image];
  messages = [first];
  ask();
}

async function init() {
  await globalThis.NotoI18n.ready;
  globalThis.NotoI18n.apply();
  settings = await getSettings();
  const prov = activeProvider(settings);
  $('meta').textContent = `${prov.name} · ${prov.model || L('common.noModel')}`;
  const id = decodeURIComponent(location.hash.slice(1));
  ({ job } = await send({ type: 'takeJob', id }));
  if (!job) { thread.innerHTML = `<p class="muted">${L('pop.expired')}</p>`; return; }

  const q = $('quote');
  q.hidden = false;
  if (job.action === 'explainImage') {
    try {
      if (!job.image) job.image = await toDataUrl(job.imageUrl);
    } catch (e) {
      thread.innerHTML = '';
      const err = document.createElement('div');
      err.className = 'err';
      err.textContent = L('pop.imgFail', { msg: e.message });
      thread.appendChild(err);
      q.hidden = true;
      return;
    }
    q.classList.add('img');
    const img = new Image();
    img.src = job.image;
    img.alt = L('pop.imgAlt');
    q.appendChild(img);
  } else {
    q.textContent = job.text;
  }
  if (job.action === 'ask') return startAsk();
  start();
}

const SUGGEST = () => ['pop.s1', 'pop.s2', 'pop.s3', 'pop.s4'].map((k) => L(k));

function startAsk() {
  thread.textContent = '';
  const hint = document.createElement('div');
  hint.className = 'suggest';
  for (const s of SUGGEST()) {
    const b = document.createElement('button');
    b.className = 'btn sm';
    b.textContent = s;
    b.onclick = () => submit(s);
    hint.append(b);
  }
  thread.append(hint);
  const f = $('follow');
  f.placeholder = job.doc?.text ? L('pop.askPhDoc') : L('pop.askPh');
  setTimeout(() => f.focus(), 30);
}

function submit(text) {
  if (cancel || !job) return;
  thread.querySelector('.suggest')?.remove();
  const qel = document.createElement('div');
  qel.className = 'q';
  qel.textContent = text;
  thread.appendChild(qel);
  if (job.action === 'ask' && !messages.length) {
    // Long papers: send the parts relevant to the passage and the question instead of the whole paper.
    ask(async (view, signal) => {
      if (job.doc?.text && !job.ctx) {
        job.ctx = await planContext({ settings, doc: job.doc, query: job.text + '\n' + text, signal, onStatus: (l, f) => view.setStatus(l, f) });
      }
      const p = selectionAsk(settings, job, text);
      system = p.system;
      messages = [{ role: 'user', content: p.user }];
    });
  } else {
    messages.push({ role: 'user', content: text });
    ask();
  }
  qel.scrollIntoView({ block: 'start' });
}

$('follow').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing || cancel) return;
  const text = e.target.value.trim();
  if (!text) return;
  e.target.value = '';
  submit(text);
});
thread.addEventListener('click', (e) => {
  const a = e.target.closest?.('a.quoteref, a.pageref');
  if (!a) return;
  e.preventDefault();
  let page = Number(a.dataset.page) || null;
  if (!page && a.dataset.q) {
    // Use the page the answer cited next to this quote.
    const block = a.closest('li, p, td, th, blockquote') || thread;
    const refs = [...block.querySelectorAll('a.pageref')];
    const near = refs.find((r) => a.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING) || refs[refs.length - 1];
    page = Number(near?.dataset.page) || null;
  }
  const msg = a.dataset.q ? { type: 'noto-jump', quote: a.dataset.q, page } : { type: 'noto-gotoPage', page };
  send({ type: 'relayToTab', msg }).then((r) => {
    if (a.dataset.q && !r?.ok && page) send({ type: 'relayToTab', msg: { type: 'noto-gotoPage', page } });
  });
});
$('copy').onclick = async () => {
  await navigator.clipboard.writeText(lastAnswer).catch(() => {});
  $('copy').textContent = L('common.copied');
  setTimeout(() => ($('copy').textContent = L('common.copy')), 1200);
};
// Read the latest answer aloud, highlighting the sentence being spoken.
let reading = null;
if (globalThis.NotoSpeech?.supported) {
  $('read').hidden = false;
  $('read').onclick = () => {
    if (reading && reading.state !== 'stopped') { reading.stop(); return; }
    const body = [...thread.querySelectorAll('.md')].pop();
    const items = body ? NotoSpeech.units(body) : [];
    if (!items.length) return;
    reading = NotoSpeech.play(items, { rate: settings?.ttsRate || 1, onState: (s) => { $('read').textContent = L(s === 'stopped' ? 'spk.read' : 'spk.readStop'); } });
  };
}
$('redo').onclick = () => {
  cancel?.();
  if (!job) return;
  if (job.action !== 'ask') return start();
  // Re-ask the last question.
  const lastQ = [...thread.querySelectorAll('.q')].pop()?.textContent;
  messages = [];
  thread.textContent = '';
  if (lastQ) submit(lastQ); else startAsk();
};
$('panel').onclick = () => send({ type: 'relayToTab', msg: { type: 'noto-dock', quote: job?.text || '' } });

init();
