// Paragraph translation shared by web pages (content script) and the PDF reader.
// Classic script: defines globalThis.NotoTr. Model calls go through a `stream(req, handlers)` function
// supplied by the caller, so the same code works with or without direct network access.
(() => {
  if (globalThis.NotoTr) return;

  const memCache = new Map(); // shared by translator instances in this page, so toggling off/on is instant

  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36) + s.length.toString(36);
  }

  const estTokens = (s) => {
    const cjk = (s.match(/[぀-ヿ㐀-鿿가-힯]/g) || []).length;
    return Math.ceil(cjk * 1.1 + (s.length - cjk) / 3.6);
  };

  function prompt(batch, lang) {
    return {
      system: [
        `你是專業的學術翻譯。把使用者提供的每個段落翻譯成「${lang}」。`,
        '規則：',
        '1. 逐段翻譯。每段開頭保留原本的編號標記（例如 [[3]]），段落數量與順序必須和原文相同，不可合併或拆開。',
        '2. {{0}}、{{1}} 這類佔位符代表公式、程式碼或圖片，原樣保留在譯文中對應的位置。',
        '3. 模型名稱、資料集、程式名稱等專有名詞保留原文；學術術語可在第一次出現時以括號附上原文。',
        '4. 引用標記（如 [12]、(Smith et al., 2020)）保持原樣。',
        '5. 只輸出譯文，不要解釋，不要加任何其他文字。'
      ].join('\n'),
      messages: [{ role: 'user', content: batch.map((it, i) => `[[${i + 1}]]\n${it.text}`).join('\n\n') }]
    };
  }

  /** Incremental parser: calls onItem(index, text) as soon as each [[n]] block is complete. */
  function parser(onItem) {
    let buf = '';
    const emitted = new Set();
    const scan = (final) => {
      const clean = buf.replace(/<think>[\s\S]*?(<\/think>|$)/g, '');
      const marks = [...clean.matchAll(/\[\[(\d+)\]\]/g)];
      for (let k = 0; k < marks.length; k++) {
        const n = Number(marks[k][1]);
        if (emitted.has(n)) continue;
        const last = k === marks.length - 1;
        if (last && !final) break;
        const start = marks[k].index + marks[k][0].length;
        const end = last ? clean.length : marks[k + 1].index;
        const text = clean.slice(start, end).trim();
        if (!text) continue;
        emitted.add(n);
        onItem(n - 1, text);
      }
    };
    return { push(t) { buf += t; scan(false); }, end() { scan(true); return emitted; }, get raw() { return buf; } };
  }

  class Translator {
    /**
     * opts: stream, lang, cacheKey, concurrency, onItem(id, text), onError(id, message), onState()
     */
    constructor(opts) {
      Object.assign(this, { concurrency: 1, ...opts });
      this.queue = [];
      this.running = new Set();
      this.cancels = new Set();
      this.done = 0;
      this.failed = 0;
      this.stopped = false;
      this.storeKey = 'trc:' + hash(opts.cacheKey + '|' + opts.lang);
      this.cache = null;
      this.dirty = false;
    }

    async loadCache() {
      if (this.cache) return;
      if (memCache.has(this.storeKey)) { this.cache = memCache.get(this.storeKey); return; }
      try { this.cache = (await chrome.storage.local.get(this.storeKey))[this.storeKey] || {}; } catch { this.cache = {}; }
      memCache.set(this.storeKey, this.cache);
    }

    saveCache() {
      if (this.saveTimer) return;
      this.saveTimer = setTimeout(() => {
        this.saveTimer = 0;
        chrome.storage.local.set({ [this.storeKey]: this.cache }).catch(() => {});
      }, 1500);
    }

    /** items: [{ id, text }] */
    async add(items) {
      await this.loadCache();
      for (const it of items) {
        const h = hash(it.text);
        if (this.cache[h]) { this.done++; this.onItem(it.id, this.cache[h], true); continue; }
        this.queue.push({ ...it, h });
      }
      this.onState?.();
      this.pump();
    }

    get pending() { return this.queue.length + [...this.running].reduce((a, b) => a + b.length, 0); }

    pump() {
      while (!this.stopped && this.running.size < this.concurrency && this.queue.length) {
        const batch = [];
        let chars = 0;
        while (this.queue.length && batch.length < 8 && (chars < 2400 || !batch.length)) {
          const it = this.queue.shift();
          batch.push(it);
          chars += it.text.length;
        }
        this.run(batch);
      }
    }

    run(batch) {
      this.running.add(batch);
      const left = new Set(batch.map((_, i) => i));
      const p = parser((i, text) => {
        const it = batch[i];
        if (!it || !left.has(i)) return;
        left.delete(i);
        text = text.replace(/^\s*\[\[\d+\]\]\s*/, '');
        this.cache[it.h] = text;
        this.saveCache();
        this.done++;
        this.onItem(it.id, text, false);
        this.onState?.();
      });
      const req = prompt(batch, this.lang);
      const finish = (err) => {
        this.running.delete(batch);
        this.cancels.delete(cancel);
        if (!this.stopped) {
          p.end();
          for (const i of left) {
            if (err || batch.length === 1) { this.failed++; this.onError?.(batch[i].id, err || globalThis.NotoI18n.t('tr.noReply')); }
            else this.queue.unshift({ ...batch[i], retry: (batch[i].retry || 0) + 1 }); // retry missed paragraphs one by one
          }
          // Paragraphs the model skipped are retried alone, once.
          this.queue = this.queue.filter((x) => (x.retry || 0) <= 1 || (this.failed++, this.onError?.(x.id, globalThis.NotoI18n.t('tr.noReply')), false));
        }
        this.onState?.();
        this.pump();
      };
      const cancel = this.stream(
        { purpose: 'translate', system: req.system, messages: req.messages, temperature: 0.2, think: 'off', maxTokens: Math.min(8192, Math.ceil(batch.reduce((a, b) => a + estTokens(b.text), 0) * 2.2) + 400) },
        { onDelta: (t) => p.push(t), onDone: () => finish(null), onError: (e) => finish(e.message || String(e)) }
      );
      this.cancels.add(cancel);
    }

    stop() {
      if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = 0; chrome.storage.local.set({ [this.storeKey]: this.cache }).catch(() => {}); }
      this.stopped = true;
      this.queue = [];
      for (const c of this.cancels) { try { c(); } catch { /* ignore */ } }
      this.cancels.clear();
      this.running.clear();
    }
  }

  globalThis.NotoTr = { Translator, hash, prompt, parser };
})();
