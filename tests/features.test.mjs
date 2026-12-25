// End-to-end checks for privacy hardening, usage and cost, the library, first-run setup, references and read-aloud.
//   cd tests && node features.test.mjs
import { requests } from './lib/server.mjs';
import { launch, out } from './lib/env.mjs';
process.on('unhandledRejection', (e) => { console.log('UNHANDLED', e?.stack || e); process.exit(1); });
process.on('uncaughtException', (e) => { console.log('UNCAUGHT', e?.stack || e); process.exit(1); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, extra = '') => { results.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  → ' + extra : '')); };
async function until(pg, fn, ms = 15000, ...args) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { if (await pg.evaluate(fn, ...args)) return true; } catch { /* navigating */ } await sleep(100); }
  return false;
}

const browser = await launch();
const swTarget = await browser.waitForTarget((t) => t.type() === 'service_worker', { timeout: 15000 });
const E = `chrome-extension://${new URL(swTarget.url()).host}/`;
await sleep(800);

const opt = await browser.newPage();
opt.on('pageerror', (e) => console.log('[options pageerror]', e.message));
await opt.goto(E + 'options/options.html');
await opt.waitForSelector('.card');
const provs = {
  ollama: { id: 'ollama', name: 'Ollama', type: 'ollama', baseUrl: 'http://127.0.0.1:31434', apiKey: 'sk-SECRET-KEY', model: 'qwen3:14b', headers: 'X-Secret: HEADER-SECRET', numCtx: 16384, fixOrigin: true, priceIn: 2, priceOut: 10 },
  cloud: { id: 'cloud', name: 'Cloud gateway', type: 'openai', baseUrl: 'https://llm.example.test/v1', apiKey: 'sk-CLOUD', model: 'gpt-test', headers: '', fixOrigin: false }
};
const setSettings = (patch) => opt.evaluate(async (patch) => {
  const { settings } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...(settings || {}), ...patch } });
}, patch);
await setSettings({ providers: Object.values(provs), activeProviderId: 'ollama', uiLang: 'zh-TW', language: '繁體中文', pdfOpenMode: 'button', translateProviderId: '', translateConsent: {}, translateExcluded: [], onboarded: true });
await sleep(600);

// =====================================================================================================
// Privacy and permissions
// =====================================================================================================
const rpc = (msg) => opt.evaluate((m) => chrome.runtime.sendMessage(m), msg);
check('service worker refuses keys outside the allow-list', (await rpc({ type: 'noto-store', op: 'get', key: 'settings' })).error === 'key not allowed' && (await rpc({ type: 'noto-store', op: 'set', key: 'usage', value: {} })).error === 'key not allowed');
const pub = (await rpc({ type: 'noto-store', op: 'settings' })).settings;
const pubJson = JSON.stringify(pub);
check('settings given to content scripts hold no key, header or URL', !/SECRET|CLOUD|\/v1|http:\/\//.test(pubJson) && pub.providers.find((p) => p.id === 'cloud')?.cloud === true && pub.providers.find((p) => p.id === 'ollama')?.cloud === false, pubJson.slice(0, 200));
const perms = await opt.evaluate(async () => ({
  manifest: chrome.runtime.getManifest(),
  local: await chrome.permissions.contains({ origins: ['http://127.0.0.1/*'] }),
  openai: await chrome.permissions.contains({ origins: ['https://api.openai.com/*'] }),
  other: await chrome.permissions.contains({ origins: ['https://papers.example.org/*'] })
}));
check('host access is limited to localhost and the two vendor APIs', !perms.manifest.host_permissions.includes('<all_urls>') && perms.local && perms.openai && !perms.other && perms.manifest.optional_host_permissions.includes('<all_urls>'), JSON.stringify(perms.manifest.host_permissions));

// content scripts have no storage access of their own
const art = await browser.newPage();
art.on('pageerror', (e) => console.log('[article pageerror]', e.message));
await art.goto('http://127.0.0.1:38080/article.html?token=SECRET-TOKEN&id=7#frag');
await sleep(1200);
const cdp = await art.createCDPSession();
const contexts = [];
cdp.on('Runtime.executionContextCreated', (e) => contexts.push(e.context));
await cdp.send('Runtime.enable');
await sleep(400);
const extCtx = contexts.find((c) => c.origin?.startsWith('chrome-extension://'));
const inContentScript = async (expression) => (await cdp.send('Runtime.evaluate', { contextId: extCtx.id, expression, awaitPromise: true, returnByValue: true })).result;
const probe = await inContentScript(`(async () => { try { const r = await chrome.storage.local.get('settings'); return 'READ:' + JSON.stringify(r).slice(0, 80); } catch (e) { return 'blocked: ' + e.message; } })()`);
check('content scripts cannot read storage.local (API keys live there)', !!extCtx && /^blocked/.test(probe.value || '') , probe.value || JSON.stringify(probe));

// highlight through the content script → stored under a sanitized key
await art.evaluate(async () => {
  const p = [...document.querySelectorAll('p')].find((x) => x.textContent.includes('dominant'));
  const r = document.createRange(); r.selectNodeContents(p.firstChild); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); await new Promise((r2) => setTimeout(r2, 150));
  document.querySelector('#noto-root').shadowRoot.querySelectorAll('.bar .dot')[0].click(); await new Promise((r2) => setTimeout(r2, 400));
});
const keys = await opt.evaluate(async () => Object.keys(await chrome.storage.local.get(null)).filter((k) => /^(hl|meta|chat):/.test(k)));
check('highlight key drops the token and #fragment', keys.includes('hl:http://127.0.0.1:38080/article.html?id=7') && !keys.some((k) => /SECRET-TOKEN|frag/.test(k)), JSON.stringify(keys));
check('library entry is created with the highlight', keys.includes('meta:http://127.0.0.1:38080/article.html?id=7'));
await art.reload(); await sleep(1200);
check('highlight comes back after reload (content script storage bridge)', (await art.$$eval('mark.noto-hl', (m) => m.length)) >= 1);

// old keys are re-keyed by the migration
const migrated = await opt.evaluate(async (E) => {
  await chrome.storage.local.set({ 'hl:https://old.example.org/a.pdf?access_token=LEAK&p=2#page=3': [{ id: 'x', quote: 'old', color: 'yellow', created: 1 }], 'chat:https://old.example.org/a.pdf?access_token=LEAK&p=2': [{ role: 'user', content: 'hi' }] });
  const { migrateDocKeys } = await import(E + 'lib/migrate.js');
  await migrateDocKeys();
  return Object.keys(await chrome.storage.local.get(null)).filter((k) => /old\.example/.test(k));
}, E);
check('migration re-keys existing highlights and chats', JSON.stringify(migrated.sort()) === JSON.stringify(['chat:https://old.example.org/a.pdf?p=2', 'hl:https://old.example.org/a.pdf?p=2']), JSON.stringify(migrated));

// cloud translation consent
const shadowText = (pg, sel) => pg.evaluate((sel) => document.querySelector('#noto-root')?.shadowRoot.querySelector(sel)?.textContent || '', sel);
await setSettings({ translateProviderId: 'cloud' });
await sleep(500);
await art.reload(); await sleep(1200);
const artTab = await opt.evaluate(async () => (await chrome.tabs.query({ url: 'http://127.0.0.1:38080/article.html*' }))[0].id);
const before = requests.length;
opt.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'noto-translate' }), artTab).catch(() => {});
const asked = await until(art, () => !!document.querySelector('#noto-root')?.shadowRoot.querySelector('.consent'), 6000);
const consentText = await shadowText(art, '.consent');
check('translating with a cloud endpoint asks first', asked && /llm\.example\.test/.test(consentText) && consentText.includes('雲端'), consentText.slice(0, 120));
await art.evaluate(() => [...document.querySelector('#noto-root').shadowRoot.querySelectorAll('.consent button')].find((b) => b.textContent === '取消').click());
await sleep(600);
check('cancelling sends nothing and translates nothing', requests.length === before && (await art.$$eval('.noto-tr', (e) => e.length)) === 0);
// agree once → remembered
opt.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'noto-translate' }), artTab).catch(() => {});
await until(art, () => !!document.querySelector('#noto-root')?.shadowRoot.querySelector('.consent'), 6000);
await art.evaluate(() => [...document.querySelector('#noto-root').shadowRoot.querySelectorAll('.consent button')].find((b) => b.classList.contains('primary')).click());
await sleep(800);
const remembered = await opt.evaluate(async () => (await chrome.storage.local.get('settings')).settings.translateConsent);
check('agreement is remembered per endpoint', remembered['llm.example.test'] === true, JSON.stringify(remembered));
await art.evaluate(() => document.querySelector('#noto-root').shadowRoot.querySelector('.trpill button:last-child')?.click());
// "never translate this site"
await setSettings({ translateConsent: {}, translateExcluded: [] });
await sleep(500);
await art.reload(); await sleep(1200);
opt.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'noto-translate' }), artTab).catch(() => {});
await until(art, () => !!document.querySelector('#noto-root')?.shadowRoot.querySelector('.consent'), 6000);
await art.evaluate(() => [...document.querySelector('#noto-root').shadowRoot.querySelectorAll('.consent button')].pop().click());
await sleep(800);
const excluded = await opt.evaluate(async () => (await chrome.storage.local.get('settings')).settings.translateExcluded);
check('"never translate this site" is stored', JSON.stringify(excluded) === JSON.stringify(['127.0.0.1']), JSON.stringify(excluded));
await setSettings({ translateProviderId: 'ollama' });
await sleep(400);
opt.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'noto-translate' }), artTab).catch(() => {});
await sleep(900);
check('an excluded site is not translated even with a local model', (await art.$$eval('.noto-tr', (e) => e.length)) === 0 && /不翻譯/.test(await shadowText(art, '.notice')), await shadowText(art, '.notice'));
await setSettings({ translateExcluded: [], translateProviderId: '' });

// reader returns to the page you left
const posUrl = 'http://127.0.0.1:38080/pos-long.pdf';
{ const p = await browser.newPage(); await p.goto('http://127.0.0.1:38080/long.html'); await p.pdf({ path: out('pos-long.pdf'), format: 'A5' }); await p.close(); }
const rp = await browser.newPage();
await rp.goto(E + 'viewer/viewer.html?file=' + encodeURIComponent(posUrl));
await until(rp, () => !!window.__notoDoc, 15000);
await rp.evaluate(() => { document.querySelector('#page').value = 3; document.querySelector('#page').dispatchEvent(new Event('change')); });
await sleep(1500);
await rp.close();
const rp2 = await browser.newPage();
await rp2.goto(E + 'viewer/viewer.html?file=' + encodeURIComponent(posUrl));
const back = await until(rp2, () => document.querySelector('#page').value === '3', 15000);
check('the reader reopens the PDF on the page you left', back, await rp2.$eval('#page', (e) => e.value));
await rp2.close();

// reader asks for access to another site's PDF
const rv = await browser.newPage();
await rv.goto(E + 'viewer/viewer.html?file=' + encodeURIComponent('https://papers.example.invalid/x.pdf'));
const grant = await until(rv, () => !document.querySelector('#grant').hidden, 10000);
const grantText = await rv.evaluate(() => document.querySelector('#statusText').textContent + '|' + document.querySelector('#grantSite').textContent);
check('reader offers to grant access to a PDF on another site', grant && /papers\.example\.invalid/.test(grantText), grantText);
await rv.close();

// =====================================================================================================
// Usage and cost
// =====================================================================================================
await opt.evaluate(() => chrome.storage.local.remove('usage'));
const spawnPanel = async (tabUrlPattern) => {
  const id = await opt.evaluate(async (p) => (await chrome.tabs.query({ url: p }))[0].id, tabUrlPattern);
  const sp = await browser.newPage();
  sp.on('pageerror', (e) => console.log('[sidepanel pageerror]', e.message));
  await sp.setViewport({ width: 420, height: 900 });
  await sp.evaluateOnNewDocument((id) => { chrome.tabs.query = async () => [await chrome.tabs.get(id)]; }, id);
  await sp.goto(E + 'sidepanel/sidepanel.html');
  await sp.waitForFunction(() => /tokens/.test(document.querySelector('#docMeta').textContent), { timeout: 10000 }).catch(() => {});
  return sp;
};
await art.bringToFront();
const sp = await spawnPanel('http://127.0.0.1:38080/article.html*');
await sp.evaluate(() => [...document.querySelectorAll('#quick button')].find((b) => b.textContent === '全文摘要').click());
await sp.waitForSelector('.msg.assistant .ctxinfo', { timeout: 10000 }).catch(() => {});
const info = await sp.$eval('.msg.assistant .ctxinfo', (e) => e.textContent).catch(() => '');
check('answer shows reported tokens and a cost from the user\'s prices', /輸入 1,200 · 輸出 340 token/.test(info) && info.includes('$0.0058') && !info.includes('估算'), info);
// a server that reports nothing → estimate, flagged
await setSettings({ providers: [{ ...provs.ollama, model: 'qwen3:14b-nousage' }, provs.cloud] });
await sleep(500);
await sp.evaluate(() => [...document.querySelectorAll('#quick button')].find((b) => b.textContent === '核心貢獻').click());
await until(sp, () => document.querySelectorAll('.msg.assistant .ctxinfo').length >= 2, 10000);
const info2 = await sp.evaluate(() => [...document.querySelectorAll('.msg.assistant .ctxinfo')].pop().textContent);
check('without server counts the answer is estimated and says so', /估算/.test(info2) && /輸入 [\d,]+ · 輸出 [\d,]+ token/.test(info2), info2);
const total = await opt.evaluate(async () => { const u = (await chrome.storage.local.get('usage')).usage; const rows = Object.values(Object.values(u.days)[0]); return { calls: rows.reduce((a, r) => a + r.calls, 0), cost: rows.reduce((a, r) => a + r.cost, 0), est: rows.reduce((a, r) => a + r.est, 0) }; });
check('usage is recorded per request', total.calls >= 2 && total.cost > 0.005 && total.est >= 1, JSON.stringify(total));
await opt.reload(); await opt.waitForSelector('table.usage');
const usageUi = await opt.evaluate(() => ({ rows: [...document.querySelectorAll('table.usage')[0].rows].map((r) => [...r.cells].map((c) => c.textContent).join('|')), price: [...document.querySelectorAll('input[type=number]')].some((i) => i.value === '10') }));
check('settings page shows usage totals and the typed prices', /^今天\|[\d,]+\|[\d,]+\|\$/.test(usageUi.rows[1]) && usageUi.price, JSON.stringify(usageUi.rows));
await opt.evaluate(() => { window.confirm = () => true; document.querySelector('#usageReset').click(); });
await sleep(500);
check('usage can be cleared', await opt.evaluate(async () => !(await chrome.storage.local.get('usage')).usage));
await setSettings({ providers: Object.values(provs) });

// =====================================================================================================
// Library
// =====================================================================================================
await opt.evaluate(async () => {
  const all = await chrome.storage.local.get(null);
  await chrome.storage.local.remove(Object.keys(all).filter((k) => /^(meta|hl|chat|digest):/.test(k)));
  await chrome.storage.local.set({
    'meta:https://papers.test/transformer.pdf': { key: 'https://papers.test/transformer.pdf', title: 'Attention Is All You Need', url: 'https://papers.test/transformer.pdf', reader: true, updated: 2000 },
    'hl:https://papers.test/transformer.pdf': [{ id: 'h1', quote: 'the Transformer, based solely on attention mechanisms', color: 'yellow', page: 1, type: 'contribution', created: 1 }, { id: 'h2', quote: 'achieves 28.4 BLEU', color: 'green', page: 2, created: 2 }],
    'chat:https://papers.test/transformer.pdf': [{ role: 'user', content: 'x', action: 'summary' }, { role: 'assistant', content: 'The **Transformer** replaces recurrence with self-attention.' }],
    'meta:https://papers.test/zebrafish.html': { key: 'https://papers.test/zebrafish.html', title: 'Zebrafish fin regeneration', url: 'https://papers.test/zebrafish.html', updated: 1000 },
    'hl:https://papers.test/zebrafish.html': [{ id: 'z1', quote: 'blastema formation after amputation', color: 'pink', created: 3 }],
    'digest:abc': { notes: [{ from: 1, to: 3, text: '- Regeneration depends on the blastema' }], total: 1, complete: true, at: 5, docKey: 'https://papers.test/zebrafish.html', title: 'Zebrafish fin regeneration' }
  });
});
const lib = await browser.newPage();
lib.on('pageerror', (e) => console.log('[library pageerror]', e.message));
await lib.setViewport({ width: 1200, height: 800 });
await lib.goto(E + 'library/library.html');
await lib.waitForSelector('.doc');
const listed = await lib.$$eval('.doc .t', (e) => e.map((x) => x.textContent));
check('library lists documents that have highlights, chats or notes (most recent first)', JSON.stringify(listed) === JSON.stringify(['Attention Is All You Need', 'Zebrafish fin regeneration']), JSON.stringify(listed));
await lib.type('#q', 'blastema');
await sleep(300);
const found = await lib.evaluate(() => ({ docs: [...document.querySelectorAll('.doc .t')].map((x) => x.textContent), mark: document.querySelector('.doc mark')?.textContent, kinds: [...document.querySelectorAll('.doc .snip b')].map((b) => b.textContent) }));
check('search finds a word that is only in another paper\'s notes and highlights', JSON.stringify(found.docs) === JSON.stringify(['Zebrafish fin regeneration']) && found.mark?.toLowerCase() === 'blastema' && found.kinds.includes('螢光') && found.kinds.includes('筆記'), JSON.stringify(found));
await lib.$eval('#q', (e) => { e.value = ''; e.dispatchEvent(new Event('input')); });
await lib.type('#q', 'transformer attention');
await sleep(300);
check('every search word must match (across highlights and answers)', JSON.stringify(await lib.$$eval('.doc .t', (e) => e.map((x) => x.textContent))) === JSON.stringify(['Attention Is All You Need']));
await lib.click('.doc');
await sleep(300);
const detail = await lib.evaluate(() => ({ h2: document.querySelector('#detail h2')?.textContent, hl: document.querySelectorAll('#detail .hl').length, answer: document.querySelector('#detail .a')?.textContent, open: document.querySelector('#detail a.btn')?.href }));
check('detail shows highlights, chat and a link that opens the reader', detail.h2 === 'Attention Is All You Need' && detail.hl === 2 && /self-attention/.test(detail.answer) && detail.open.startsWith(E + 'viewer/viewer.html?file='), JSON.stringify(detail));
await lib.evaluate(() => { const orig = URL.createObjectURL; window.__md = null; URL.createObjectURL = (b) => { b.text().then((t) => (window.__md = t)); return orig(b); }; HTMLAnchorElement.prototype.click = function () { window.__file = this.download; }; });
await lib.evaluate(() => [...document.querySelectorAll('#detail .btn')].find((b) => /匯出/.test(b.textContent)).click());
await until(lib, () => window.__md, 3000);
const md = await lib.evaluate(() => ({ md: window.__md, file: window.__file }));
check('export is one Markdown file with highlights and Q&A', md.file === 'Attention Is All You Need.md' && /^# Attention Is All You Need/.test(md.md) && md.md.includes('## 螢光標記') && md.md.includes('> the Transformer, based solely on attention mechanisms') && md.md.includes('— p.1 · 貢獻') && md.md.includes('**問：** 全文摘要') && md.md.includes('self-attention'), md.md?.slice(0, 200));
await lib.evaluate(() => { window.confirm = () => true; [...document.querySelectorAll('#detail .btn')].find((b) => /刪除/.test(b.textContent)).click(); });
await sleep(500);
const left = await opt.evaluate(async () => Object.keys(await chrome.storage.local.get(null)).filter((k) => /papers\.test\/transformer/.test(k)));
check('deleting a document removes its highlights and chat', left.length === 0, JSON.stringify(left));
await lib.screenshot({ path: out('shot-library.png') });
await lib.close();

// =====================================================================================================
// First-run setup
// =====================================================================================================
await setSettings({ providers: [{ id: 'ollama', name: 'Ollama', type: 'ollama', baseUrl: 'http://localhost:11434', apiKey: '', model: '', headers: '', numCtx: 16384, think: 'auto', fixOrigin: true }], activeProviderId: 'ollama', onboarded: false });
const wel = await browser.newPage();
wel.on('pageerror', (e) => console.log('[welcome pageerror]', e.message));
await wel.goto(E + 'welcome/welcome.html');
await wel.waitForSelector('.choice');
await sleep(2200); // local server probes
check('welcome offers the model sources', (await wel.$$eval('.choice', (e) => e.length)) === 7);
check('welcome offers Ollama Cloud', (await wel.$eval('.choice[data-key="ollama-cloud"]', (e) => e.textContent)).includes('ollama.com'));
await wel.evaluate(() => document.querySelector('.choice[data-key="ollama"]').click());
await wel.$eval('#baseUrl', (e) => { e.value = 'http://127.0.0.1:31434'; });
await wel.click('#load');
await until(wel, () => document.querySelectorAll('#models option').length > 0, 8000);
const models = await wel.$$eval('#models option', (o) => o.map((x) => x.value));
check('welcome loads the model list from the server', models.includes('qwen3:14b'), JSON.stringify(models));
await wel.click('#test');
await until(wel, () => /注意力機制|✓|OK|成功/.test(document.querySelector('#testResult').textContent), 10000);
const tr = await wel.$eval('#testResult', (e) => e.textContent);
check('welcome tests the connection', !/✗/.test(tr) && tr.length > 0, tr.slice(0, 120));
await wel.screenshot({ path: out('shot-welcome.png'), fullPage: true });
await wel.evaluate(() => document.querySelector('#done').click());
await sleep(1500);
const saved = await opt.evaluate(async () => { const s = (await chrome.storage.local.get('settings')).settings; const p = s.providers.find((x) => x.id === s.activeProviderId); return { onboarded: s.onboarded, base: p.baseUrl, model: p.model, ctx: p.numCtx }; });
check('finishing saves the provider, the model and the first-run flag', saved.onboarded === true && saved.base === 'http://127.0.0.1:31434' && saved.model === 'qwen3:14b' && saved.ctx === 32768, JSON.stringify(saved));
await wel.close();
await setSettings({ providers: Object.values(provs), activeProviderId: 'ollama', onboarded: true });

// =====================================================================================================
// References
// =====================================================================================================
await sleep(400);
const doc = await browser.newPage();
doc.on('pageerror', (e) => console.log('[refs page pageerror]', e.message));
await doc.goto('http://127.0.0.1:38080/paper-refs.html');
await sleep(1200);
await doc.evaluate(async () => {
  const p = [...document.querySelectorAll('p')].find((x) => x.textContent.includes('Attention models changed'));
  const node = p.firstChild; const at = node.data.indexOf('[2]');
  const r = document.createRange(); r.setStart(node, at); r.setEnd(node, at + 3);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); await new Promise((r2) => setTimeout(r2, 200));
});
const bar = await shadowText(doc, '.bar');
check('selecting a citation adds a Reference button to the toolbar', /參考文獻/.test(bar), bar.replace(/\n/g, '|'));
const sp2 = await spawnPanel('http://127.0.0.1:38080/paper-refs.html*');
await sp2.click('#tabRefs');
await sleep(400);
const refs = await sp2.evaluate(() => ({ count: document.querySelector('#refCount').textContent, rows: [...document.querySelectorAll('#refs .ref')].map((r) => r.querySelector('.refText').textContent.slice(0, 30) + '#' + r.querySelector('.mt').textContent), links: [...document.querySelectorAll('#refs .ref')[1].querySelectorAll('a')].map((a) => a.textContent + '=' + a.href.slice(0, 40)) }));
check('references tab lists the entries with citation counts', refs.count === '(5)' && refs.rows.length === 5 && /在文中被引用 3 次/.test(refs.rows[1]) && /在文中被引用 2 次/.test(refs.rows[0] + ' ' + refs.rows[3]), JSON.stringify(refs.rows));
check('entries link to Scholar, DOI and arXiv', refs.links.some((l) => l.startsWith('Scholar=https://scholar.google.com')) && refs.links.some((l) => l.startsWith('arXiv=https://arxiv.org/abs/1706.03762')), JSON.stringify(refs.links));
await sp2.evaluate(() => [...document.querySelectorAll('#refs .ref')[1].querySelectorAll('button')].find((b) => b.textContent === '引用處').click());
const where = await sp2.evaluate(() => [...document.querySelectorAll('#refs .ref')[1].querySelectorAll('.cite')].map((c) => c.textContent.slice(0, 40)));
check('"where cited" lists the sentences that cite it', where.length === 3 && where.some((w) => w.includes('Abstract') || w.includes('recurrent') || w.includes('attention')), JSON.stringify(where));
await sp2.type('#refFilter', 'adam');
await sleep(200);
check('references can be filtered', (await sp2.$$eval('#refs .ref', (r) => r.length)) === 1);
await sp2.screenshot({ path: out('shot-refs.png') });
await sp2.close();

// =====================================================================================================
// Read aloud
// =====================================================================================================
// A stand-in for the speech engine: records what is spoken and finishes each sentence right away.
const stubSpeech = `
  window.__spoken = [];
  const synth = {
    speaking: false, paused: false, getVoices: () => [], cancel() {}, pause() { this.paused = true; }, resume() { this.paused = false; },
    speak(u) { window.__spoken.push({ text: u.text, lang: u.lang, rate: u.rate, hl: globalThis.CSS?.highlights?.get('noto-speak')?.size || 0 }); setTimeout(() => u.onend && u.onend({}), window.__delay ?? 30); },
    addEventListener() {}
  };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
`;
// 1) an answer in the side panel
const sp3 = await browser.newPage();
await sp3.setViewport({ width: 420, height: 900 });
const artId = await opt.evaluate(async () => (await chrome.tabs.query({ url: 'http://127.0.0.1:38080/article.html*' }))[0].id);
await sp3.evaluateOnNewDocument((id, stub) => { chrome.tabs.query = async () => [await chrome.tabs.get(id)]; new Function(stub)(); }, artId, stubSpeech);
await sp3.goto(E + 'sidepanel/sidepanel.html');
await sp3.waitForFunction(() => /tokens/.test(document.querySelector('#docMeta').textContent), { timeout: 10000 }).catch(() => {});
await sp3.evaluate(() => [...document.querySelectorAll('#quick button')].find((b) => b.textContent === '全文摘要').click());
await sp3.waitForSelector('.msg.assistant .tools', { timeout: 10000 }).catch(() => {});
await sp3.evaluate(() => [...document.querySelectorAll('.msg.assistant .tools button')].find((b) => b.textContent === '朗讀').click());
await until(sp3, () => window.__spoken.length >= 4, 5000);
const spoken = await sp3.evaluate(() => window.__spoken);
check('an answer is read aloud sentence by sentence, in the answer\'s language, with the sentence highlighted', spoken.length >= 3 && spoken[0].lang === 'zh-TW' && spoken[0].text.startsWith('根據 [p.1]') && spoken.every((s) => s.text.length < 200) && spoken[0].hl === 1 && !spoken.some((s) => /Attention\(Q|softmax/.test(s.text)), JSON.stringify(spoken.slice(0, 2)));
// follow-up suggestions: off by default, three clickable questions when switched on
const askQuick = async (pg) => {
  await pg.evaluate(() => [...document.querySelectorAll('#quick button')].find((b) => b.textContent === '全文摘要').click());
  await until(pg, () => !!document.querySelector('.msg.assistant .tools'), 10000);
};
await sp3.reload();
await sp3.waitForFunction(() => /tokens/.test(document.querySelector('#docMeta').textContent), { timeout: 10000 }).catch(() => {});
await askQuick(sp3);
await sleep(800);
check('follow-up suggestions are off by default', (await sp3.$$eval('.followups', (e) => e.length)) === 0);
await setSettings({ followUps: true });
await sp3.reload();
await sp3.waitForFunction(() => /tokens/.test(document.querySelector('#docMeta').textContent), { timeout: 10000 }).catch(() => {});
await sp3.evaluate(() => { document.querySelector('#thread').innerHTML = ''; });
await askQuick(sp3);
await until(sp3, () => document.querySelectorAll('.followups button').length === 3, 8000);
const fu = await sp3.$$eval('.followups button', (e) => e.map((b) => b.textContent));
check('three follow-up questions appear when switched on', fu.length === 3 && fu[0].includes('限制'), JSON.stringify(fu));
await sp3.evaluate(() => document.querySelector('.followups button').click());
await until(sp3, () => document.querySelectorAll('.msg.user').length >= 2 && !document.querySelector('.followups'), 5000);
check('clicking a suggestion asks it', (await sp3.$$eval('.msg.user', (e) => e.map((x) => x.textContent))).some((t) => t.includes('限制')));
await setSettings({ followUps: false });
// notes tab: filter, comment on a highlight, and the comment reaches the Markdown export
await sp3.evaluate(async () => {
  const { hlKey } = await import('../sidepanel/notes.js');
  const key = hlKey();
  await chrome.storage.local.set({ [key]: [{ id: 'c1', quote: 'dominant sequence transduction models', color: 'yellow', created: 1 }] });
});
await sp3.evaluate(() => document.querySelector('#tabNotes').click());
await sp3.waitForSelector('#notes .note', { timeout: 5000 }).catch(() => {});
const noteCount = await sp3.$$eval('#notes .note', (e) => e.length);
await sp3.type('#noteFilter', 'zzz-no-such-text');
await until(sp3, () => !document.querySelector('#notes .note'), 3000);
check('notes can be filtered by text', noteCount >= 1 && (await sp3.$$eval('#notes .note', (e) => e.length)) === 0 && (await sp3.$eval('#notes', (e) => e.textContent)).length > 0);
await sp3.$eval('#noteFilter', (e) => { e.value = ''; e.dispatchEvent(new Event('input')); });
await until(sp3, () => document.querySelectorAll('#notes .note').length > 0, 3000);
await sp3.evaluate(() => document.querySelector('#notes .note button.edit').click());
await sp3.type('#notes textarea.cmEdit', 'my own thought');
await sp3.keyboard.down('Control'); await sp3.keyboard.press('Enter'); await sp3.keyboard.up('Control');
await until(sp3, () => !!document.querySelector('#notes .note .cm'), 5000);
check('a comment can be added to a highlight', (await sp3.$eval('#notes .note .cm', (e) => e.textContent)) === 'my own thought');
const mdOut = await sp3.evaluate(async () => {
  const { docToMarkdown } = await import('../lib/exportmd.js');
  const { hlKey } = await import('../sidepanel/notes.js');
  const k = hlKey();
  return docToMarkdown({ title: 'T', url: '' }, { highlights: (await chrome.storage.local.get(k))[k] });
});
check('the comment is included in the Markdown export', /my own thought/.test(mdOut), mdOut.slice(0, 200));
await sp3.close();

// 2) a selection on a page, driven from the content script (stub installed in its own world)
await art.bringToFront();
await art.reload(); await sleep(1200);
const cdp2 = await art.createCDPSession();
const ctxs2 = [];
cdp2.on('Runtime.executionContextCreated', (e) => ctxs2.push(e.context));
await cdp2.send('Runtime.enable'); await sleep(400);
const iso = ctxs2.find((c) => c.origin?.startsWith('chrome-extension://'));
const inIso = async (expression) => (await cdp2.send('Runtime.evaluate', { contextId: iso.id, expression, awaitPromise: true, returnByValue: true })).result.value;
await inIso(stubSpeech);
await art.evaluate(async () => {
  const p = [...document.querySelectorAll('p')].find((x) => x.textContent.includes('dominant sequence transduction'));
  const r = document.createRange(); r.selectNodeContents(p); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); await new Promise((r2) => setTimeout(r2, 200));
});
const labels = await shadowText(art, '.bar');
check('selection toolbar has a Read button', /朗讀/.test(labels), labels.replace(/\n/g, '|'));
await art.evaluate(() => [...document.querySelector('#noto-root').shadowRoot.querySelectorAll('.bar button')].find((b) => b.textContent === '朗讀').click());
await sleep(500);
const sel = JSON.parse(await inIso('JSON.stringify(window.__spoken)'));
check('the selected paragraph is spoken sentence by sentence', sel.length >= 2 && sel.every((s) => s.lang === 'en-US') && sel[0].hl === 1, JSON.stringify(sel.map((s) => s.text.slice(0, 30))));
await art.screenshot({ path: out('shot-read.png') });

// 3) translated page: original, then translation of each paragraph
await inIso('window.__spoken.length = 0; window.__delay = 150');
await opt.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'noto-translate' }), artId).catch(() => {});
await until(art, () => document.querySelectorAll('.noto-tr:not(.loading)').length >= 3, 10000);
await art.evaluate(() => [...document.querySelector('#noto-root').shadowRoot.querySelectorAll('.trpill button')].find((b) => b.textContent === '朗讀對照').click());
await sleep(500);
const modes = await art.evaluate(() => { const m = document.querySelector('#noto-root').shadowRoot.querySelector('.speak .mode'); return m ? { hidden: m.hidden, options: [...m.options].map((o) => o.textContent) } : null; });
await sleep(600);
const paired = JSON.parse(await inIso('JSON.stringify(window.__spoken)'));
check('translated page is read original first, then its translation', paired.length >= 3 && !/^譯文/.test(paired[0].text) && /^譯文/.test(paired[1].text) && paired[1].lang === 'zh-TW' && modes && !modes.hidden && modes.options.length === 3, JSON.stringify(paired.slice(0, 3).map((s) => s.lang + ':' + s.text.slice(0, 20))) + ' ' + JSON.stringify(modes));
await art.evaluate(() => document.querySelector('#noto-root').shadowRoot.querySelector('.speak .stop')?.click());
await sleep(300);
check('the player closes with ✕', !(await shadowText(art, '.speak')));

// =====================================================================================================
// Backup and restore
// =====================================================================================================
await opt.goto(E + 'options/options.html');
await opt.waitForSelector('#backupExport');
await opt.evaluate(async () => {
  const all = await chrome.storage.local.get(null);
  await chrome.storage.local.remove(Object.keys(all).filter((k) => /^(meta|hl|chat|digest|pos):/.test(k)));
  await chrome.storage.local.set({
    'hl:https://b.test/p.pdf': [{ id: 'b1', quote: 'kept quote', color: 'yellow', note: 'my note' }, { id: 'b2', quote: 'second', color: 'pink' }],
    'chat:https://b.test/p.pdf': [{ role: 'user', content: 'q1' }, { role: 'assistant', content: 'a1' }],
    'meta:https://b.test/p.pdf': { key: 'https://b.test/p.pdf', title: 'Backup paper', updated: 9 }
  });
});
const fileText = await opt.evaluate(async () => JSON.stringify(await (await import('../lib/backup.js')).exportBackup()));
const bfile = out('noto-backup-test.json');
(await import('node:fs')).writeFileSync(bfile, fileText);
check('backup file has the data but no API key or custom header', /kept quote/.test(fileText) && !/sk-SECRET-KEY|HEADER-SECRET|sk-CLOUD/.test(fileText));
// simulate a new computer: documents gone, one highlight edited locally
await opt.evaluate(async () => {
  await chrome.storage.local.remove(['chat:https://b.test/p.pdf', 'meta:https://b.test/p.pdf']);
  await chrome.storage.local.set({ 'hl:https://b.test/p.pdf': [{ id: 'b1', quote: 'kept quote', color: 'yellow', note: 'edited here' }, { id: 'b3', quote: 'only here', color: 'green' }] });
});
await (await opt.$('#backupFile')).uploadFile(bfile);
check('choosing a backup file shows what it holds and waits for confirmation', await until(opt, () => !document.querySelector('#restoreBox').hidden && /1.*2.*2/.test(document.querySelector('#restorePreview').textContent)) && await opt.evaluate(async () => !(await chrome.storage.local.get('chat:https://b.test/p.pdf'))['chat:https://b.test/p.pdf']));
await opt.evaluate(() => document.querySelector('#restoreApply').click());
check('restore reports what it added', await until(opt, () => /2/.test(document.querySelector('#backupMsg').textContent) && document.querySelector('#restoreBox').hidden));
const restored = await opt.evaluate(async () => { const a = await chrome.storage.local.get(null); return { hl: a['hl:https://b.test/p.pdf'], chat: a['chat:https://b.test/p.pdf'], meta: a['meta:https://b.test/p.pdf'], key: a.settings.providers[0].apiKey }; });
check('restore adds missing highlights, chats and titles', restored.hl.length === 3 && restored.chat.length === 2 && restored.meta?.title === 'Backup paper', JSON.stringify(restored));
check('restore does not overwrite what is already here', restored.hl.find((h) => h.id === 'b1').note === 'edited here' && restored.hl.some((h) => h.id === 'b3') && restored.key === 'sk-SECRET-KEY');
(await import('node:fs')).writeFileSync(out('not-a-backup.json'), '{"hello":1}');
await (await opt.$('#backupFile')).uploadFile(out('not-a-backup.json'));
check('a file that is not a backup is refused with a message', await until(opt, () => /Noto/.test(document.querySelector('#backupMsg').textContent) && document.querySelector('#restoreBox').hidden));

await browser.close();
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
