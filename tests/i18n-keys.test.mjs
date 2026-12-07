// Static check of the interface strings in lib/i18n.js (no browser needed):
//   - every key exists in both Chinese and English
//   - every key used in the code exists ({ L('x') }, NotoI18n.t('x'), data-i18n*="x")
//   - _locales/en and _locales/zh_TW define the same messages, and the store description fits in 132 characters
import fs from 'node:fs';
import path from 'node:path';
import { EXT } from './lib/env.mjs';

let failures = 0;
const fail = (msg) => { failures++; console.log('FAIL ' + msg); };
const pass = (msg) => console.log('PASS ' + msg);

// Load the dictionaries by running lib/i18n.js with a minimal global environment.
globalThis.navigator ??= { language: 'en-US' };
await import(path.join(EXT, 'lib/i18n.js'));
const src = fs.readFileSync(path.join(EXT, 'lib/i18n.js'), 'utf8');
const keysOf = (block) => new Set([...block.matchAll(/'([\w.-]+)':/g)].map((m) => m[1]));
const [zhBlock, enBlock] = src.split('const en = {');
const zh = keysOf(zhBlock), en = keysOf(enBlock.split('const STRINGS')[0]);
const onlyZh = [...zh].filter((k) => !en.has(k)), onlyEn = [...en].filter((k) => !zh.has(k));
onlyZh.length || onlyEn.length ? fail(`keys missing a language — only zh: ${onlyZh}, only en: ${onlyEn}`) : pass(`${en.size} keys in both languages`);

const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['vendor', 'tests', 'node_modules', '.git', 'dist'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(js|html)$/.test(e.name) && p !== path.join(EXT, 'lib/i18n.js')) files.push(p);
  }
})(EXT);
const missing = new Set();
for (const f of files) {
  const s = fs.readFileSync(f, 'utf8');
  const used = [
    ...s.matchAll(/\bL\('([\w.-]+)'/g),
    ...s.matchAll(/NotoI18n\.t\('([\w.-]+)'/g),
    ...s.matchAll(/data-i18n(?:-\w+)?="([\w.-]+)"/g)
  ].map((m) => m[1]).filter((k) => !k.endsWith('.')); // 'qa.' + key style prefixes are checked below
  for (const k of used) if (!en.has(k)) missing.add(`${k} (${path.relative(EXT, f)})`);
}
missing.size ? fail('keys used in code but not defined: ' + [...missing].join(', ')) : pass(`all keys used in ${files.length} files are defined`);

// Keys built at runtime from a prefix.
const dynamic = {
  'qa.': ['summary', 'contrib', 'method', 'results', 'limits', 'terms'],
  'hl.type.': ['contribution', 'method', 'result', 'limitation'],
  'o.type.': ['ollama', 'openai', 'anthropic'],
  'pop.title.': ['explain', 'translate', 'explainImage', 'ask', 'default'],
  'menu.': ['explain', 'translate', 'ask', 'dock', 'translatePage', 'explainImage', 'openPdfLink', 'openPdfPage'],
  'w.where.': ['ollama', 'lmstudio', 'vllm', 'openai', 'anthropic', 'custom-openai'],
  'o.usage': ['Today', 'Month', 'All', 'In', 'Out', 'Cost', 'ByModel', 'Calls', 'Reset', 'ResetConfirm'],
  'o.access': ['On', 'Off', 'Grant', 'Revoke', 'Denied'],
  'spk.': ['aria', 'pause', 'resume', 'prev', 'next', 'stop', 'rate', 'mode', 'both', 'orig', 'trans', 'pairs', 'pairsTip', 'none', 'read', 'readStop'],
  'preset.': ['ollama', 'vllm', 'lmstudio', 'openai', 'anthropic', 'custom-openai', 'custom-anthropic']
};
const dynMissing = Object.entries(dynamic).flatMap(([p, ks]) => ks.map((k) => p + k)).filter((k) => !en.has(k));
dynMissing.length ? fail('runtime keys missing: ' + dynMissing.join(', ')) : pass('runtime-built keys are defined');

// No hard-coded Chinese in user-visible code. Language names, regular expressions (language detection)
// and model-facing prompts are the legitimate exceptions and are listed here.
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
const cjkAllowed = [
  /\/.*[\u3040-\u9fff].*\/[gimsuy]*[.,;)]/, // regex literal
  /繁體中文|简体中文|日本語|한국어/,                // language names
  /=\s*\/\[.*\]\/[gimsuy]*;/,                 // character-class constants
  /^\s*(\/\/|\*|\/\*|<!--)/,                  // comments
  /class="ic">文<|關於文中這段文字/                              // prompt sent to the model
];
const cjkHits = [];
for (const f of files) {
  if (/store[\\/]|lib[\\/](prompts|trcore)\.js$/.test(f)) continue; // prompts are instructions for the model, not interface text
  fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
    if (CJK.test(line) && !cjkAllowed.some((re) => re.test(line))) cjkHits.push(`${path.relative(EXT, f)}:${i + 1}`);
  });
}
cjkHits.length ? fail('hard-coded CJK text (move it to lib/i18n.js): ' + cjkHits.join(', ')) : pass('no hard-coded CJK text in the interface code');

// Chrome's own locale files (extension name, store description, shortcut descriptions).
const loc = (l) => JSON.parse(fs.readFileSync(path.join(EXT, '_locales', l, 'messages.json'), 'utf8'));
const le = loc('en'), lz = loc('zh_TW');
const diff = [...Object.keys(le).filter((k) => !(k in lz)), ...Object.keys(lz).filter((k) => !(k in le))];
diff.length ? fail('_locales differ: ' + diff.join(', ')) : pass('_locales/en and _locales/zh_TW define the same messages');
for (const [l, m] of [['en', le], ['zh_TW', lz]]) {
  const d = m.extDescription.message.length, n = m.extName.message.length;
  d > 132 ? fail(`${l} description is ${d} characters (store limit 132)`) : pass(`${l} description ${d}/132 characters`);
  n > 75 ? fail(`${l} name is ${n} characters (limit 75)`) : pass(`${l} name ${n}/75 characters`);
}
const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
const refs = JSON.stringify(manifest).match(/__MSG_(\w+)__/g).map((x) => x.slice(6, -2));
const undef = refs.filter((k) => !(k in le));
undef.length ? fail('manifest uses undefined messages: ' + undef.join(', ')) : pass('manifest messages are defined');

process.exit(failures ? 1 : 0);
