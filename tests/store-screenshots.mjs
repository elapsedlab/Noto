// Chrome Web Store screenshots (1280×800): loads the extension against a scripted mock model and a demo paper.
//   cd tests && npm run screenshots              → ../store/screenshots/en/*.png and ../store/screenshots/zh-TW/*.png
// The demo paper (fixtures/demo/demo.html) and every answer below are written for the screenshots; nothing is real.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { launch, EXT, out } from './lib/env.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DEMO = path.join(EXT, 'tests/fixtures/demo');
const SHOTS = path.join(EXT, 'store/screenshots');
const MODEL_PORT = 31435, WEB_PORT = 38090;

// ---------- scripted answers ----------
const Q = {
  skim: 'We present SkimDive, a two-stage reader that first skims a document to build compact section notes',
  router: 'a router compares the question against these notes and requests full passages only when the notes are not enough',
  em: 'SkimDive reaches 71.3% exact match on LongQA-Dev',
  ablate: 'paraphrased notes lose 6.4 points',
  bm25: 'we score each section with BM25 over its notes',
  scan: 'Scanned documents without a text layer cannot be skimmed'
};
const ANSWERS = {
  en: {
    explain: `**In one line:** instead of reading everything, the model first writes short notes per section and only opens full passages when those notes can't answer the question.

**Key ideas**
- **Skim pass**: a cheap first read that produces one note per section, keeping page numbers and *verbatim* quotes so later answers can cite them.
- **Router**: at question time 「${Q.router}」. This makes the reading budget adaptive rather than a fixed top-$k$.

**Why it matters:** fixed chunk retrieval misses evidence spread across sections; notes give the router a map of the whole document for a fraction of the tokens.`,
    summary: `## Research question
How can a model answer questions about documents longer than its context window without reading everything every time?

## Method
「${Q.skim}」. For each question, 「${Q.bm25}」 and expands the best sections; the budget is $B = \\alpha \\cdot C$ with $\\alpha = 0.6$.

## Results
| Setting | Input tokens | Exact match |
|---|---|---|
| Full context | 38k | 71.9% |
| SkimDive | 9k | 71.3% |

「${Q.em}」, using 4.2× fewer tokens.

## Remember
1. Notes first, full text only when needed.
2. Verbatim quotes matter: 「${Q.ablate}」.
3. 「${Q.scan}」.`,
    figure: `**What it shows:** a bar chart comparing three ways of reading LongQA-Dev. Bar height is the number of input tokens per question; labels add exact-match accuracy.

| Method | Tokens | Exact match |
|---|---|---|
| Full context | 38k | 71.9% |
| Top-k chunks | 8k | 63.5% |
| SkimDive | 9k | 71.3% |

**Takeaway:** SkimDive costs about the same as plain top-k retrieval but keeps almost all of the full-context accuracy (−0.6 points instead of −8.4).

**Role in the paper:** this is the main evidence for the claim that adaptive reading budgets match full-context accuracy at a fraction of the cost.`
  },
  zh: {
    explain: `**一句話：** 模型不再每次都讀完整份文件，而是先為每一節寫下簡短筆記，只有在筆記答不出問題時才回頭讀完整段落。

**關鍵概念**
- **略讀（skim pass）**：成本很低的第一輪閱讀，每一節產生一則筆記，保留頁碼與**逐字引文**，之後的回答才能引用。
- **路由器（router）**：提問時，「${Q.router}」。所以閱讀量會隨問題調整，而不是固定取 top-$k$ 段。

**為什麼重要：** 固定段數的檢索容易漏掉分散在不同章節的證據；筆記讓路由器用很少的 token 就掌握整份文件的全貌。`,
    summary: `## 研究問題
文件比模型的上下文還長時，要怎麼回答問題，又不必每次都讀完全文？

## 方法
「${Q.skim}」。每個問題會先「${Q.bm25}」，再展開最相關的幾節；閱讀預算為 $B = \\alpha \\cdot C$，$\\alpha = 0.6$。

## 主要結果
| 設定 | 輸入 tokens | Exact match |
|---|---|---|
| 完整上下文 | 38k | 71.9% |
| SkimDive | 9k | 71.3% |

「${Q.em}」，輸入 token 少了 4.2 倍。

## 讀完應該記住的事
1. 先讀筆記，需要時才讀全文。
2. 逐字引文很關鍵：「${Q.ablate}」。
3. 限制：「${Q.scan}」。`,
    figure: `**圖在呈現什麼：** 比較三種閱讀方式在 LongQA-Dev 上的表現。長條高度是每個問題的輸入 token 數，標籤另外標出 exact match 準確率。

| 方法 | Tokens | Exact match |
|---|---|---|
| 完整上下文 | 38k | 71.9% |
| Top-k 段落 | 8k | 63.5% |
| SkimDive | 9k | 71.3% |

**重點：** SkimDive 的成本和一般 top-k 檢索差不多，卻幾乎保住完整上下文的準確率（只差 0.6 分，而不是 8.4 分）。

**在論文中的角色：** 這張圖是「自適應閱讀預算能以一小部分成本達到完整上下文準確率」這個主張的主要證據。`
  }
};
const TR = [
  ['Demo Paper Archive', '示範論文庫'],
  ['Skim, Then Dive', '先略讀，再深入：長文件問答的自適應閱讀預算'],
  ['A. Lin, M. Okafor', 'A. Lin、M. Okafor 與 J. Weber · 示範閱讀系統研究所'],
  ['Large language models can answer', '大型語言模型可以回答長文件的問題，但每次請求都送入全文既慢又貴。我們提出 SkimDive，一個兩階段的閱讀器：先略讀文件、建立精簡的分節筆記，再只深入問題需要的段落。在三個長文件基準上，SkimDive 的準確率與完整上下文相當，輸入 token 卻少了 4.2 倍。'],
  ['1. Introduction', '1. 緒論'],
  ['Researchers increasingly rely', '研究人員越來越常用語言模型閱讀超出上下文長度的論文、報告與手冊。常見的做法是檢索固定數量的段落，但這常會漏掉分散在不同章節的證據。'],
  ['Our key idea', '我們的核心想法是讓模型自己決定要讀多少。低成本的略讀會為每一節寫一則簡短筆記，附上頁碼與逐字引文。提問時，路由器比對問題與筆記，只有在筆記不夠時才調出完整段落。'],
  ['2. Method', '2. 方法'],
  ['Given a document split', '文件切成數節後，略讀階段為每一節產生一則筆記。對每個問題，我們以 BM25 比對各節筆記並評分，再把前 k 節展開成全文。答案由筆記加上展開的段落生成，每個論點都必須引用逐字原文。'],
  ['The reading budget', '閱讀預算為 {{0}}，其中 C 是模型的上下文長度，α = 0.6 為答案保留空間。整份文件放得進 B 時，SkimDive 就直接讀完全文。'],
  ['3. Results', '3. 實驗結果'],
  ['SkimDive reaches 71.3%', 'SkimDive 在 LongQA-Dev 上達到 71.3% exact match，完整上下文為 71.9%，而每題的輸入 token 從 38k 降到 9k。消融實驗顯示筆記中的逐字引文非常關鍵：改寫過的筆記會掉 6.4 分。'],
  ['Figure 1', '圖 1：LongQA-Dev 上每題的輸入 token 數與 exact match。'],
  ['4. Limitations', '4. 限制'],
  ['Scanned documents', '沒有文字層的掃描文件無法略讀；非常小的模型有時會改寫引文，導致引用連結失效。略讀也會在第一次開啟文件時增加一次性的成本。'],
  ['This is a demo document', '這是為 Noto 商店截圖撰寫的示範文件。SkimDive、LongQA-Dev、作者與所有數字皆為虛構。']
];
const translate = (src) => {
  const hit = TR.find(([k]) => src.includes(k));
  const ph = (src.match(/\{\{\d+\}\}/g) || []);
  let t = hit ? hit[1] : '（譯文）';
  for (const p of ph) if (!t.includes(p)) t += ' ' + p;
  return t;
};
const lastUser = (b) => [...(b.messages || [])].reverse().find((m) => m.role === 'user')?.content || '';
const sysOf = (b) => (b.messages || []).find((m) => m.role === 'system')?.content || '';
function reply(body) {
  const sys = sysOf(body), user = lastUser(body);
  const A = sys.includes('「English」') ? ANSWERS.en : ANSWERS.zh;
  if (sys.includes('學術翻譯') && /\[\[\d+\]\]/.test(user)) {
    const blocks = user.split(/\[\[(\d+)\]\]\n/).slice(1);
    const outp = [];
    for (let i = 0; i < blocks.length; i += 2) outp.push(`[[${blocks[i]}]]\n${translate(blocks[i + 1].trim())}`);
    return outp.join('\n\n');
  }
  if (sys.includes('學術翻譯')) return translate(user);
  if (user.includes('請解說這張')) return A.figure;
  if (user.includes('請解釋下面這段')) return A.explain;
  return A.summary;
}

// ---------- servers ----------
const read = (req) => new Promise((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => r(b)); });
const modelServer = http.createServer(async (req, res) => {
  if (req.url === '/api/tags') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ models: [{ name: 'qwen3:14b' }, { name: 'gemma3:12b' }] })); }
  if (req.url === '/api/show') { await read(req); res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ model_info: { 'qwen3.context_length': 40960 } })); }
  if (req.url === '/api/chat') {
    const body = JSON.parse(await read(req));
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    res.write(JSON.stringify({ message: { role: 'assistant', content: reply(body) }, done: false }) + '\n');
    return res.end(JSON.stringify({ done: true }) + '\n');
  }
  res.writeHead(404); res.end();
}).listen(MODEL_PORT, '127.0.0.1');
const webServer = http.createServer((req, res) => {
  const name = path.basename(new URL(req.url, 'http://x').pathname) || 'demo.html';
  const f = [path.join(DEMO, name), out(name)].find((p) => fs.existsSync(p));
  if (!f) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': f.endsWith('.pdf') ? 'application/pdf' : 'text/html; charset=utf-8' });
  fs.createReadStream(f).pipe(res);
}).listen(WEB_PORT, '127.0.0.1');
const URL_HTML = `http://127.0.0.1:${WEB_PORT}/demo.html`;
const URL_PDF = `http://127.0.0.1:${WEB_PORT}/demo.pdf`;

async function until(pg, fn, ms = 15000, ...args) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { if (await pg.evaluate(fn, ...args)) return true; } catch { /* navigating */ } await sleep(100); }
  throw new Error('timed out: ' + fn.toString().slice(0, 80));
}

async function shoot(lang) {
  const zh = lang === 'zh-TW';
  const dir = path.join(SHOTS, lang);
  fs.mkdirSync(dir, { recursive: true });
  const browser = await launch([zh ? '--lang=zh-TW' : '--lang=en-US']);
  const errors = [];
  const watch = (p, name) => p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  const sw = await browser.waitForTarget((t) => t.type() === 'service_worker', { timeout: 15000 });
  const E = `chrome-extension://${new URL(sw.url()).host}/`;
  await sleep(800);

  { const p = await browser.newPage(); await p.goto(URL_HTML); await p.pdf({ path: out('demo.pdf'), format: 'A4', printBackground: true }); await p.close(); }

  const opt = await browser.newPage(); watch(opt, 'options');
  await opt.setViewport({ width: 1280, height: 800 });
  await opt.goto(E + 'options/options.html');
  await opt.waitForSelector('.card');
  await opt.evaluate(async ({ port, zh }) => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...(settings || {}),
      providers: [
        { id: 'ollama', name: 'Ollama', type: 'ollama', baseUrl: `http://127.0.0.1:${port}`, apiKey: '', model: 'qwen3:14b', headers: '', numCtx: 32768, think: 'off', fixOrigin: true },
        { id: 'openai', name: 'OpenAI', type: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: '', model: '', headers: '' },
        { id: 'claude', name: 'Claude', type: 'anthropic', baseUrl: 'https://api.anthropic.com', apiKey: '', model: '', headers: '' }
      ],
      activeProviderId: 'ollama', uiLang: zh ? 'zh-TW' : 'en', language: zh ? '繁體中文' : 'English', translateLang: '繁體中文', pdfOpenMode: 'button', fabMode: 'articles' } });
  }, { port: MODEL_PORT, zh });
  await sleep(500);

  const page = await browser.newPage(); watch(page, 'article');
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(URL_HTML);
  await sleep(800);
  const root = (sel) => page.evaluate((sel) => !!document.querySelector('#noto-root')?.shadowRoot?.querySelector(sel), sel);
  const tabId = await opt.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0].id, URL_HTML);

  // 1. Explain a selection
  await page.evaluate(() => {
    const p = [...document.querySelectorAll('article p')].find((x) => x.textContent.startsWith('Our key idea'));
    p.scrollIntoView({ block: 'start' }); scrollBy(0, -150);
    const t = p.firstChild, s = t.data.indexOf('At question time'), r = document.createRange();
    r.setStart(t, s); r.setEnd(t, t.data.length);
    getSelection().removeAllRanges(); getSelection().addRange(r);
    const b = r.getBoundingClientRect();
    p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: b.left + 5, clientY: b.top + 5 }));
  });
  await until(page, () => document.querySelector('#noto-root')?.shadowRoot?.querySelector('.bar.on'));
  await page.evaluate((label) => [...document.querySelector('#noto-root').shadowRoot.querySelectorAll('.bar button')].find((b) => b.textContent === label).click(), zh ? '解釋' : 'Explain');
  await sleep(1200);
  const pop = page.frames().find((f) => f.url().includes('popover/popover.html'));
  await until(pop, () => document.querySelector('.md') && !document.querySelector('.md.cursor'));
  await sleep(500);
  await page.screenshot({ path: path.join(dir, '1-explain.png') });
  await page.keyboard.press('Escape');
  await page.evaluate(() => getSelection().removeAllRanges());
  await sleep(300);

  // 2. AI window: summary with jump-to-source
  await page.evaluate(() => scrollTo(0, 0));
  await opt.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'noto-dock', toggle: true }), tabId);
  await sleep(1500);
  const dock = page.frames().find((f) => f.url().includes('sidepanel.html?embed=1'));
  await until(dock, () => /tokens/.test(document.querySelector('#docMeta')?.textContent || ''));
  await dock.evaluate((label) => [...document.querySelectorAll('#quick button')].find((b) => b.textContent === label).click(), zh ? '全文摘要' : 'Summary');
  await until(dock, () => document.querySelector('.msg.assistant .tools'));
  await sleep(300);
  await dock.evaluate(() => [...document.querySelectorAll('.msg.assistant .md a.quoteref')][2]?.click());
  await sleep(1200);
  await dock.evaluate(() => { const m = document.querySelector('.msg.assistant'); m?.scrollIntoView({ block: 'start' }); });
  await sleep(300);
  await page.screenshot({ path: path.join(dir, '2-ai-window.png') });
  await opt.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'noto-dock', toggle: true }), tabId);
  await page.evaluate(() => document.querySelectorAll('mark.noto-jump').forEach((m) => m.replaceWith(...m.childNodes)));

  // 3. Bilingual translation in place
  await page.evaluate(() => scrollTo(0, 0));
  await sleep(300);
  await opt.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'noto-translate' }), tabId);
  await until(page, () => document.querySelectorAll('.noto-tr').length >= 4 && !document.querySelector('.noto-tr.loading'));
  await page.evaluate(() => scrollTo(0, 0));
  await sleep(800);
  await page.screenshot({ path: path.join(dir, '3-translate.png') });
  await opt.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'noto-translate', on: false }), tabId);

  // 4. PDF reader: explain a figure
  const rd = await browser.newPage(); watch(rd, 'reader');
  await rd.setViewport({ width: 1280, height: 800 });
  await rd.goto(E + 'viewer/viewer.html?file=' + encodeURIComponent(URL_PDF));
  await rd.waitForSelector('.textLayer span', { timeout: 15000 });
  await sleep(800);
  // Pages render lazily: walk them until the figure caption's text layer exists, then center it.
  const nPages = await rd.evaluate(() => document.querySelectorAll('.page').length);
  for (let i = 0; i < nPages; i++) {
    await rd.evaluate((i) => document.querySelectorAll('.page')[i].scrollIntoView({ block: 'start' }), i);
    await sleep(700);
    if (await rd.evaluate(() => [...document.querySelectorAll('.textLayer span')].some((s) => s.textContent.includes('Figure 1')))) break;
  }
  await rd.evaluate(() => {
    const spans = [...document.querySelectorAll('.textLayer span')];
    const top = spans.find((s) => s.textContent.includes('38k'));
    top.scrollIntoView({ block: 'start' });
    let e = top.closest('.page').parentElement; while (e && e.scrollHeight <= e.clientHeight) e = e.parentElement;
    (e || document.scrollingElement).scrollTop -= 330;
  });
  await sleep(900);
  // After the scroll above the figure sits at a fixed place in the 1280×800 viewport (zoom 125%).
  const fig = { left: 320, top: 285, right: 960, bottom: 610 };
  await rd.click('#capture'); await sleep(150);
  await rd.mouse.move(fig.left, fig.top - 12); await rd.mouse.down();
  await rd.mouse.move(fig.right, fig.bottom + 8, { steps: 6 }); await rd.mouse.up();
  await sleep(1500);
  const capF = rd.frames().find((f) => f.url().includes('popover/popover.html'));
  await until(capF, () => document.querySelector('.md') && !document.querySelector('.md.cursor'));
  await sleep(500);
  await rd.screenshot({ path: path.join(dir, '4-figure.png') });

  // 5. Settings: choose a provider
  await opt.bringToFront();
  // Show the usual local address instead of the mock's port.
  await opt.evaluate(async () => { const { settings } = await chrome.storage.local.get('settings'); settings.providers[0].baseUrl = 'http://localhost:11434'; await chrome.storage.local.set({ settings }); });
  await opt.reload(); await opt.waitForSelector('.card'); await sleep(500);
  await opt.screenshot({ path: path.join(dir, '5-settings.png') });

  await browser.close();
  if (errors.length) console.log(lang, 'page errors:', errors);
  console.log(lang, '→', fs.readdirSync(dir).join(', '));
}

// Promo tiles: small (440×280, required by the store) and marquee (1400×560, optional).
async function promo() {
  const browser = await launch();
  const dir = path.join(EXT, 'store/promo');
  for (const [size, w, h] of [['small', 440, 280], ['marquee', 1400, 560]]) {
    for (const lang of ['en', 'zh']) {
      const p = await browser.newPage(); // a fresh page per tile: headless Chrome can stall on repeated large captures
      await p.setViewport({ width: w, height: h });
      await p.goto(`file://${dir}/tile.html?size=${size}&lang=${lang}`, { timeout: 10000 });
      await until(p, () => [...document.images].every((i) => i.complete), 5000);
      await sleep(200);
      await p.screenshot({ path: path.join(dir, `${size}-${lang === 'zh' ? 'zh-TW' : 'en'}.png`) });
      await p.close();
    }
  }
  await browser.close();
  console.log('promo →', fs.readdirSync(dir).join(', '));
}

const langs = process.argv.slice(2).length ? process.argv.slice(2) : ['en', 'zh-TW', 'promo'];
try { for (const l of langs) await (l === 'promo' ? promo() : shoot(l)); }
finally { modelServer.close(); webServer.close(); }
