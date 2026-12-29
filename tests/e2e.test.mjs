// End-to-end tests: loads the extension in Chrome and drives it against mock model servers.
//   cd tests && npm test        (CHROME_PATH=/path/to/chrome to use an installed Chrome)
import { requests } from './lib/server.mjs';
import { launch, out } from './lib/env.mjs';
process.on('unhandledRejection', (e) => { console.log('UNHANDLED', e?.stack || e); process.exit(1); });
process.on('uncaughtException', (e) => { console.log('UNCAUGHT', e?.stack || e); process.exit(1); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Poll fn in the page until it returns truthy (robust against instant mock replies). */
async function until(pg, fn, ms = 20000, ...args) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { if (await pg.evaluate(fn, ...args)) return true; } catch { /* navigation */ } await sleep(100); }
  return false;
}
const results = [];
const check = (name, ok, extra = '') => { results.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  → ' + extra : '')); };

const browser = await launch();
const swTarget = await browser.waitForTarget((t) => t.type() === 'service_worker', { timeout: 15000 });
const extId = new URL(swTarget.url()).host;
const E = `chrome-extension://${extId}/`;
console.log('extension id', extId);
await sleep(800);
const sw = await swTarget.worker();
sw.on('console', (m) => { if (m.type() === 'error') console.log('[sw]', m.text()); });

// test PDF from the article
{ const p = await browser.newPage(); await p.goto('http://127.0.0.1:38080/article.html'); await p.pdf({ path: out('test.pdf'), format: 'A5' }); await p.close(); }

// ---- options page + providers
const opt = await browser.newPage();
opt.on('pageerror', (e) => console.log('[options pageerror]', e.message));
await opt.goto(E + 'options/options.html');
await opt.waitForSelector('.card');
const provs = {
  ollama: { id: 'ollama', name: 'Ollama', type: 'ollama', baseUrl: 'http://127.0.0.1:31434', apiKey: '', model: 'qwen3:14b', headers: '', numCtx: 16384, fixOrigin: true },
  vllm: { id: 'vllm', name: 'vLLM', type: 'openai', baseUrl: 'http://127.0.0.1:38000/v1', apiKey: 'sk-test', model: 'my-vllm-model', headers: 'X-Team: strict', fixOrigin: false },
  claude: { id: 'claude', name: 'Claude gw', type: 'anthropic', baseUrl: 'http://127.0.0.1:38001', apiKey: 'ant-key', model: 'claude-x', headers: '', fixOrigin: false }
};
await opt.evaluate(async (provs) => {
  const { settings } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...(settings || {}), providers: Object.values(provs), activeProviderId: 'ollama', pdfOpenMode: 'button', uiLang: 'zh-TW', language: '繁體中文' } });
}, provs);
await sleep(600);
const rules = await opt.evaluate(() => chrome.declarativeNetRequest.getDynamicRules());
check('DNR origin rule registered', rules.length === 1 && rules[0].condition.urlFilter === '|http://127.0.0.1:31434/', JSON.stringify(rules[0]?.condition));
for (const k of Object.keys(provs)) {
  const r = await opt.evaluate((p) => chrome.runtime.sendMessage({ type: 'testProvider', provider: p }), provs[k]);
  check(`provider ${k} streams`, r.ok && r.text.includes('注意力機制'), r.ok ? r.text.slice(0, 30) : r.error);
}
const tags = await opt.evaluate((p) => chrome.runtime.sendMessage({ type: 'listModels', provider: p }), provs.ollama);
check('ollama listModels', tags.ok && tags.models.includes('llava:13b'), JSON.stringify(tags));
const o = requests.filter((r) => r.srv === 'ollama' && r.url);
check('ollama saw rewritten Origin', o.every((r) => r.origin === 'http://127.0.0.1:31434'), JSON.stringify([...new Set(o.map((r) => r.origin))]));
const oa = requests.filter((r) => r.srv === 'openai');
check('openai retry flips to max_completion_tokens + auth + custom header', oa.length === 2 && 'max_completion_tokens' in oa[1].body && oa[1].auth === 'Bearer sk-test' && oa[1].xteam === 'strict');
const an = requests.find((r) => r.srv === 'anthropic');
check('anthropic request shape', an?.url === '/v1/messages' && an.key === 'ant-key' && an.ver === '2023-06-01' && an.body.max_tokens > 0 && an.body.stream === true);
await opt.reload(); await opt.waitForSelector('.card'); await sleep(300);
await opt.screenshot({ path: out('shot-options.png'), fullPage: true });

// ---- web article: selection toolbar, popover, highlight
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('[article pageerror]', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('[article console]', m.text()); });
await page.goto('http://127.0.0.1:38080/article.html');
await sleep(500);
async function selectIn(pg, selector, from, to) {
  return pg.evaluate((selector, from, to) => {
    const el = document.querySelector(selector); const n = el.firstChild; const r = document.createRange();
    r.setStart(n, from); r.setEnd(n, to); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    const b = r.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: b.left + 5, clientY: b.top + 5 }));
    return s.toString();
  }, selector, from, to);
}
const picked = await selectIn(page, 'article p:nth-of-type(2)', 0, 96);
await sleep(200);
const barOn = await page.evaluate(() => document.querySelector('#noto-root')?.shadowRoot.querySelector('.bar.on')?.innerText);
check('selection toolbar shows', !!barOn && barOn.includes('解釋'), (barOn || '').replace(/\n/g, ' '));
await page.evaluate(() => [...document.querySelector('#noto-root').shadowRoot.querySelectorAll('.bar button')].find((b) => b.textContent === '解釋').click());
await sleep(1500);
const frame = page.frames().find((f) => f.url().includes('popover/popover.html'));
check('popover iframe created', !!frame);
if (frame) {
  await frame.waitForSelector('.md .katex', { timeout: 8000 }).catch(() => {});
  const info = await frame.evaluate(() => ({ html: document.querySelector('#thread').innerHTML.length, katex: document.querySelectorAll('.katex').length, table: !!document.querySelector('table'), quote: document.querySelector('#quote').textContent.slice(0, 40), meta: document.querySelector('#meta').textContent, err: document.querySelector('.err')?.textContent }));
  check('popover renders markdown + math', info.katex >= 2 && info.table && !info.err, JSON.stringify(info));
  const last = requests.filter((r) => r.srv === 'ollama' && r.body).pop();
  check('explain prompt has selection + context + num_ctx', last.body.messages[1].content.includes(picked.slice(0, 40)) && last.body.messages[1].content.includes('<context>') && last.body.options.num_ctx === 16384);
}
await page.screenshot({ path: out('shot-article.png') });
// highlight
await selectIn(page, 'article p:nth-of-type(3)', 4, 60); await sleep(150);
await page.evaluate(() => document.querySelector('#noto-root').shadowRoot.querySelectorAll('.bar .dot')[1].click());
await sleep(300);
check('highlight created', (await page.$$eval('mark.noto-hl', (m) => m.map((x) => x.textContent).join('|'))).startsWith('model achieves'));
await page.reload(); await sleep(900);
check('highlight restored after reload', (await page.$$eval('mark.noto-hl', (m) => m.length)) === 1);
const txt = await page.evaluate(() => new Promise((res) => { /* via extension */ res(null); }));

// ---- PDF auto-redirect + reader
const pdfPage = await browser.newPage();
pdfPage.on('pageerror', (e) => console.log('[viewer pageerror]', e.message));
pdfPage.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warn') console.log('[viewer console]', m.text()); });
await pdfPage.goto('http://127.0.0.1:38080/test.pdf').catch((e) => console.log('goto pdf:', e.message.split('\n')[0]));
await sleep(1500);
check('button mode keeps the native viewer', pdfPage.url() === 'http://127.0.0.1:38080/test.pdf', pdfPage.url().slice(0, 90));
const btn = await pdfPage.waitForFunction(() => document.querySelector('#noto-root')?.shadowRoot?.querySelector('.pdfbtn .go'), { timeout: 5000 }).catch(() => null);
const btnInfo = btn ? await pdfPage.evaluate(() => { const b = document.querySelector('#noto-root').shadowRoot.querySelector('.pdfbtn'); const r = b.getBoundingClientRect(); return { text: b.textContent, left: Math.round(r.left), bottomGap: Math.round(innerHeight - r.bottom), contentType: document.contentType }; }) : null;
check('用 Noto 開啟 pill bottom-left', btnInfo?.text.includes('用 Noto 開啟') && btnInfo.left < 40 && btnInfo.bottomGap < 40, JSON.stringify(btnInfo));
await pdfPage.screenshot({ path: out('shot-native-pdf.png') });
if (btn) { await pdfPage.evaluate(() => document.querySelector('#noto-root').shadowRoot.querySelector('.pdfbtn .go').click()); await sleep(1500); }
check('pill opens the reader in the same tab', pdfPage.url().startsWith(E + 'viewer/viewer.html?file='), pdfPage.url().slice(0, 90));
{
  await opt.evaluate(async () => { const { settings } = await chrome.storage.local.get('settings'); await chrome.storage.local.set({ settings: { ...settings, pdfOpenMode: 'auto' } }); });
  const auto = await browser.newPage();
  await auto.goto('http://127.0.0.1:38080/test.pdf?x=1').catch(() => {});
  await sleep(1500);
  check('auto mode redirects to reader', auto.url().startsWith(E + 'viewer/viewer.html?file='), auto.url().slice(0, 90));
  await auto.close();
}
if (!pdfPage.url().startsWith(E)) await pdfPage.goto(E + 'viewer/viewer.html?file=' + encodeURIComponent('http://127.0.0.1:38080/test.pdf'));
await pdfPage.waitForSelector('.textLayer span', { timeout: 15000 }).catch(() => {});
await sleep(800);
const v = await pdfPage.evaluate(async () => { const t = await window.__notoDoc.getText(); return { title: t.title, pages: t.pages, len: t.text.length, head: t.text.slice(0, 70), key: t.key, spans: document.querySelectorAll('.textLayer span').length, zoom: document.querySelector('#fit').textContent }; });
check('reader renders + extracts text', v.pages === 2 && v.len > 800 && v.spans > 10 && v.head.startsWith('[p.1]'), JSON.stringify(v));
const tabId = await pdfPage.evaluate(() => new Promise((r) => chrome.tabs.getCurrent((t) => r(t.id))));

// manual highlight inside the text layer
const hlOk = await pdfPage.evaluate(async () => {
  const span = [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span')].find((s) => s.textContent.includes('dominant'));
  const r = document.createRange(); r.selectNodeContents(span); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  span.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); await new Promise((r) => setTimeout(r, 150));
  document.querySelector('#noto-root').shadowRoot.querySelectorAll('.bar .dot')[0].click(); await new Promise((r) => setTimeout(r, 300));
  return document.querySelectorAll('.textLayer mark.noto-hl').length;
});
check('reader manual highlight', hlOk >= 1, String(hlOk));

// region capture
await pdfPage.click('#capture'); await sleep(100);
await pdfPage.mouse.move(400, 200); await pdfPage.mouse.down(); await pdfPage.mouse.move(800, 420, { steps: 5 }); await pdfPage.mouse.up();
await sleep(2500);
const capFrame = pdfPage.frames().find((f) => f.url().includes('popover/popover.html'));
const imgReq = requests.filter((r) => r.srv === 'ollama' && r.body).pop();
check('region capture → vision request', !!capFrame && Array.isArray(imgReq.body.messages[1].images) && imgReq.body.messages[1].images[0].length > 2000, capFrame ? 'img b64 ' + imgReq.body.messages[1].images?.[0]?.length : 'no frame');
await pdfPage.screenshot({ path: out('shot-viewer.png') });
if (capFrame) {
  await capFrame.evaluate(() => document.querySelectorAll('a.quoteref')[1].click());
  await sleep(1500);
  const pj = await pdfPage.evaluate(() => ({ page: document.querySelector('#page').value, marks: document.querySelectorAll('mark.noto-jump').length }));
  check('quote in popover answer jumps too', pj.page === '2' && pj.marks > 0, JSON.stringify(pj));
}
await pdfPage.keyboard.press('Escape');

// ---- side panel (opened as a tab, pointed at the reader tab)
const sp = await browser.newPage();
sp.on('pageerror', (e) => console.log('[sidepanel pageerror]', e.message));
sp.on('console', (m) => { if (m.type() === 'error') console.log('[sidepanel console]', m.text()); });
await sp.setViewport({ width: 420, height: 900 });
await sp.evaluateOnNewDocument((id) => { chrome.tabs.query = async () => [await chrome.tabs.get(id)]; }, tabId);
await sp.goto(E + 'sidepanel/sidepanel.html');
await sp.waitForFunction(() => /tokens/.test(document.querySelector('#docMeta').textContent), { timeout: 10000 }).catch(() => {});
const head = await sp.evaluate(() => ({ title: document.querySelector('#docTitle').textContent, meta: document.querySelector('#docMeta').textContent, prov: document.querySelector('#provider').selectedOptions[0]?.text, model: document.querySelector('#model').value }));
check('side panel reads the paper', /2 頁/.test(head.meta), JSON.stringify(head));
await sp.evaluate(() => [...document.querySelectorAll('#quick button')].find((b) => b.textContent === '全文摘要').click());
await sp.waitForSelector('.msg.assistant .tools', { timeout: 8000 }).catch(() => {});
const chat = await sp.evaluate(() => ({ user: document.querySelector('.msg.user')?.textContent, katex: document.querySelectorAll('.msg.assistant .katex').length, refs: document.querySelectorAll('.md a.pageref').length, err: document.querySelector('.err')?.textContent }));
check('quick action answer rendered', chat.user === '全文摘要' && chat.katex >= 2 && chat.refs === 5 && !chat.err, JSON.stringify(chat));
const q = await sp.evaluate(() => ({
  quotes: [...document.querySelectorAll('.md a.quoteref')].map((a) => ({ page: a.dataset.page, miss: a.classList.contains('miss'), found: !!a.dataset.needle })),
  chips: [...document.querySelectorAll('.jumps button')].map((b) => b.textContent)
}));
check('quotes resolved (p.2 hint respected, fake one flagged, falls back to cited page)', JSON.stringify(q.quotes) === JSON.stringify([{ page: '1', miss: false, found: true }, { page: '2', miss: false, found: true }, { page: '2', miss: true, found: false }]), JSON.stringify(q.quotes));
check('quick-link row under answer', q.chips.length === 2 && q.chips[0].startsWith('p.1') && q.chips[1].startsWith('p.2'), JSON.stringify(q.chips));
await sp.screenshot({ path: out('shot-sp-answer.png') });
await sp.evaluate(() => document.querySelectorAll('.md a.quoteref')[0].click());
await sleep(300);
await sp.evaluate(() => document.querySelectorAll('.md a.quoteref')[1].click());
await sleep(1200);
const j2 = await pdfPage.evaluate(() => ({ page: document.querySelector('#page').value, marks: [...document.querySelectorAll('mark.noto-jump')].map((m) => m.closest('.page')?.dataset.pageNumber + ':' + m.textContent).join(' | ') }));
check('clicking a quote jumps to the exact passage on p.2', j2.page === '2' && /^2:/.test(j2.marks) && /achieves/.test(j2.marks), JSON.stringify(j2));
await pdfPage.bringToFront(); await sleep(150);
await pdfPage.screenshot({ path: out('shot-jump.png') });
await sp.bringToFront();
await sp.evaluate(() => document.querySelectorAll('.jumps button')[0].click());
await sleep(1200);
const j1 = await pdfPage.evaluate(() => { const m = document.querySelector('mark.noto-jump'); const r = m?.getBoundingClientRect(); return { onPage: m?.closest('.page')?.dataset.pageNumber, text: m?.textContent.slice(0, 30), visible: !!r && r.top > 44 && r.bottom < innerHeight }; });
check('quick link scrolls the p.1 passage into view', j1.onPage === '1' && j1.visible && /We propose/.test(j1.text), JSON.stringify(j1));
await sleep(3500);
check('jump highlight clears itself', await pdfPage.evaluate(() => document.querySelectorAll('mark.noto-jump').length) === 0);
const sys = requests.filter((r) => r.srv === 'ollama' && r.body).pop().body.messages[0];
check('system prompt carries the document', sys.role === 'system' && sys.content.includes('<document>') && sys.content.includes('[p.2]') && sys.content.includes('繁體中文'));
await sp.evaluate(() => [...document.querySelectorAll('.md a.pageref')].find((a) => a.dataset.page === '2').click()); await sleep(600);
check('page reference jumps', (await pdfPage.$eval('#page', (e) => e.value)) === '2');
await sp.evaluate(() => document.querySelector('#quick button.hl').click());
await sp.waitForFunction(() => /已標出|沒有|無法/.test(document.querySelector('.msg.sys')?.textContent || ''), { timeout: 8000 }).catch(() => {});
const note = await sp.$eval('.msg.sys', (e) => e.textContent).catch(() => '');
check('auto highlight applied 2/3', note.includes('已標出 2 / 3'), note);
await sleep(800);
const marks = await pdfPage.evaluate(() => [...new Set([...document.querySelectorAll('mark.noto-hl')].map((m) => m.dataset.notoId))].length);
check('auto highlights drawn in reader', marks >= 2, 'distinct highlights in DOM: ' + marks);
await sp.click('#tabNotes'); await sleep(300);
const notes = await sp.evaluate(() => ({ n: document.querySelectorAll('.note').length, count: document.querySelector('#noteCount').textContent, first: document.querySelector('.note .mt')?.textContent }));
check('notes tab lists highlights', notes.n === 3, JSON.stringify(notes));
await sp.screenshot({ path: out('shot-notes.png') });
await sp.click('#tabChat'); await sleep(200);
await sp.screenshot({ path: out('shot-sidepanel.png') });
await pdfPage.bringToFront(); await sleep(300);
await pdfPage.evaluate(() => window.__notoDoc.gotoPage(1)); await sleep(700);
await pdfPage.screenshot({ path: out('shot-viewer2.png') });

// history persisted
await sp.reload(); await sp.waitForSelector('.msg.assistant', { timeout: 6000 }).catch(() => {});
check('chat history restored', (await sp.$$eval('.msg.assistant', (m) => m.length)) === 1);

// web page text via side panel path
const sp2 = await browser.newPage();
const artTab = await opt.evaluate(async () => (await chrome.tabs.query({ url: 'http://127.0.0.1:38080/article.html' }))[0].id);
await sp2.evaluateOnNewDocument((id) => { chrome.tabs.query = async () => [await chrome.tabs.get(id)]; }, artTab);
await sp2.goto(E + 'sidepanel/sidepanel.html');
await sp2.waitForFunction(() => /tokens|讀不到|不允許/.test(document.querySelector('#docMeta').textContent), { timeout: 10000 }).catch(() => {});
await sp2.waitForFunction(() => document.querySelector('#noteCount').textContent, { timeout: 3000 }).catch(() => {});
const h2 = await sp2.evaluate(() => ({ title: document.querySelector('#docTitle').textContent, meta: document.querySelector('#docMeta').textContent, notes: document.querySelector('#noteCount').textContent }));
check('side panel reads a web article', /tokens/.test(h2.meta) && h2.notes === '(1)', JSON.stringify(h2));
const wj = await sp2.evaluate(async () => {
  const { locate, pageIndex } = await import('../lib/anchor.js');
  return 'ok';
});
await sp2.evaluate(() => [...document.querySelectorAll('#quick button')].find((b) => b.textContent === '核心貢獻').click());
await sp2.waitForSelector('.msg.assistant .tools', { timeout: 8000 }).catch(() => {});
await sp2.evaluate(() => document.querySelectorAll('.md a.quoteref')[0].click());
await sleep(800);
const wm = await page.evaluate(() => [...document.querySelectorAll('mark.noto-jump')].map((m) => m.textContent).join(''));
check('jump works on web articles', wm.startsWith('We propose a new simple network architecture'), wm.slice(0, 60));


// ===== without the side panel =====
await page.bringToFront();
await page.evaluate(() => { getSelection().removeAllRanges(); document.querySelectorAll('mark.noto-jump').forEach((m) => m.replaceWith(...m.childNodes)); });
const shadowQ = (pg, sel) => pg.evaluate((sel) => { const el = document.querySelector('#noto-root')?.shadowRoot?.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { shown: getComputedStyle(el).display !== 'none' && !el.hidden, x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; }, sel);
const fabA = await shadowQ(page, '.fab');
check('floating AI button on article (bottom-right)', fabA?.shown && fabA.x > 1100 && fabA.y > 750, JSON.stringify(fabA));

// 1) inline ask from the selection toolbar
await selectIn(page, 'article p:nth-of-type(4)', 0, 80); await sleep(150);
await page.evaluate(() => [...document.querySelector('#noto-root').shadowRoot.querySelectorAll('.bar button')].find((b) => b.textContent === '提問').click());
await sleep(1500);
const askF = page.frames().filter((f) => f.url().includes('popover/popover.html')).pop();
const askUi = askF && await askF.evaluate(() => ({ chips: document.querySelectorAll('.suggest button').length, ph: document.querySelector('#follow').placeholder, focused: document.activeElement?.id, started: document.querySelectorAll('.md').length }));
check('提問 opens inline, waits for a question', askUi?.chips === 4 && askUi.focused === 'follow' && askUi.started === 0 && askUi.ph.includes('全文'), JSON.stringify(askUi));
const before = requests.length;
await askF.type('#follow', 'encoder 和 decoder 各做什麼？'); await page.keyboard.press('Enter');
await askF.waitForSelector('.md .katex', { timeout: 8000 }).catch(() => {});
const askReq = requests.slice(before).find((r) => r.body);
check('inline ask sends quote + question + full paper', !!askReq && askReq.body.messages[0].content.includes('<document>') && askReq.body.messages[1].content.includes('Most competitive neural') && askReq.body.messages[1].content.includes('encoder 和 decoder'), askReq ? askReq.body.messages[1].content.slice(0, 120) : 'no request');
check('inline ask answer rendered', await askF.evaluate(() => document.querySelectorAll('.md .katex').length >= 2 && !document.querySelector('.err')));
await page.screenshot({ path: out('shot-ask.png') });

// 2) "完整對話 ↗" hands the quote to the floating window
await askF.click('#panel'); await sleep(1800);
let dockF = page.frames().find((f) => f.url().includes('sidepanel.html?embed=1'));
const dk = await shadowQ(page, '.dock');
check('完整對話 opens the floating window', dk?.shown && !!dockF, JSON.stringify(dk));
if (dockF) {
  await dockF.waitForFunction(() => /tokens/.test(document.querySelector('#docMeta').textContent), { timeout: 8000 }).catch(() => {});
  const di = await dockF.evaluate(() => ({ embed: document.body.classList.contains('embed'), title: document.querySelector('#docTitle').textContent, quote: document.querySelector('#quoteChip').hidden ? '' : document.querySelector('#quoteText').textContent.slice(0, 30), history: document.querySelectorAll('.msg.assistant').length }));
  check('floating window bound to this page, quote carried over', di.embed && /Attention/.test(di.title) && di.quote.startsWith('Most competitive'), JSON.stringify(di));
}
check('launcher hides while window is open', !(await shadowQ(page, '.fab'))?.shown);

// 3) quick action inside the floating window + jump from it
if (dockF) {
  await dockF.evaluate(() => [...document.querySelectorAll('#quick button')].find((b) => b.textContent === '方法解析').click());
  await dockF.waitForFunction(() => [...document.querySelectorAll('.msg.user')].some((m) => m.textContent === '方法解析') && !document.querySelector('.md.cursor') && !document.querySelector('#stop:not([hidden])'), { timeout: 8000 }).catch(() => {});
  await dockF.evaluate(() => [...document.querySelectorAll('.msg.assistant')].pop().querySelector('.md a.quoteref').click());
  await sleep(800);
  const jm = await page.evaluate(() => document.querySelector('mark.noto-jump')?.textContent || '');
  check('quick action + jump work inside the floating window', jm.startsWith('We propose'), jm.slice(0, 40));
  await page.screenshot({ path: out('shot-dock.png') });
}
// close + toggle by message (what Alt+Shift+A does)
await page.evaluate(() => document.querySelector('#noto-root').shadowRoot.querySelector('.dock header .x').click()); await sleep(200);
check('closing brings the launcher back', (await shadowQ(page, '.fab'))?.shown && !(await shadowQ(page, '.dock'))?.shown);
const artTabId = await opt.evaluate(async () => (await chrome.tabs.query({ url: 'http://127.0.0.1:38080/article.html' }))[0].id);
await opt.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'noto-dock', toggle: true }), artTabId); await sleep(300);
const t1 = (await shadowQ(page, '.dock'))?.shown;
await opt.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'noto-dock', toggle: true }), artTabId); await sleep(300);
check('shortcut toggle opens/closes the window', t1 === true && !(await shadowQ(page, '.dock'))?.shown);

// 4) toolbar popup menu
const pop = await browser.newPage();
pop.on('pageerror', (e) => console.log('[popup pageerror]', e.message));
await pop.setViewport({ width: 300, height: 420 });
await pop.goto(E + 'popup/popup.html?tab=' + artTabId);
await sleep(600);
const menu = await pop.evaluate(() => ({ items: [...document.querySelectorAll('menu button')].filter((b) => b.offsetParent).map((b) => b.querySelector('.lb').textContent + (b.disabled ? '(x)' : '')), doc: document.querySelector('#doc').textContent, prov: document.querySelector('#provider').selectedOptions[0]?.text, model: document.querySelector('#model').textContent }));
check('popup menu lists actions for an article', JSON.stringify(menu.items) === JSON.stringify(['AI 對話視窗', '全文摘要', '自動畫重點', '雙語翻譯此頁', '在側邊欄開啟', '開啟本機 PDF', '文獻庫（搜尋所有論文）', '設定']) && menu.prov === 'Ollama', JSON.stringify(menu));
await pop.screenshot({ path: out('shot-popup.png') });
const nBefore = requests.length;
await pop.evaluate(() => document.querySelector('#summary').click());
await sleep(2500);
dockF = page.frames().find((f) => f.url().includes('sidepanel.html?embed=1'));
const sumOk = dockF && await dockF.evaluate(() => [...document.querySelectorAll('.msg.user')].some((m) => m.textContent === '全文摘要'));
check('popup 全文摘要 runs in the page window (no side panel)', (await shadowQ(page, '.dock'))?.shown && sumOk && requests.length > nBefore, String(sumOk));
// popup on Chrome's built-in PDF viewer
const nat = await browser.newPage();
await opt.evaluate(async () => { const { settings } = await chrome.storage.local.get('settings'); await chrome.storage.local.set({ settings: { ...settings, pdfOpenMode: 'button' } }); });
await nat.goto('http://127.0.0.1:38080/test.pdf?native=1').catch(() => {}); await sleep(1200);
const natId = await opt.evaluate(async () => (await chrome.tabs.query({ url: 'http://127.0.0.1:38080/test.pdf?native=1' }))[0]?.id);
const pop2 = await browser.newPage();
await pop2.setViewport({ width: 300, height: 420 });
await pop2.goto(E + 'popup/popup.html?tab=' + natId); await sleep(700);
const menu2 = await pop2.evaluate(() => [...document.querySelectorAll('menu button')].filter((b) => b.offsetParent).map((b) => b.querySelector('.lb').textContent + (b.disabled ? '(x)' : '')));
check('popup on native PDF offers the reader first', menu2[0] === '用 Noto 閱讀器開啟' && menu2.includes('全文摘要(x)'), JSON.stringify(menu2));
await pop2.screenshot({ path: out('shot-popup-pdf.png') });

// 5) reader: "AI 對話" opens the floating window with the PDF
await pdfPage.bringToFront();
await pdfPage.click('#panel'); await sleep(1800);
const vDock = pdfPage.frames().find((f) => f.url().includes('sidepanel.html?embed=1'));
if (vDock) await vDock.waitForFunction(() => /頁/.test(document.querySelector('#docMeta').textContent), { timeout: 8000 }).catch(() => {});
const vm = vDock && await vDock.evaluate(() => document.querySelector('#docMeta').textContent);
check('reader AI 對話 opens window with the PDF', /2 頁/.test(vm || ''), vm);
const fabV = await shadowQ(pdfPage, '.fab');
check('reader shows no launcher while window open', !fabV?.shown);
await pdfPage.screenshot({ path: out('shot-viewer-dock.png') });


// ===== long papers =====
const lastUserOf = (b) => [...(b.messages || [])].reverse().find((m) => m.role === 'user')?.content || '';
const sysOf = (b) => (b.messages || []).find((m) => m.role === 'system')?.content || '';
const setSettings = (patch, prov) => opt.evaluate(async (patch, prov) => {
  const { settings } = await chrome.storage.local.get('settings');
  const next = { ...settings, ...patch };
  if (prov) next.providers = settings.providers.map((p) => (p.id === 'ollama' ? { ...p, ...prov } : p));
  await chrome.storage.local.set({ settings: next });
}, patch, prov);
{ const p = await browser.newPage(); await p.goto('http://127.0.0.1:38080/long.html'); await p.pdf({ path: out('long.pdf'), format: 'A5' }); await p.close(); }
await setSettings({ maxTokens: 1024 }, { numCtx: 4096 });
const lp = await browser.newPage();
lp.on('pageerror', (e) => console.log('[long viewer pageerror]', e.message));
await lp.goto(E + 'viewer/viewer.html?file=' + encodeURIComponent('http://127.0.0.1:38080/long.pdf'));
await lp.waitForFunction(() => window.__notoDoc, { timeout: 15000 });
const lpTab = await lp.evaluate(() => new Promise((r) => chrome.tabs.getCurrent((t) => r(t.id))));
const lsp = await browser.newPage();
lsp.on('pageerror', (e) => console.log('[long sidepanel pageerror]', e.message));
lsp.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warn') console.log('[lsp console]', m.text()); });
lp.on('console', (m) => { if (m.type() === 'error') console.log('[lp console]', m.text()); });
await lsp.setViewport({ width: 420, height: 900 });
await lsp.evaluateOnNewDocument((id) => { chrome.tabs.query = async () => [await chrome.tabs.get(id)]; }, lpTab);
await lsp.goto(E + 'sidepanel/sidepanel.html');
await lsp.waitForFunction(() => /長文模式/.test(document.querySelector('#docMeta').textContent), { timeout: 15000 }).catch(() => {});
const lm = await lsp.evaluate(() => document.querySelector('#docMeta').textContent);
const nSec = Number(/分 (\d+) 段/.exec(lm)?.[1] || 0);
check('long paper detected (budget from num_ctx)', /長文模式/.test(lm) && nSec >= 4, lm.slice(0, 170));

let mark = requests.length;
await lsp.type('#input', 'zebrafish 實驗的結果如何？'); await lsp.keyboard.press('Enter');
await lsp.waitForFunction(() => document.querySelector('.msg.assistant .tools'), { timeout: 15000 }).catch(() => {});
let rq = requests.slice(mark).filter((r) => r.body);
const kw = rq.find((r) => lastUserOf(r.body).includes('search keywords'));
let fin = rq[rq.length - 1];
check('long-paper question: cross-language keywords + relevant excerpts', !!kw && kw.body.think === false && sysOf(fin.body).includes('<excerpts>') && sysOf(fin.body).includes('zebrafish fin regeneration') && !sysOf(fin.body).includes('<document>'),
  `kw=${!!kw} len=${sysOf(fin?.body || {}).length}`);
check('excerpt stays inside the context window', sysOf(fin.body).length < 4096 * 3.6, String(sysOf(fin.body).length));
check('answer notes it used excerpts', /相關段落/.test(await lsp.evaluate(() => document.querySelector('.ctxinfo')?.textContent || '')));

mark = requests.length;
await lsp.evaluate(() => {
  window.__st = new Set();
  new MutationObserver(() => document.querySelectorAll('.msg.assistant .status:not([hidden]) span').forEach((x) => x.textContent && window.__st.add(x.textContent))).observe(document.querySelector('#thread'), { subtree: true, childList: true, characterData: true, attributes: true });
});
await lsp.evaluate(() => [...document.querySelectorAll('#quick button')].find((b) => b.textContent === '全文摘要').click());
await until(lsp, () => document.querySelectorAll('.msg.assistant .tools').length >= 2, 30000);
const statuses = new Set((await lsp.evaluate(() => [...window.__st])).map((x) => x.replace(/\d+ \/ \d+.*/, 'n/N')));
rq = requests.slice(mark).filter((r) => r.body);
const secReqs = rq.filter((r) => lastUserOf(r.body).includes('分段閱讀一份長文件'));
fin = rq[rq.length - 1];
check('quick action reads the paper in sections first', secReqs.length === nSec && [...statuses].some((x) => x.includes('分段閱讀全文')), `sections=${secReqs.length}/${nSec} statuses=${[...statuses].join(' | ')}`);
check('final answer built from section notes with verbatim quotes', sysOf(fin.body).includes('<notes>') && /「[^」]+」/.test(sysOf(fin.body)) && sysOf(fin.body).includes('### p.'));
await lsp.waitForFunction(() => /已建立全文筆記/.test(document.querySelector('#docMeta').textContent), { timeout: 5000 }).catch(() => {});
check('meta shows notes are ready', /已建立全文筆記/.test(await lsp.evaluate(() => document.querySelector('#docMeta').textContent)));
mark = requests.length;
await lsp.evaluate(() => [...document.querySelectorAll('#quick button')].find((b) => b.textContent === '核心貢獻').click());
await lsp.waitForFunction(() => document.querySelectorAll('.msg.assistant .tools').length >= 3, { timeout: 15000 }).catch(() => {});
rq = requests.slice(mark).filter((r) => r.body);
check('notes are reused (no re-reading)', rq.filter((r) => lastUserOf(r.body).includes('分段閱讀一份長文件')).length === 0 && sysOf(rq[rq.length - 1].body).includes('<notes>'), `requests=${rq.length}`);
await lsp.screenshot({ path: out('shot-long.png') });

// long-paper auto highlight goes section by section
mark = requests.length;
await lsp.evaluate(() => document.querySelector('#quick button.hl').click());
await until(lsp, () => /^已標出|沒有回傳/.test([...document.querySelectorAll('.msg.sys')].pop()?.textContent || ''));
rq = requests.slice(mark).filter((r) => r.body);
check('long-paper auto highlight runs per section', rq.length === nSec, `${rq.length} requests, note: ${await lsp.evaluate(() => [...document.querySelectorAll('.msg.sys')].pop()?.textContent)}`);

// ===== reasoning models =====
await setSettings({ maxTokens: 4096 }, { numCtx: 16384, model: 'think-model' });
await sleep(300);
await lsp.evaluate(() => document.querySelector('#clearChat').click());
await lsp.type('#input', 'hello'); await lsp.keyboard.press('Enter');
await lsp.waitForFunction(() => document.querySelector('.msg.assistant .tools'), { timeout: 15000 }).catch(() => {});
const th = await lsp.evaluate(() => { const d = document.querySelector('.msg.assistant details.think'); return d && { shown: !d.hidden, sum: d.querySelector('summary').textContent, text: d.querySelector('.thinkText').textContent.slice(0, 30), answer: document.querySelector('.msg.assistant .md').textContent.slice(0, 10) }; });
check('reasoning is shown live, answer follows', th?.shown && /已思考/.test(th.sum) && th.text.startsWith('Let me think') && th.answer.length > 0, JSON.stringify(th));
await setSettings({}, { model: 'think-only' });
await sleep(300);
await lsp.type('#input', 'again'); await lsp.keyboard.press('Enter');
await lsp.waitForFunction(() => [...document.querySelectorAll('.msg.err button')].some((b) => b.textContent === '關閉思考模式並重試'), { timeout: 15000 }).catch(() => {});
const errTxt = await lsp.evaluate(() => [...document.querySelectorAll('.msg.err')].pop()?.textContent || '');
check('thinking-only reply explained with fixes', /思考了/.test(errTxt) && errTxt.includes('關閉思考模式並重試'), errTxt.slice(0, 80));
mark = requests.length;
await lsp.evaluate(() => [...document.querySelectorAll('.msg.err button')].find((b) => b.textContent === '關閉思考模式並重試').click());
await lsp.waitForFunction(() => document.querySelectorAll('.msg.assistant .tools').length >= 2, { timeout: 15000 }).catch(() => {});
rq = requests.slice(mark).filter((r) => r.body);
const thinkSaved = await opt.evaluate(async () => (await chrome.storage.local.get('settings')).settings.providers.find((p) => p.id === 'ollama').think);
check('one click turns thinking off and retries', rq.length === 1 && rq[0].body.think === false && thinkSaved === 'off' && (await lsp.$$eval('.msg.user', (m) => m.length)) === 2, `req=${rq.length} think=${rq[0]?.body.think} saved=${thinkSaved}`);
await lsp.screenshot({ path: out('shot-think.png') });
await setSettings({}, { model: 'qwen3:14b', think: 'auto' });

// ===== bilingual translation without leaving the page =====
await setSettings({ translateModel: 'tiny-tr', translateLang: '繁體中文' });
await page.bringToFront();
await page.evaluate(() => scrollTo(0, 0));
mark = requests.length;
const on = await opt.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'noto-translate' }), artTabId);
await page.waitForFunction(() => document.querySelectorAll('.noto-tr').length && !document.querySelector('.noto-tr.loading'), { timeout: 15000 }).catch(() => {});
await sleep(300);
const tw = await page.evaluate(() => ({
  n: document.querySelectorAll('.noto-tr').length,
  loading: document.querySelectorAll('.noto-tr.loading').length,
  h1: document.querySelector('h1 .noto-tr')?.textContent,
  code: !!document.querySelector('#codep .noto-tr code'),
  url: location.href,
  pill: document.querySelector('#noto-root').shadowRoot.querySelector('.trpill')?.textContent
}));
check('page translated in place, paragraph by paragraph', on?.on && tw.n >= 6 && tw.loading === 0 && tw.h1?.startsWith('譯文') && tw.url.endsWith('/article.html'), JSON.stringify(tw));
check('inline code/math kept inside the translation', tw.code);
check('status pill shows progress', /雙語翻譯 → 繁體中文/.test(tw.pill) && /已翻譯 \d+ 段/.test(tw.pill), tw.pill);
rq = requests.slice(mark).filter((r) => r.body);
check('translation uses its own model, no thinking, batched', rq.length >= 1 && rq.every((r) => r.body.model === 'tiny-tr' && r.body.think === false) && rq.length < tw.n, `${rq.length} requests for ${tw.n} paragraphs`);
await page.screenshot({ path: out('shot-tr-web.png') });
const plain = await opt.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'noto-getText' }), artTabId);
check('translations are not fed back as paper text', !plain.text.includes('譯文：'));
await opt.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'noto-translate' }), artTabId);
await sleep(200);
check('turning it off restores the page', await page.evaluate(() => !document.querySelector('.noto-tr') && !document.querySelector('#noto-root').shadowRoot.querySelector('.trpill')));
mark = requests.length;
await opt.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'noto-translate' }), artTabId);
await sleep(1200);
check('second time is served from cache', requests.slice(mark).filter((r) => r.body).length === 0 && await page.evaluate(() => document.querySelectorAll('.noto-tr:not(.loading)').length >= 6));
await opt.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'noto-translate', on: false }), artTabId);

// Web page, translations in a pane beside the page
await setSettings({ translateLayout: 'side' });
await page.evaluate(() => scrollTo(0, 0));
await opt.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'noto-translate' }), artTabId);
await page.waitForFunction(() => {
  const p = document.querySelector('#noto-root').shadowRoot.querySelector('.trpane');
  return p && p.querySelectorAll('.it').length && !p.querySelector('.it.loading');
}, { timeout: 15000 }).catch(() => {});
const ts = await page.evaluate(() => {
  const p = document.querySelector('#noto-root').shadowRoot.querySelector('.trpane');
  const rows = [...(p?.querySelectorAll('.it') || [])];
  return {
    rows: rows.length, inPage: document.querySelectorAll('.noto-tr').length,
    first: rows[0]?.querySelector('.tx').textContent, margin: document.documentElement.style.marginRight,
    ordered: rows.every((r, i) => !i || rows[i - 1].querySelector('.src').textContent !== r.querySelector('.src').textContent)
  };
});
check('side layout: translations in a pane, page left untouched', ts.rows >= 6 && ts.inPage === 0 && ts.first?.startsWith('譯文') && ts.margin !== '' && ts.ordered, JSON.stringify(ts));
await page.evaluate(() => { const p = document.querySelector('#noto-root').shadowRoot.querySelector('.trpane'); p.querySelector('header input').click(); p.querySelectorAll('.it')[2].click(); });
await sleep(400);
check('clicking a row in the pane marks the paragraph', await page.evaluate(() => !!document.querySelector('.noto-trflash')));
await page.screenshot({ path: out('shot-tr-web-side.png') });
await opt.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'noto-translate', on: false }), artTabId);
await sleep(200);
check('closing the pane gives the page its width back', await page.evaluate(() => document.documentElement.style.marginRight === '' && !document.querySelector('#noto-root').shadowRoot.querySelector('.trpane')));

// PDF reader, bilingual text (each translation under its original paragraph)
await setSettings({ translateLayout: 'inline' });
await pdfPage.bringToFront();
await pdfPage.click('#translate');
await pdfPage.waitForFunction(() => document.querySelectorAll('#trBody p').length && !document.querySelector('#trBody p.loading'), { timeout: 15000 }).catch(() => {});
const ti = await pdfPage.evaluate(() => ({
  inline: document.body.classList.contains('trInline'),
  width: Math.round(document.querySelector('#trPane').getBoundingClientRect().width) === innerWidth,
  srcShown: getComputedStyle(document.querySelector('#trBody p .src')).display !== 'none',
  first: document.querySelector('#trBody p .tx')?.textContent,
  swap: document.querySelector('#trSwap').textContent
}));
check('inline layout in the reader: bilingual text over the whole width', ti.inline && ti.width && ti.srcShown && ti.first?.startsWith('譯文') && ti.swap === '看 PDF', JSON.stringify(ti));
await pdfPage.screenshot({ path: out('shot-tr-pdf-inline.png') });
await pdfPage.evaluate(() => document.querySelectorAll('#trBody section[data-page="1"] p')[1].click());
await sleep(900);
check('clicking a paragraph there goes back to the PDF and marks it', await pdfPage.evaluate(() => !document.body.classList.contains('trInline') && (document.querySelector('mark.noto-jump')?.textContent || '').length > 10));
await pdfPage.click('#trClose');
await setSettings({ translateLayout: 'auto' });

// PDF reader pane
await pdfPage.bringToFront();
await pdfPage.evaluate(() => document.querySelectorAll('.dock').length && null);
await pdfPage.click('#translate');
await pdfPage.waitForFunction(() => document.querySelectorAll('#trBody p').length && !document.querySelector('#trBody p.loading'), { timeout: 15000 }).catch(() => {});
const tp = await pdfPage.evaluate(() => ({
  pane: !document.querySelector('#trPane').hidden,
  sections: document.querySelectorAll('#trBody section').length,
  paras: document.querySelectorAll('#trBody section[data-page="1"] p').length,
  first: document.querySelector('#trBody p .tx')?.textContent,
  pressed: document.querySelector('#translate').getAttribute('aria-pressed'),
  viewerRight: getComputedStyle(document.querySelector('#viewerContainer')).right
}));
check('reader shows a translation pane beside the page', tp.pane && tp.sections === 2 && tp.paras >= 3 && tp.first?.startsWith('譯文') && tp.pressed === 'true' && tp.viewerRight !== '0px', JSON.stringify(tp));
await pdfPage.evaluate(() => document.querySelectorAll('#trBody section[data-page="1"] p')[1].click());
await sleep(900);
const pj = await pdfPage.evaluate(() => document.querySelector('mark.noto-jump')?.textContent || '');
check('clicking a translated paragraph marks the original', pj.length > 10, pj.slice(0, 50));
await pdfPage.evaluate(() => { document.querySelector('#trBoth').click(); });
await pdfPage.screenshot({ path: out('shot-tr-pdf.png') });

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
await browser.close();
process.exit(passed === results.length ? 0 : 1);
