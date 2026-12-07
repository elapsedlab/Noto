// Stable, privacy-friendly key for per-document data (highlights, chats, translation cache, library).
// Classic script (also imported for its side effect by modules): exposes globalThis.NotoDocKey.
// A document URL can carry secrets (signed links, session tokens). The key is also what gets stored and
// shown in the library, so credentials, tracking parameters and the #fragment are removed from it.
(() => {
  const SENSITIVE = /^(utm_.*|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|_hsenc|_hsmi|token|.*_token|access_?token|refresh_?token|id_?token|auth|auth_?token|authorization|api_?key|apikey|key|secret|.*_secret|sig|signature|x-amz-.*|x-goog-.*|expires|policy|key-pair-id|credential|session|session_?id|sessionid|sid|jsessionid|phpsessid|password|passwd|pwd|jwt|ticket|otp|nonce|code|sas|sv|se|sp|sr|spr)$/i;

  function clean(url) {
    const u = new URL(url);
    u.hash = '';
    u.username = '';
    u.password = '';
    if (u.search) {
      const keep = new URLSearchParams();
      for (const [k, v] of u.searchParams) if (!SENSITIVE.test(k)) keep.append(k, v);
      u.search = keep.toString();
    }
    return u.toString();
  }

  /** Key for a page or PDF URL; non-URLs are returned unchanged. Same result for the reader and the original link. */
  function keyFromUrl(url) {
    try {
      const u = new URL(url);
      if (u.protocol === 'chrome-extension:' && u.pathname.endsWith('/viewer/viewer.html')) {
        const f = u.searchParams.get('file');
        if (f) return keyFromUrl(f);
        return 'local:' + (u.searchParams.get('name') || 'untitled');
      }
      return clean(url);
    } catch {
      return String(url);
    }
  }

  globalThis.NotoDocKey = { keyFromUrl, clean };
})();
