// One streaming answer: wait timer → (live reasoning) → rendered markdown.
import { liveRenderer } from './markdown.js';

const L = (k, v) => globalThis.NotoI18n.t(k, v);

export function answerView(container) {
  const status = document.createElement('div');
  status.className = 'status';
  const label = document.createElement('span');
  const bar = document.createElement('span');
  bar.className = 'bar';
  const fill = document.createElement('i');
  bar.append(fill);
  bar.hidden = true;
  status.append(label, bar);

  const think = document.createElement('details');
  think.className = 'think';
  think.hidden = true;
  const sum = document.createElement('summary');
  const thinkBody = document.createElement('div');
  thinkBody.className = 'thinkText';
  think.append(sum, thinkBody);

  const body = document.createElement('div');
  body.className = 'md cursor';
  container.append(status, think, body);
  const live = liveRenderer(body);

  const t0 = Date.now();
  let phase = 'wait';
  let custom = null;
  let thinkStart = 0, thinkEnd = 0, thought = '', raf = 0, limit = false;
  const secs = (a, b = Date.now()) => Math.max(0, Math.round((b - a) / 1000));

  function tick() {
    if (phase === 'wait') {
      if (custom) { label.textContent = custom; return; }
      const n = secs(t0);
      label.textContent = L('ans.wait', { n }) + (n >= 15 ? L('ans.waitLong') : '');
    } else if (phase === 'think') {
      sum.textContent = L('ans.thinking', { s: secs(thinkStart), n: thought.length.toLocaleString() });
    }
  }
  const timer = setInterval(tick, 1000);
  tick();

  return {
    body,
    live,
    get text() { return live.text; },
    get thought() { return thought; },
    get hitLimit() { return limit; },
    /** Progress for multi-step work (reading a long paper). fraction: 0–1 or null. */
    setStatus(text, fraction = null) {
      custom = text;
      if (phase !== 'wait') return;
      label.textContent = text;
      bar.hidden = fraction == null;
      if (fraction != null) fill.style.width = Math.round(fraction * 100) + '%';
    },
    resetWait() { custom = null; bar.hidden = true; tick(); },
    onThink(t) {
      if (phase === 'wait') { phase = 'think'; thinkStart = Date.now(); status.hidden = true; think.hidden = false; }
      thought += t;
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; thinkBody.textContent = thought; if (think.open) thinkBody.scrollTop = thinkBody.scrollHeight; tick(); });
    },
    onDelta(t) {
      if (phase !== 'text') {
        if (phase === 'think') { thinkEnd = Date.now(); sum.textContent = L('ans.thought', { s: secs(thinkStart, thinkEnd) }); }
        phase = 'text';
        status.hidden = true;
      }
      live.push(t);
    },
    onLimit() { limit = true; },
    finish() {
      clearInterval(timer);
      if (raf) cancelAnimationFrame(raf);
      thinkBody.textContent = thought;
      status.hidden = true;
      body.classList.remove('cursor');
      if (phase === 'think') sum.textContent = L('ans.thought', { s: secs(thinkStart) });
      live.flush();
    }
  };
}
