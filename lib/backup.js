// Backup and restore of everything Noto keeps in this browser (highlights, notes, chats, long-paper notes,
// reading position, settings) as one JSON file.
//
// Rules the format and the restore follow:
//   - API keys and custom HTTP headers are never written (headers often carry keys), and credentials or
//     token-like parameters in a base URL are dropped. After restoring on another computer, enter them again.
//   - Restoring only adds. Existing highlights, chats and notes are kept; a restored item that is already
//     there is skipped. Settings are replaced only when the user asks, and even then API keys, headers and
//     translation consent already on this computer are kept.
//   - The file is untrusted input: only known key families and known setting names are read, values are
//     type-checked, and keys, headers and translation consent in the file are ignored.
//   - `format` is a version number, so a later release (or another storage target) can reuse the same file.
import { DEFAULT_SETTINGS, normalizeSettings } from './storage.js';

export const BACKUP_APP = 'noto-backup';
export const BACKUP_FORMAT = 1;
export const MAX_BACKUP_BYTES = 256 * 1024 * 1024;

const DOC_FAMILIES = ['hl', 'chat', 'meta', 'pos', 'digest'];   // chrome.storage.local keys are '<family>:<document key>'
const PROVIDER_FIELDS = ['id', 'name', 'type', 'baseUrl', 'model', 'numCtx', 'ctx', 'think', 'fixOrigin', 'priceIn', 'priceOut'];
const PROVIDER_TYPES = ['ollama', 'openai', 'anthropic'];
const SECRET_PARAM = /key|token|secret|auth|sig|password|pass|credential/i;
const CHAT_CAP = 80;   // same cap as sidepanel/chat.js

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const family = (key) => { const i = key.indexOf(':'); return i > 0 ? key.slice(0, i) : ''; };

/** A base URL without credentials, query parameters that look like secrets, or a #fragment. */
export function cleanBaseUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    u.username = ''; u.password = ''; u.hash = '';
    for (const k of [...u.searchParams.keys()]) if (SECRET_PARAM.test(k)) u.searchParams.delete(k);
    return u.toString().replace(/\/$/, '');
  } catch { return ''; }
}

function cleanProvider(p) {
  if (!isObj(p) || typeof p.id !== 'string' || !p.id || !PROVIDER_TYPES.includes(p.type)) return null;
  const out = {};
  for (const f of PROVIDER_FIELDS) if (p[f] !== undefined && typeof p[f] !== 'object') out[f] = p[f];
  out.name = typeof out.name === 'string' ? out.name : out.id;
  out.baseUrl = cleanBaseUrl(out.baseUrl);
  out.model = typeof out.model === 'string' ? out.model : '';
  out.apiKey = '';
  out.headers = '';
  return out;
}

/** Settings as they go into a backup: known names only, no keys or headers, no translation consent. */
export function backupSettings(settings) {
  const s = normalizeSettings(settings);
  const out = {};
  for (const k of Object.keys(DEFAULT_SETTINGS)) if (k !== 'translateConsent' && k !== 'providers') out[k] = s[k];
  out.providers = s.providers.map(cleanProvider).filter(Boolean);
  out.activeProviderId = s.activeProviderId;
  return out;
}

/** Build the backup object from everything in chrome.storage.local (the result of `get(null)`). */
export function buildBackup(all, { version = '', now = new Date() } = {}) {
  const entries = {};
  for (const [k, v] of Object.entries(all)) {
    if (!DOC_FAMILIES.includes(family(k)) || v == null) continue;
    entries[k] = v;
  }
  return { app: BACKUP_APP, format: BACKUP_FORMAT, createdAt: now.toISOString(), extensionVersion: version, settings: backupSettings(all.settings), entries };
}

export function backupFileName(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `noto-backup-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}.json`;
}

// ---------- reading a file ----------

/** Parse and validate file text. → { ok: true, backup } or { ok: false, reason: 'notBackup' | 'newer' | 'empty' } */
export function parseBackup(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { return { ok: false, reason: 'notBackup' }; }
  if (!isObj(raw) || raw.app !== BACKUP_APP || !Number.isInteger(raw.format) || raw.format < 1 || !isObj(raw.entries)) return { ok: false, reason: 'notBackup' };
  if (raw.format > BACKUP_FORMAT) return { ok: false, reason: 'newer' };

  const entries = {};
  for (const [k, v] of Object.entries(raw.entries)) {
    const f = family(k);
    if (!DOC_FAMILIES.includes(f) || k.length > 4096 || k.length === f.length + 1) continue;
    if (f === 'hl') {
      const list = Array.isArray(v) ? v.filter((h) => isObj(h) && typeof h.id === 'string' && typeof h.quote === 'string') : [];
      if (list.length) entries[k] = list;
    } else if (f === 'chat') {
      const list = Array.isArray(v) ? v.filter((m) => isObj(m) && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string') : [];
      if (list.length) entries[k] = list;
    } else if (f === 'digest') {
      if (isObj(v) && typeof v.docKey === 'string') entries[k] = v;
    } else if (isObj(v)) entries[k] = v;   // meta, pos
  }

  let settings = null;
  if (isObj(raw.settings)) {
    settings = {};
    for (const [k, def] of Object.entries(DEFAULT_SETTINGS)) {
      if (k === 'translateConsent' || k === 'providers') continue;
      const v = raw.settings[k];
      if (v !== undefined && typeof v === typeof def && Array.isArray(v) === Array.isArray(def)) settings[k] = v;
    }
    settings.providers = Array.isArray(raw.settings.providers) ? raw.settings.providers.map(cleanProvider).filter(Boolean) : [];
    if (typeof raw.settings.activeProviderId === 'string') settings.activeProviderId = raw.settings.activeProviderId;
  }
  const backup = { app: BACKUP_APP, format: raw.format, createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '', extensionVersion: typeof raw.extensionVersion === 'string' ? raw.extensionVersion : '', settings, entries };
  if (!Object.keys(entries).length && !settings) return { ok: false, reason: 'empty' };
  return { ok: true, backup };
}

// ---------- restoring ----------

const sig = (x) => JSON.stringify(x);

/**
 * What restoring would do, without doing it.
 * `existing` is `chrome.storage.local.get(null)`; `restoreSettings` says whether to apply the file's settings.
 * → { write: { key: value }, stats }, where `write` holds only keys that change and `stats` counts what is added.
 */
export function planRestore(backup, existing, { restoreSettings = false } = {}) {
  const write = {};
  const docs = new Set();
  const stats = { docs: 0, highlights: 0, messages: 0, notes: 0, skipped: 0, settings: false, providers: [] };

  for (const [k, v] of Object.entries(backup.entries)) {
    const f = family(k);
    const cur = existing[k];
    if (f === 'hl') {
      const have = new Set((Array.isArray(cur) ? cur : []).map((h) => h?.id));
      const add = v.filter((h) => !have.has(h.id));
      stats.skipped += v.length - add.length;
      if (add.length) { write[k] = [...(Array.isArray(cur) ? cur : []), ...add]; stats.highlights += add.length; docs.add(k.slice(3)); }
    } else if (f === 'chat') {
      const have = new Set((Array.isArray(cur) ? cur : []).map(sig));
      const add = v.filter((m) => !have.has(sig(m)));
      stats.skipped += v.length - add.length;
      if (add.length) { write[k] = [...add, ...(Array.isArray(cur) ? cur : [])].slice(-CHAT_CAP); stats.messages += add.length; docs.add(k.slice(5)); }
    } else if (f === 'digest') {
      if (!isObj(cur) || (!cur.complete && v.complete)) { write[k] = v; stats.notes++; docs.add(v.docKey); }
      else stats.skipped++;
    } else if (!isObj(cur)) write[k] = v;   // meta, pos: what is already here wins
  }
  stats.docs = docs.size;

  if (restoreSettings && backup.settings) {
    const cur = normalizeSettings(existing.settings);
    const byId = new Map(cur.providers.map((p) => [p.id, p]));
    const merged = backup.settings.providers.map((p) => {
      const mine = byId.get(p.id);
      byId.delete(p.id);
      return mine ? { ...p, apiKey: mine.apiKey || '', headers: mine.headers || '' } : p;
    });
    merged.push(...byId.values());   // providers only present here stay
    const { providers: _p, activeProviderId, ...rest } = backup.settings;
    const next = { ...cur, ...rest, providers: merged.length ? merged : cur.providers };
    next.activeProviderId = merged.some((p) => p.id === activeProviderId) ? activeProviderId : cur.activeProviderId;
    write.settings = normalizeSettings(next);
    stats.settings = true;
    stats.providers = backup.settings.providers.map((p) => ({ name: p.name, host: hostOf(p.baseUrl), isNew: !cur.providers.some((x) => x.id === p.id) }));
  }
  return { write, stats };
}

function hostOf(url) { try { return new URL(url).host; } catch { return ''; } }

/** What a backup contains, for the confirmation step. */
export function describeBackup(backup) {
  let docs = new Set(), highlights = 0, messages = 0;
  for (const [k, v] of Object.entries(backup.entries)) {
    const f = family(k);
    if (f === 'hl') { highlights += v.length; docs.add(k.slice(3)); }
    else if (f === 'chat') { messages += v.length; docs.add(k.slice(5)); }
    else if (f === 'digest') docs.add(v.docKey);
  }
  return { docs: docs.size, highlights, messages, hasSettings: !!backup.settings, createdAt: backup.createdAt };
}

// ---------- chrome.storage glue ----------

export async function exportBackup() {
  return buildBackup(await chrome.storage.local.get(null), { version: chrome.runtime.getManifest().version });
}

export async function applyRestore(backup, opts) {
  const { write, stats } = planRestore(backup, await chrome.storage.local.get(null), opts);
  if (Object.keys(write).length) await chrome.storage.local.set(write);
  return stats;
}

export function downloadBackup(backup) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: 'application/json' }));
  a.download = backupFileName();
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
