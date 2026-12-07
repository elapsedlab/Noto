// English interface: with Chrome in English and no language chosen, no screen may show Chinese text
// (language names and the 文 translate icon excepted; model output is skipped).
import './lib/server.mjs';
import { launch, out } from './lib/env.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await launch(['--lang=en-US']);
const sw = await b.waitForTarget((t) => t.type() === 'service_worker');
const E = `chrome-extension://${new URL(sw.url()).host}/`;
await sleep(800);
{ const p = await b.newPage(); await p.goto('http://127.0.0.1:38080/article.html'); await p.pdf({ path: out('article.pdf'), format: 'A5' }); await p.close(); }
// Collect visible CJK text: text nodes, titles, placeholders, aria-labels. Skips model output (.md, thinking) and language names.
const ALLOWED = /^(繁體中文|简体中文|日本語|한국어|文)$/;
const scan = (root, skip) => {
  const CJK = /[぀-ヿ㐀-鿿가-힯]/;
  const out = new Set();
  const walk = (node) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) { const t = n.data.trim(); if (CJK.test(t)) out.add(t); }
      else if (n.nodeType === 1) {
        if (n.matches(skip)) continue;
        for (const a of ['title', 'placeholder', 'aria-label']) { const v = n.getAttribute(a); if (v && CJK.test(v)) out.add(`[${a}] ${v}`); }
        if (n.shadowRoot) walk(n.shadowRoot);
        walk(n);
      }
    }
  };
  walk(root);
  return [...out];
};
let failures = 0;
const report = (name, list) => {
  const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
  const bad = list.filter((x) => {
    const v = x.replace(/^\[[\w-]+\] /, '');
    return !ALLOWED.test(v) && CJK.test(v.replace(/^文 /, '')); // 文 is the translate icon
  });
  if (bad.length) failures++;
  console.log((bad.length ? 'FAIL ' : 'PASS ') + name + (bad.length ? '  → ' + JSON.stringify(bad.slice(0, 8)) : ''));
};
const SKIP = '.md, .thinkText, script, style, datalist, #trBody, .textLayer, .canvasWrapper, .q, .cite, #quote, #quoteText, #docTitle';

const opt = await b.newPage();
await opt.goto(E + 'options/options.html');
await sleep(500);
await opt.evaluate(async () => {
  const { settings } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...(settings || {}), providers: [{ id: 'ollama', name: 'Ollama', type: 'ollama', baseUrl: 'http://127.0.0.1:31434', apiKey: '', model: 'qwen3:14b', headers: '', numCtx: 16384, think: 'auto', fixOrigin: true }], activeProviderId: 'ollama' } });
});
await opt.reload(); await sleep(600);
const uiLang = await opt.evaluate(() => globalThis.NotoI18n.lang);
const answerLang = await opt.evaluate(() => document.querySelector('#language').value);
if (uiLang !== 'en' || answerLang !== 'English') failures++;
console.log((uiLang === 'en' && answerLang === 'English' ? 'PASS ' : 'FAIL ') + `defaults follow the browser (ui=${uiLang}, answers=${answerLang})`);
report('settings page', await opt.evaluate((s, k) => (new Function('return ' + s))()(document.body, k), scan.toString(), SKIP));
await opt.screenshot({ path: out('en-options.png'), fullPage: true });

const page = await b.newPage();
await page.goto('http://127.0.0.1:38080/article.html'); await sleep(1200);
const S = (root, skip) => page.evaluate((s, r, k) => (new Function('return ' + s))()(r === 'shadow' ? document.querySelector('#noto-root').shadowRoot : document.body, k), scan.toString(), root, skip);
await page.evaluate(() => { const el = document.querySelector('article p:nth-of-type(2)'); const r = document.createRange(); r.setStart(el.firstChild, 0); r.setEnd(el.firstChild, 60); getSelection().removeAllRanges(); getSelection().addRange(r); el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); });
await sleep(300);
report('selection toolbar + floating button', await S('shadow', SKIP));
const barText = await page.evaluate(() => document.querySelector('#noto-root').shadowRoot.querySelector('.bar').innerText.replace(/\n/g, ' | '));
if (barText !== 'Explain | Translate | Ask | Read | Scholar | Copy') failures++;
console.log((barText === 'Explain | Translate | Ask | Read | Scholar | Copy' ? 'PASS ' : 'FAIL ') + 'toolbar labels: ' + barText);
await page.evaluate(() => [...document.querySelector('#noto-root').shadowRoot.querySelectorAll('.bar button')].find((x) => x.textContent === 'Ask').click());
await sleep(1500);
const askF = page.frames().find((f) => f.url().includes('popover'));
report('ask popover', await askF.evaluate((s, k) => (new Function('return ' + s))()(document.body, k), scan.toString(), SKIP));
await page.evaluate(() => document.querySelector('#noto-root').shadowRoot.querySelector('.pop header button').click());
const artId0 = await opt.evaluate(async () => (await chrome.tabs.query({ url: 'http://127.0.0.1:38080/article.html' }))[0].id);
await page.bringToFront();
await opt.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'noto-dock', run: 'summary' }), artId0);
await sleep(2500);
const dock = page.frames().find((f) => f.url().includes('embed=1'));
report('AI window (after a quick action)', await dock.evaluate((s, k) => (new Function('return ' + s))()(document.body, k), scan.toString(), SKIP));
await page.screenshot({ path: out('en-dock.png') });
await opt.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'noto-translate', on: true }), artId0);
await sleep(1500);
report('translation status bar', await S('shadow', SKIP + ', .bar, .pop, .dock'));
await page.screenshot({ path: out('en-translate.png') });

const pop = await b.newPage();
await pop.setViewport({ width: 300, height: 440 });
const artId = await opt.evaluate(async () => (await chrome.tabs.query({ url: 'http://127.0.0.1:38080/article.html' }))[0].id);
await pop.goto(E + 'popup/popup.html?tab=' + artId); await sleep(700);
report('toolbar menu', await pop.evaluate((s, k) => (new Function('return ' + s))()(document.body, k), scan.toString(), SKIP + ', #doc'));
await pop.screenshot({ path: out('en-popup.png') });

const nat = await b.newPage();
await nat.goto('http://127.0.0.1:38080/article.pdf'); await sleep(1500);
const pdfBtn = await nat.evaluate(() => document.querySelector('#noto-root')?.shadowRoot?.querySelector('.pdfbtn')?.textContent || '');
if (!pdfBtn.includes('Open with Noto')) failures++;
console.log((pdfBtn.includes('Open with Noto') ? 'PASS ' : 'FAIL ') + 'PDF button reads "Open with Noto"');
const v = await b.newPage();
await v.goto(E + 'viewer/viewer.html?file=' + encodeURIComponent('http://127.0.0.1:38080/article.pdf'));
await v.waitForSelector('.textLayer span', { timeout: 15000 }); await sleep(500);
await v.click('#translate'); await sleep(2000);
report('PDF reader + translation pane', await v.evaluate((s, k) => (new Function('return ' + s))()(document.body, k), scan.toString(), SKIP.replace(', #trBody', '') + ', #trBody .tx, #trBody .src'));
await v.screenshot({ path: out('en-viewer.png') });
await b.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nEnglish interface: all checks passed');
process.exit(failures ? 1 : 0);
