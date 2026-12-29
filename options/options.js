import { getSettings, saveSettings, PRESETS, newId } from '../lib/storage.js';
import { requestAccess, requestAutoPdf, hasAllSites, requestAllSites } from '../lib/perms.js';
import { exportBackup, downloadBackup, parseBackup, describeBackup, applyRestore, MAX_BACKUP_BYTES } from '../lib/backup.js';
import { loadUsage, resetUsage, summarize, formatCost, today, thisMonth } from '../lib/usage.js';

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
  base.onchange = () => { update({ baseUrl: base.value.trim() }); requestAccess(base.value.trim()); };

  const key = input('password', p.apiKey, p.type === 'ollama' ? (/^https?:\/\/(www\.)?ollama\.com(\/|$)/i.test(p.baseUrl) ? L('o.keyPhOllamaCloud') : L('o.keyPhOllama')) : L('o.keyPh'));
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

  // Prices (per 1M tokens) are typed in by the user; they only feed the usage and cost display.
  const price = (key) => {
    const i = input('number', p[key] || '');
    i.min = 0; i.step = 'any'; i.placeholder = '0';
    i.onchange = () => update({ [key]: Math.max(0, Number(i.value) || 0) });
    return i;
  };
  grid.append(field(L('o.priceIn', { c: settings.currency }), price('priceIn')), field(L('o.priceOut', { c: settings.currency }), price('priceOut')));
  const priceHint = document.createElement('div');
  priceHint.className = 'hint full';
  priceHint.textContent = L('o.priceHint');
  grid.append(priceHint);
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
  // Hosts beyond localhost / the OpenAI and Anthropic APIs need the user's approval (a browser prompt).
  const access = async () => {
    if (await requestAccess(p.baseUrl)) return true;
    show(false, L('o.accessDenied', { host: (() => { try { return new URL(p.baseUrl).host; } catch { return p.baseUrl; } })() }));
    return false;
  };

  test.onclick = async () => {
    if (!(await access())) return;
    show(true, L('o.testing'));
    const r = await chrome.runtime.sendMessage({ type: 'testProvider', provider: p });
    if (!r.ok) return show(false, '✗ ' + r.error);
    const secs = (r.ms / 1000).toFixed(1);
    if (!r.text && r.thought) return show(false, L('o.thinkOnlyResult', { n: r.thought, s: secs }));
    show(true, L('o.testOk', { s: secs, text: r.text || L('o.emptyReply') }) + (r.thought ? L('o.reasoningNote', { n: r.thought }) : ''));
  };

  detect.onclick = async () => {
    if (!(await access())) return;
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
    if (!(await access())) return;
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
  bind('translateLayout', 'translateLayout');
  const tp = $('translateProviderId');
  tp.append(new Option(L('o.trSame'), ''));
  for (const p of settings.providers) tp.append(new Option(p.name, p.id, false, p.id === settings.translateProviderId));
  tp.onchange = () => save({ translateProviderId: tp.value });
  bind('customPrompt', 'customPrompt');
  bind('fabMode', 'fabMode');
  bind('followUps', 'followUps');
  bind('currency', 'currency', (v) => v.trim().slice(0, 6) || '$');

  // Automatic PDF opening watches every navigation, so it asks for the optional webRequest + site access.
  const pdf = $('pdfOpenMode');
  pdf.value = settings.pdfOpenMode;
  pdf.onchange = async () => {
    if (pdf.value === 'auto' && !(await requestAutoPdf())) {
      pdf.value = settings.pdfOpenMode === 'auto' ? 'button' : settings.pdfOpenMode;
      return;
    }
    save({ pdfOpenMode: pdf.value });
  };

  initPrivacy();
  initAccess();
  initUsage();
  setupBackup();
}

// ---------- privacy: where page translation may run ----------

function initPrivacy() {
  const ex = $('translateExcluded');
  ex.value = (settings.translateExcluded || []).join('\n');
  ex.onchange = () => {
    const list = [...new Set(ex.value.split(/[\s,]+/).map((h) => h.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')).filter(Boolean))];
    ex.value = list.join('\n');
    save({ translateExcluded: list });
  };
  const box = $('consentList');
  const draw = () => {
    box.textContent = '';
    const hosts = Object.keys(settings.translateConsent || {});
    $('consentNone').hidden = hosts.length > 0;
    for (const h of hosts) {
      const row = document.createElement('div');
      row.className = 'consentRow';
      const name = document.createElement('code');
      name.textContent = h;
      const revoke = document.createElement('button');
      revoke.className = 'btn ghost sm';
      revoke.textContent = L('o.consentRevoke');
      revoke.onclick = async () => {
        const rest = { ...settings.translateConsent };
        delete rest[h];
        await save({ translateConsent: rest });
        draw();
      };
      row.append(name, revoke);
      box.append(row);
    }
  };
  draw();
}

// ---------- site access (optional host permissions) ----------

async function initAccess() {
  const state = $('accessState');
  const btn = $('accessAll');
  const sync = async () => {
    const on = await hasAllSites();
    state.textContent = L(on ? 'o.accessOn' : 'o.accessOff');
    btn.textContent = L(on ? 'o.accessRevoke' : 'o.accessGrant');
    btn.onclick = async () => {
      if (on) await chrome.permissions.remove({ origins: ['http://*/*', 'https://*/*'] });
      else await requestAllSites();
      sync();
    };
  };
  sync();
}

// ---------- usage and cost ----------

async function initUsage() {
  const draw = async () => {
    const usage = await loadUsage();
    const cur = settings.currency || '$';
    const periods = [['o.usageToday', (d) => d === today()], ['o.usageMonth', (d) => d.startsWith(thisMonth())], ['o.usageAll', () => true]];
    const box = $('usageBox');
    box.textContent = '';
    const table = document.createElement('table');
    table.className = 'usage';
    const head = table.createTHead().insertRow();
    for (const h of ['', 'o.usageIn', 'o.usageOut', 'o.usageCost']) { const th = document.createElement('th'); th.textContent = h ? L(h) : ''; head.append(th); }
    const body = table.createTBody();
    for (const [label, pick] of periods) {
      const { total } = summarize(usage, pick);
      const tr = body.insertRow();
      tr.insertCell().textContent = L(label);
      tr.insertCell().textContent = total.in.toLocaleString();
      tr.insertCell().textContent = total.out.toLocaleString();
      tr.insertCell().textContent = total.priced ? formatCost(total.cost, cur) : '—';
    }
    box.append(table);
    const { rows } = summarize(usage, thisMonth().length ? (d) => d.startsWith(thisMonth()) : () => true);
    if (rows.length) {
      const h = document.createElement('div');
      h.className = 'hint';
      h.style.marginTop = '10px';
      h.textContent = L('o.usageByModel');
      const t2 = document.createElement('table');
      t2.className = 'usage';
      const b2 = t2.createTBody();
      for (const r of rows) {
        const tr = b2.insertRow();
        tr.insertCell().textContent = r.name + (r.model ? ' · ' + r.model : '');
        tr.insertCell().textContent = L('o.usageCalls', { n: r.calls });
        tr.insertCell().textContent = (r.in + r.out).toLocaleString();
        tr.insertCell().textContent = r.priced ? formatCost(r.cost, cur) : '—';
      }
      box.append(h, t2);
    }
  };
  $('usageReset').onclick = async () => { if (confirm(L('o.usageResetConfirm'))) { await resetUsage(); draw(); } };
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.usage) draw(); });
  draw();
}

init();

// ---------- backup and restore ----------

function setupBackup() {
  const msg = (text) => { $('backupMsg').textContent = text; };
  msg(sessionStorage.getItem('noto-backup-msg') || '');
  sessionStorage.removeItem('noto-backup-msg');
  let pending = null;   // parsed backup waiting for confirmation
  const closeBox = () => { pending = null; $('restoreBox').hidden = true; $('backupFile').value = ''; };

  $('backupExport').onclick = async () => {
    closeBox();
    const backup = await exportBackup();
    downloadBackup(backup);
    msg(L('o.backupExported', { docs: describeBackup(backup).docs }));
  };
  $('backupImport').onclick = () => { msg(''); $('backupFile').click(); };
  $('backupFile').onchange = async () => {
    const file = $('backupFile').files[0];
    if (!file) return;
    closeBox();
    if (file.size > MAX_BACKUP_BYTES) return msg(L('o.backupTooBig'));
    const r = parseBackup(await file.text());
    if (!r.ok) return msg(L({ notBackup: 'o.backupBad', newer: 'o.backupNewer', empty: 'o.backupEmpty' }[r.reason]));
    pending = r.backup;
    const d = describeBackup(pending);
    $('restorePreview').textContent = L('o.backupPreview', { docs: d.docs, hl: d.highlights, msg: d.messages })
      + (d.createdAt && !isNaN(Date.parse(d.createdAt)) ? ' ' + L('o.backupDate', { date: new Date(d.createdAt).toLocaleString() }) : '');
    $('restoreSettingsRow').hidden = !d.hasSettings;
    $('restoreSettings').checked = d.hasSettings && !settings.onboarded;   // a fresh install usually wants them; an existing one asks first
    const hosts = [...new Set((pending.settings?.providers || []).map((p) => { try { return new URL(p.baseUrl).host; } catch { return ''; } }).filter(Boolean))];
    $('restoreProviders').textContent = hosts.length ? L('o.backupProviders', { list: hosts.join(', ') }) : '';
    $('restoreProviders').hidden = !d.hasSettings || !hosts.length;
    $('restoreBox').hidden = false;
  };
  $('restoreCancel').onclick = closeBox;
  $('restoreApply').onclick = async () => {
    if (!pending) return;
    const withSettings = $('restoreSettings').checked && !$('restoreSettingsRow').hidden;
    const stats = await applyRestore(pending, { restoreSettings: withSettings });
    closeBox();
    const done = L('o.backupDone', { docs: stats.docs, hl: stats.highlights, msg: stats.messages, skip: stats.skipped }) + (withSettings ? ' ' + L('o.backupDoneSettings') : '');
    if (withSettings) { sessionStorage.setItem('noto-backup-msg', done); location.reload(); return; }   // every field shows the restored values
    msg(done);
  };
}
