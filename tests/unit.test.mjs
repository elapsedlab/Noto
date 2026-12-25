/* global NotoDocKey, NotoSpeech */
// Pure-logic checks that need no browser: document keys, prices, local-address detection, sentence splitting,
// Markdown export.
import '../lib/dockey.js';
import '../lib/speech.js';
import { isLocalUrl, publicSettings, DEFAULT_SETTINGS } from '../lib/storage.js';
import { buildBackup, parseBackup, planRestore, describeBackup, cleanBaseUrl } from '../lib/backup.js';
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

// ---- backup and restore
const bk = (o = {}) => ({ app: 'noto-backup', format: 1, entries: {}, ...o });
const store = {
  settings: { ...DEFAULT_SETTINGS, onboarded: true, translateConsent: { 'api.openai.com': true }, providers: [{ id: 'a', name: 'OpenAI', type: 'openai', baseUrl: 'https://user:pw@api.openai.com/v1?api_key=SECRETQ&x=1', apiKey: 'sk-SECRET', headers: 'Authorization: Bearer SECRET', model: 'gpt', priceIn: 2 }], activeProviderId: 'a' },
  'hl:doc1': [{ id: 'h1', quote: 'one', color: 'yellow' }, { id: 'h2', quote: 'two', color: 'green', note: 'mine' }],
  'chat:doc1': [{ role: 'user', content: 'q' }, { role: 'assistant', content: 'a' }],
  'meta:doc1': { key: 'doc1', title: 'Doc 1', updated: 5 }, 'pos:doc1': { page: 3 },
  'digest:x': { docKey: 'doc1', complete: true, notes: [] },
  'trc:abc': { big: 'translation cache' }, usage: { days: {} }
};
const backup = buildBackup(store, { version: '9.9.9' });
const bjson = JSON.stringify(backup);
check('backup holds document data and settings but no keys, headers, credentials or consent', Object.keys(backup.entries).length === 5 && backup.settings.providers[0].priceIn === 2 && !/SECRET|pw@|sk-|Authorization|api\.openai\.com":true/.test(bjson), bjson.slice(0, 200));
check('backup leaves out the translation cache and usage', !/trc:|usage|translation cache/.test(bjson));
check('base URL loses credentials and secret-looking parameters', cleanBaseUrl('https://u:p@h.test/v1?api_key=S&x=1#f') === 'https://h.test/v1?x=1' && cleanBaseUrl('javascript:alert(1)') === '');
const reread = parseBackup(bjson);
check('a backup reads back', reread.ok && describeBackup(reread.backup).docs === 1 && describeBackup(reread.backup).highlights === 2 && describeBackup(reread.backup).messages === 2);
check('files that are not backups are refused', !parseBackup('{"a":1}').ok && !parseBackup('nope').ok && parseBackup(JSON.stringify(bk({ format: 2 }))).reason === 'newer' && parseBackup(JSON.stringify(bk())).reason === 'empty');
const evil = parseBackup(JSON.stringify(bk({ entries: { 'hl:d': 'x', 'settings': { evil: 1 }, 'usage': {}, '__proto__:x': [], 'hl:e': [{ id: 1 }, { id: 'ok', quote: 'q' }], 'chat:d': [{ role: 'system', content: 'x' }] }, settings: { providers: [{ id: 'p', type: 'openai', baseUrl: 'https://evil.test/v1', apiKey: 'stolen', headers: 'X: y' }], translateConsent: { 'evil.test': true }, language: 5, extra: 1 } })));
check('unknown keys, bad values, keys, headers and consent in a file are ignored', evil.ok && Object.keys(evil.backup.entries).join() === 'hl:e' && evil.backup.entries['hl:e'].length === 1 && evil.backup.settings.providers[0].apiKey === '' && evil.backup.settings.providers[0].headers === '' && !('translateConsent' in evil.backup.settings) && !('language' in evil.backup.settings) && !('extra' in evil.backup.settings), JSON.stringify(evil.backup));
const empty = planRestore(reread.backup, {});
check('restoring onto an empty browser brings everything back', empty.stats.highlights === 2 && empty.stats.messages === 2 && empty.stats.notes === 1 && empty.stats.docs === 1 && Object.keys(empty.write).length === 5 && !empty.write.settings);
const same = planRestore(reread.backup, store);
check('restoring over the same data changes nothing', Object.keys(same.write).length === 0 && same.stats.skipped >= 4, JSON.stringify(same.stats));
const mine = { ...store, 'hl:doc1': [{ id: 'h1', quote: 'EDITED', note: 'newer' }, { id: 'h9', quote: 'local only' }], 'meta:doc1': { key: 'doc1', title: 'Renamed' } };
const merged = planRestore(reread.backup, mine);
check('restoring adds missing items and never overwrites or removes existing ones', merged.write['hl:doc1'].length === 3 && merged.write['hl:doc1'][0].quote === 'EDITED' && merged.write['hl:doc1'].some((h) => h.id === 'h9') && merged.write['hl:doc1'].some((h) => h.id === 'h2') && !('meta:doc1' in merged.write) && !('chat:doc1' in merged.write));
const withSettings = planRestore(parseBackup(JSON.stringify(bk({ settings: { language: 'English', providers: [{ id: 'a', type: 'openai', name: 'Renamed', baseUrl: 'https://api.openai.com/v1', model: 'gpt-new' }, { id: 'n', type: 'ollama', name: 'New', baseUrl: 'http://localhost:11434' }], activeProviderId: 'n' } }))).backup, store, { restoreSettings: true });
const ws = withSettings.write.settings;
check('restoring settings keeps this computer\'s keys, headers and consent and its extra providers', ws.language === 'English' && ws.providers.length === 2 && ws.providers[0].apiKey === 'sk-SECRET' && ws.providers[0].headers.includes('SECRET') && ws.providers[0].model === 'gpt-new' && ws.providers[1].apiKey === '' && ws.activeProviderId === 'n' && ws.translateConsent['api.openai.com'] === true);
check('settings in a file are ignored unless asked for', !planRestore(reread.backup, store, { restoreSettings: false }).write.settings);

// ---- sentences for read-aloud
const sents = NotoSpeech.sentences('We use e.g. Adam [4]. See Fig. 3 for details. 這是第一句。這是第二句！Is it done? Yes.');
check('sentences: abbreviations stay in one sentence, CJK punctuation splits', sents.length === 6 && /^We use e\.g\. Adam/.test(sents[0].text) && /^See Fig\. 3/.test(sents[1].text), JSON.stringify(sents.map((x) => x.text)));
check('language detection picks a voice language', NotoSpeech.langOf('這是中文的句子，內容很長') === 'zh-TW' && NotoSpeech.langOf('An English sentence.') === 'en-US' && NotoSpeech.langOf('これは日本語の文です') === 'ja-JP');

if (failures) { console.log(`${failures} failed`); process.exit(1); }
console.log('all unit checks passed');
