// Token usage and cost. Prices are whatever the user types into the provider card (per 1 million tokens);
// Noto ships no price list. Counts come from the server when it reports them and are estimated otherwise.

import { estTokens } from './longdoc.js';

const KEY = 'usage';
const KEEP_DAYS = 400;

const day = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Cost of one request, or null when the provider has no prices. */
export function costOf(provider, input, output) {
  const pi = Number(provider?.priceIn) || 0, po = Number(provider?.priceOut) || 0;
  if (!pi && !po) return null;
  return (input * pi + output * po) / 1e6;
}

/** "$0.0123" / "NT$1.20": more decimals for tiny amounts. */
export function formatCost(n, currency = '$') {
  if (n == null) return '';
  const digits = n < 0.01 ? 4 : n < 1 ? 3 : 2;
  return `${currency}${n.toFixed(digits)}`;
}

export function estimateInput(system, messages) {
  let n = estTokens(system || '');
  for (const m of messages || []) n += estTokens(m.content || '') + (m.images?.length ? 800 * m.images.length : 0);
  return n;
}

let chain = Promise.resolve();

/** Add one request to the running totals. Serialized across every page and the service worker. */
export function recordUsage({ provider, input, output, estimated }) {
  const cost = costOf(provider, input, output);
  const run = async () => {
    const all = (await chrome.storage.local.get(KEY))[KEY] || { days: {} };
    const d = (all.days[day()] ||= {});
    const k = `${provider.id}|${provider.model || ''}`;
    const e = (d[k] ||= { name: provider.name || provider.id, model: provider.model || '', in: 0, out: 0, calls: 0, cost: 0, priced: false, est: 0 });
    e.name = provider.name || e.name;
    e.in += input; e.out += output; e.calls += 1;
    if (estimated) e.est += 1;
    if (cost != null) { e.cost += cost; e.priced = true; }
    const days = Object.keys(all.days).sort();
    for (const old of days.slice(0, Math.max(0, days.length - KEEP_DAYS))) delete all.days[old];
    await chrome.storage.local.set({ [KEY]: all });
  };
  const task = () => (navigator.locks ? navigator.locks.request('noto-usage', run) : run());
  chain = chain.then(task, task).catch(() => {});
  return chain;
}

export async function loadUsage() {
  return (await chrome.storage.local.get(KEY))[KEY] || { days: {} };
}

export async function resetUsage() {
  await chrome.storage.local.remove(KEY);
}

/** Totals over days matching `pick(dayString)`, grouped by provider + model. */
export function summarize(usage, pick) {
  const rows = new Map();
  const total = { in: 0, out: 0, calls: 0, cost: 0, priced: false };
  for (const [d, entries] of Object.entries(usage.days || {})) {
    if (!pick(d)) continue;
    for (const [k, e] of Object.entries(entries)) {
      const r = rows.get(k) || { name: e.name, model: e.model, in: 0, out: 0, calls: 0, cost: 0, priced: false };
      r.in += e.in; r.out += e.out; r.calls += e.calls; r.cost += e.cost || 0; r.priced ||= e.priced;
      rows.set(k, r);
      total.in += e.in; total.out += e.out; total.calls += e.calls; total.cost += e.cost || 0; total.priced ||= e.priced;
    }
  }
  return { rows: [...rows.values()].sort((a, b) => b.in + b.out - (a.in + a.out)), total };
}

export const today = () => day();
export const thisMonth = () => day().slice(0, 7);
