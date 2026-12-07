/* global NotoDocKey, NotoSpeech */
// Pure-logic checks that need no browser: document keys, prices, local-address detection, sentence splitting,
// Markdown export.
import '../lib/dockey.js';
import '../lib/speech.js';
import { isLocalUrl, publicSettings, DEFAULT_SETTINGS } from '../lib/storage.js';
import { costOf, formatCost, summarize } from '../lib/usage.js';

let failures = 0;
const check = (name, ok, detail = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  → ' + detail : '')); if (!ok) failures++; };

// ---- document keys
const k = (u) => NotoDocKey.keyFromUrl(u);
check('key drops #fragment, credentials and token-like parameters', k('https://user:pw@host.test/p.pdf?id=7&token=SECRET&X-Amz-Signature=abc&utm_source=x&sig=zz#page=3') === 'https://host.test/p.pdf?id=7', k('https://user:pw@host.test/p.pdf?id=7&token=SECRET&X-Amz-Signature=abc&utm_source=x&sig=zz#page=3'));
check('key keeps ordinary query parameters', k('https://openreview.net/forum?id=abc123') === 'https://openreview.net/forum?id=abc123');
check('reader URL and original URL share a key', k('chrome-extension://abc/viewer/viewer.html?file=' + encodeURIComponent('https://h.test/a.pdf?token=t')) === k('https://h.test/a.pdf'));
check('local files keep their name', k('chrome-extension://abc/viewer/viewer.html?name=my%20paper.pdf') === 'local:my paper.pdf');

// ---- local vs cloud endpoints
const local = ['http://localhost:11434', 'http://127.0.0.1:8000/v1', 'http://192.168.1.20:1234', 'http://10.0.0.5', 'http://172.20.1.1', 'http://[::1]:8080', 'http://mybox.local:11434', 'http://100.101.2.3:11434'];
const cloud = ['https://api.openai.com/v1', 'https://api.anthropic.com', 'https://llm.company.com/v1', 'http://172.32.0.1', 'http://8.8.8.8'];
check('private addresses count as local', local.every(isLocalUrl), local.filter((u) => !isLocalUrl(u)).join(' '));
check('internet addresses count as cloud', cloud.every((u) => !isLocalUrl(u)), cloud.filter(isLocalUrl).join(' '));

// ---- what content scripts may see
const pub = publicSettings({ ...DEFAULT_SETTINGS, providers: [{ id: 'a', name: 'OpenAI', type: 'openai', baseUrl: 'https://user:pw@api.openai.com/v1', apiKey: 'sk-SECRET', headers: 'Authorization: Bearer SECRET', model: 'gpt' }], activeProviderId: 'a' });
const json = JSON.stringify(pub);
check('public settings carry no keys, headers or URLs', !/SECRET|pw@|api\.openai\.com\/v1|Authorization/.test(json), json.slice(0, 160));
check('public settings flag cloud endpoints', pub.providers[0].cloud === true && pub.providers[0].host === 'api.openai.com');

// ---- prices
check('cost = tokens × price per million', Math.abs(costOf({ priceIn: 2, priceOut: 10 }, 1200, 340) - 0.0058) < 1e-9);
check('no prices → no cost', costOf({}, 1000, 1000) === null && formatCost(null) === '');
check('cost formatting', formatCost(0.0058, '$') === '$0.0058' && formatCost(1.234, 'NT$') === 'NT$1.23' && formatCost(0.5) === '$0.500');
const usage = { days: { '2026-12-01': { 'p|m': { name: 'P', model: 'm', in: 100, out: 50, calls: 1, cost: 0.5, priced: true } }, '2026-11-30': { 'p|m': { name: 'P', model: 'm', in: 10, out: 5, calls: 1, cost: 0, priced: false } } } };
const s = summarize(usage, (d) => d.startsWith('2026-12'));
check('usage totals by period', s.total.in === 100 && s.total.out === 50 && s.total.calls === 1 && s.rows.length === 1 && summarize(usage, () => true).total.in === 110);

// ---- sentences for read-aloud
const sents = NotoSpeech.sentences('We use e.g. Adam [4]. See Fig. 3 for details. 這是第一句。這是第二句！Is it done? Yes.');
check('sentences: abbreviations stay in one sentence, CJK punctuation splits', sents.length === 6 && /^We use e\.g\. Adam/.test(sents[0].text) && /^See Fig\. 3/.test(sents[1].text), JSON.stringify(sents.map((x) => x.text)));
check('language detection picks a voice language', NotoSpeech.langOf('這是中文的句子，內容很長') === 'zh-TW' && NotoSpeech.langOf('An English sentence.') === 'en-US' && NotoSpeech.langOf('これは日本語の文です') === 'ja-JP');

if (failures) { console.log(`${failures} failed`); process.exit(1); }
console.log('all unit checks passed');
