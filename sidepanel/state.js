// State and helpers shared by the side panel modules.
export const L = (k, v) => globalThis.NotoI18n.t(k, v);
export const $ = (id) => document.getElementById(id);
export const VIEWER = chrome.runtime.getURL('viewer/viewer.html');
export const SWATCH = { yellow: '#f2c200', green: '#34d399', blue: '#60a5fa', pink: '#f472b6' };
export const thread = $('thread');
export const main = $('chatView');
export const params = new URLSearchParams(location.search);
export const EMBED = params.has('embed'); // inside the floating in-page window: bound to its own tab
export const isViewer = (t) => !!t?.url?.startsWith(VIEWER);

/** Mutable state. Modules read and write it directly; hooks (ask, setQuote…) are filled in by their owners. */
export const S = {
  settings: null,
  tab: null,        // the tab this panel is about
  doc: null,        // { title, url, key, text, paged, ... } or { error } / { isPdf }
  history: [],      // [{ role, content, label?, quote? }]
  cancel: null,     // aborts the running request
  loadToken: 0,
  quote: '',        // passage the next question is about
  docIndex: []      // [{ page, norm }] for resolving quotes in answers
};
