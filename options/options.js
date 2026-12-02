import { getSettings, saveSettings, PRESETS, newId } from '../lib/storage.js';

const L = (k, v) => globalThis.NotoI18n.t(k, v);
const $ = (id) => document.getElementById(id);
const TYPES = ['ollama', 'openai', 'anthropic'];
let settings;
let savedTimer = 0;

async function save(patch) {
  settings = await saveSettings(patch);
  $('saved').classList.add('on');
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => $('saved').classList.remove('on'), 1100);
}

function field(label, input, cls = '', small = '') {
  const l = document.createElement('label');
  if (cls) l.className = cls;
  l.append(label);
  if (small) { const s = document.createElement('small'); s.textContent = '　' + small; l.append(s); }
  l.append(input);
  return l;
}

function input(type, value, placeholder = '') {
  const i = document.createElement('input');
  i.type = type;
  i.value = value ?? '';
  i.placeholder = placeholder;
  i.spellcheck = false;
  i.autocomplete = 'off';
  return i;
}

function providerCard(p) {
  const card = document.createElement('div');
  card.className = 'card' + (p.id === settings.activeProviderId ? ' active' : '');
  const update = async (patch) => {
    Object.assign(p, patch);
    await save({ providers: settings.providers.map((x) => (x.id === p.id ? p : x)) });
  };

  const top = document.createElement('div');
  top.className = 'top';
  const name = input('text', p.name);
  name.setAttribute('aria-label', L('o.name'));
  name.onchange = () => update({ name: name.value.trim() || p.name });
  const badge = document.createElement('span');
  badge.className = 'badge';
  badge.textContent = p.id === settings.activeProviderId ? L('o.active') : L('o.type.' + p.type);
  top.append(name, badge);

  const grid = document.createElement('div');
  grid.className = 'grid';

  const type = document.createElement('select');
  for (const v of TYPES) type.append(new Option(L('o.type.' + v), v, false, v === p.type));
  type.onchange = async () => { await update({ type: type.value }); render(); };

  const base = input('url', p.baseUrl, p.type === 'anthropic' ? 'https://api.anthropic.com' : p.type === 'ollama' ? 'http://localhost:11434' : 'https://…/v1');
  base.onchange = () => update({ baseUrl: base.value.trim() });

  const key = input('password', p.apiKey, p.type === 'ollama' ? L('o.keyPhOllama') : L('o.keyPh'));
  key.onchange = () => update({ apiKey: key.value.trim() });

  const modelWrap = document.createElement('div');
  modelWrap.className = 'modelRow';
  const model = input('text', p.model, L('o.modelPh'));
  const listId = 'dl-' + p.id;
  model.setAttribute('list', listId);
  const dl = document.createElement('datalist');
  dl.id = listId;
  model.onchange = () => update({ model: model.value.trim() });
  const fetchBtn = document.createElement('button');
  fetchBtn.className = 'btn sm';
  fetchBtn.textContent = L('o.loadList');
  modelWrap.append(model, fetchBtn, dl);
  const modelLabel = document.createElement('label');
  modelLabel.className = 'full';
  modelLabel.append(L('o.model'), modelWrap);

  grid.append(field(L('o.apiFormat'), type), field('Base URL', base), field('API Key', key, 'full'), modelLabel);

  // Context window: decides when a paper is too long and has to be read in parts.
  const ctxKey = p.type === 'ollama' ? 'numCtx' : 'ctx';
  const ctxDefault = p.type === 'ollama' ? 16384 : p.type === 'anthropic' ? 200000 : /api\.openai\.com/.test(p.baseUrl) ? 128000 : 32768;
  const ctxRow = document.createElement('div');
  ctxRow.className = 'modelRow';
  const ctx = input('number', p[ctxKey] || ctxDefault);
  ctx.min = 2048; ctx.step = 1024;
  ctx.onchange = () => update({ [ctxKey]: Number(ctx.value) || 0 });
  const detect = document.createElement('button');
  detect.className = 'btn sm';
  detect.textContent = L('o.detect');
  detect.title = L('o.detectTip');
  ctxRow.append(ctx);
  if (p.type !== 'anthropic') ctxRow.append(detect);
  const ctxLabel = document.createElement('label');
  ctxLabel.append(p.type === 'ollama' ? L('o.ctxOllama') : L('o.ctx'), ctxRow);
  const thinkSel = document.createElement('select');
  for (const [v, t] of [['auto', L('o.thinkAuto')], ['off', L('o.thinkOff')]]) thinkSel.append(new Option(t, v, false, (p.think || 'auto') === v));
  thinkSel.onchange = () => update({ think: thinkSel.value });
  grid.append(ctxLabel, field(L('o.think'), thinkSel));
  const ctxHint = document.createElement('div');
  ctxHint.className = 'hint full';
  ctxHint.textContent = p.type === 'ollama'
    ? L('o.ctxHintOllama')
    : L('o.ctxHint');
  grid.append(ctxHint);

  const headers = document.createElement('textarea');
  headers.rows = 2;
  headers.value = p.headers || '';
  headers.placeholder = L('o.headersPh');
  headers.spellcheck = false;
  headers.onchange = () => update({ headers: headers.value });
  grid.append(field(L('o.headers'), headers, 'full', L('o.headersHint')));

  const fix = document.createElement('input');
  fix.type = 'checkbox';
  fix.checked = !!p.fixOrigin;
  fix.onchange = () => update({ fixOrigin: fix.checked });
  const fixL = document.createElement('label');
  fixL.className = 'check full';
  const fixT = document.createElement('span');
  fixT.textContent = L('o.fixOrigin');
  fixL.append(fix, fixT);
  grid.append(fixL);

  const actions = document.createElement('div');
  actions.className = 'actions';
  const result = document.createElement('div');
  result.className = 'result';
  const show = (ok, text) => { result.className = 'result ' + (ok ? 'ok' : 'bad'); result.textContent = text; };

  const use = document.createElement('button');
  use.className = 'btn primary sm';
  use.textContent = L('o.setActive');
  use.disabled = p.id === settings.activeProviderId;
  use.onclick = async () => { await save({ activeProviderId: p.id }); render(); };

  const test = document.createElement('button');
  test.className = 'btn sm';
  test.textContent = L('o.test');
  test.onclick = async () => {
    show(true, L('o.testing'));
    const r = await chrome.runtime.sendMessage({ type: 'testProvider', provider: p });
    if (!r.ok) return show(false, '✗ ' + r.error);
    const secs = (r.ms / 1000).toFixed(1);
    if (!r.text && r.thought) return show(false, L('o.thinkOnlyResult', { n: r.thought, s: secs }));
    show(true, L('o.testOk', { s: secs, text: r.text || L('o.emptyReply') }) + (r.thought ? L('o.reasoningNote', { n: r.thought }) : ''));
  };

  detect.onclick = async () => {
    show(true, L('o.detecting'));
    const r = await chrome.runtime.sendMessage({ type: 'detectContext', provider: p });
    if (!r.ok) return show(false, '✗ ' + r.error);
    if (!r.tokens) return show(false, L('o.noCtx'));
    const suggested = p.type === 'ollama' ? Math.min(r.tokens, 32768) : r.tokens;
    ctx.value = suggested;
    await update({ [ctxKey]: suggested });
    show(true, p.type === 'ollama'
      ? L('o.ctxSetOllama', { max: r.tokens.toLocaleString(), v: suggested.toLocaleString() })
      : L('o.ctxSet', { v: r.tokens.toLocaleString() }));
  };

  fetchBtn.onclick = async () => {
    show(true, L('o.loadingModels'));
    const r = await chrome.runtime.sendMessage({ type: 'listModels', provider: p });
    if (!r.ok) return show(false, '✗ ' + r.error);
    dl.textContent = '';
    for (const m of r.models) dl.append(new Option(m, m));
    show(true, L('o.foundModels', { n: r.models.length }) + (r.models.length ? L('o.listSep') + r.models.slice(0, 12).join(L('o.listJoin')) + (r.models.length > 12 ? '…' : '') : ''));
    if (!p.model && r.models.length === 1) { model.value = r.models[0]; update({ model: r.models[0] }); }
    else model.focus();
  };

  const del = document.createElement('button');
  del.className = 'btn ghost sm';
  del.textContent = L('o.delete');
  del.style.marginLeft = 'auto';
  del.disabled = settings.providers.length <= 1;
  del.onclick = async () => {
    if (!confirm(L('o.deleteConfirm', { name: p.name }))) return;
    const providers = settings.providers.filter((x) => x.id !== p.id);
    await save({ providers, activeProviderId: settings.activeProviderId === p.id ? providers[0].id : settings.activeProviderId });
    render();
  };

  actions.append(use, test, del, result);
  card.append(top, grid, actions);
  return card;
}

function render() {
  const box = $('providers');
  box.textContent = '';
  for (const p of settings.providers) box.append(providerCard(p));
}

function bind(id, key, parse = (v) => v) {
  const el = $(id);
  if (el.type === 'checkbox') { el.checked = !!settings[key]; el.onchange = () => save({ [key]: el.checked }); }
  else { el.value = settings[key]; el.onchange = () => save({ [key]: parse(el.value) }); }
}

async function init() {
  await globalThis.NotoI18n.ready;
  globalThis.NotoI18n.apply();
  document.title = L('o.title');
  settings = await getSettings();
  $('uiLang').value = settings.uiLang || 'auto';
  $('uiLang').onchange = async (e) => { await save({ uiLang: e.target.value }); location.reload(); };
  for (const p of PRESETS) $('preset').append(new Option(L('preset.' + p.key), p.key));
  $('add').onclick = async () => {
    const preset = PRESETS.find((x) => x.key === $('preset').value);
    const p = { id: newId(), name: L('preset.' + preset.key), type: preset.type, baseUrl: preset.baseUrl, apiKey: '', model: preset.model, headers: '', think: 'auto', fixOrigin: !!preset.fixOrigin };
    if (preset.numCtx) p.numCtx = preset.numCtx;
    if (preset.ctx) p.ctx = preset.ctx;
    await save({ providers: [...settings.providers, p] });
    render();
    $('providers').lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  render();
  const num = (min, max, d) => (v) => { const n = Number(v); return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : d; };
  bind('language', 'language', (v) => v.trim() || (globalThis.NotoI18n.lang === 'zh' ? '繁體中文' : 'English'));
  bind('level', 'level');
  bind('temperature', 'temperature', num(0, 2, 0.3));
  bind('maxTokens', 'maxTokens', num(256, 64000, 4096));
  bind('translateLang', 'translateLang', (v) => v.trim());
  bind('translateModel', 'translateModel', (v) => v.trim());
  const tp = $('translateProviderId');
  tp.append(new Option(L('o.trSame'), ''));
  for (const p of settings.providers) tp.append(new Option(p.name, p.id, false, p.id === settings.translateProviderId));
  tp.onchange = () => save({ translateProviderId: tp.value });
  bind('customPrompt', 'customPrompt');
  bind('pdfOpenMode', 'pdfOpenMode');
  bind('fabMode', 'fabMode');
}

init();
