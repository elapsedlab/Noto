// Site access is requested when it is needed instead of at install time. The manifest grants only
// localhost and the OpenAI / Anthropic APIs; everything else (a model server on your network, a company
// gateway, a PDF hosted on another site) is an optional host permission the user approves once.

export const ALL_SITES = ['http://*/*', 'https://*/*'];

/** Match pattern covering every port of a URL's host, or null when the URL is not http(s). */
export function originPattern(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return `${u.protocol}//${u.hostname.includes(':') ? '[' + u.hostname + ']' : u.hostname}/*`;
  } catch { return null; }
}

export async function hasAccess(url) {
  const p = originPattern(url);
  if (!p) return true;
  try { return await chrome.permissions.contains({ origins: [p] }); } catch { return false; }
}

/** Ask for access to a URL's site. Must run inside a user gesture (a click). → true when granted. */
export async function requestAccess(url) {
  const p = originPattern(url);
  if (!p) return true;
  try {
    if (await chrome.permissions.contains({ origins: [p] })) return true;
    return await chrome.permissions.request({ origins: [p] });
  } catch { return false; }
}

export async function hasAllSites() {
  try { return await chrome.permissions.contains({ origins: ALL_SITES }); } catch { return false; }
}

export async function requestAllSites() {
  try { return await chrome.permissions.request({ origins: ALL_SITES }); } catch { return false; }
}

/** Automatic PDF opening needs to see navigations on every site. */
export const requestAutoPdf = requestAllSites;
