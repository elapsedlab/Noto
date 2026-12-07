# Noto — notes for AI coding assistants

Noto is a Chrome extension (Manifest V3) for reading papers with AI. Plain JavaScript, no build step: the repository root is the unpacked extension. User-facing docs: README.md / README.zh-TW.md. Contributor guide: CONTRIBUTING.md.

## Rules

- **Bilingual interface.** Never hard-code user-visible text. Add a key to both the `zh` and `en` tables in `lib/i18n.js` and use `L('key', { vars })` (modules and content script) or `data-i18n*` attributes in HTML. Extension name, store description and shortcut descriptions live in `_locales/en` and `_locales/zh_TW`; the store description must stay ≤ 132 characters.
- **Prompts are not interface text.** `lib/prompts.js` and the prompt in `lib/trcore.js` are instructions for the model and stay as written; the answer language comes from `settings.language`.
- **Docs in pairs.** README, PRIVACY and CONTRIBUTING each have a `.zh-TW.md` twin; change both.
- **No runtime dependencies, no telemetry.** Third-party code goes unmodified into `vendor/` and is listed in THIRD_PARTY_NOTICES.md. Page content may only go to the model endpoint the user configured. If what is sent or stored changes, update PRIVACY.md and PRIVACY.zh-TW.md.
- **Model output is untrusted.** Render it with `lib/markdown.js` (escapes HTML before adding markup); never assign it to `innerHTML` directly.
- **Internal prefix is `noto-`** (message types, CSS classes, DOM ids) and `__noto*` for page globals.

## Architecture in one breath

- `lib/llm.js` streams `{ type: 'text' | 'think' | 'limit' }` events for three wire formats (OpenAI-compatible, Anthropic, Ollama native). `lib/run.js` picks the provider for a request; `lib/client.js` calls it **directly from extension pages** (side panel, AI window, popover, reader) because a long request through the service worker can be cut off. Content scripts go through the background `llm` port instead.
- `lib/context.js` decides what each request carries: the whole paper if it fits `docBudget()`, otherwise BM25 excerpts (`lib/longdoc.js`) and, for quick actions, cached section notes built by `buildDigest()`.
- `content/*.js` (listed in `manifest.json` and `lib/storage.js` `CONTENT_FILES`) run as classic scripts on web pages **and** inside the reader (`viewer/viewer.html` loads them); they share state through `globalThis.__notoCore`, and `main.js` starts them. `isViewer` switches behaviour. They host the selection toolbar, highlights, the popover iframe, the AI-window iframe (`sidepanel/sidepanel.html?embed=1`), read-aloud and web-page translation.
- Content scripts cannot read `chrome.storage` (`setAccessLevel('TRUSTED_CONTEXTS')`): API keys never reach web pages. They use `lib/store.js`, a message bridge in `background.js` limited to the key prefixes `hl:`, `trc:`, `meta:`. Host access beyond localhost/OpenAI/Anthropic is optional and requested through `lib/perms.js`.
- Document keys come from `lib/dockey.js` (no fragment, credentials or token-like parameters). Token usage is recorded by `lib/run.js` into `lib/usage.js`; the user enters their own prices.
- `lib/trcore.js` (classic script, `globalThis.NotoTr`) batches paragraphs as `[[n]]` blocks, parses the stream incrementally and caches by text hash.

## Testing

```bash
cd tests && npm install && npm test     # CHROME_PATH=... to use an installed Chrome
```

`npm test` runs lint, `i18n-keys`, `unit`, `refs`, `features` (library, onboarding, references, read-aloud, usage, storage lock), `e2e` and `en-ui`. `tests/e2e.test.mjs` drives the extension against mock model servers in `tests/lib/server.mjs` (ports 31434/38000/38001/38080). The mock replies are keyed off prompt contents (translation system prompt, "search keywords", "分段閱讀一份長文件", JSON-highlight prompt), so if you change those prompts, update the mock. Wait for conditions with `until()` rather than fixed sleeps: the mock answers instantly.

## Releasing

Bump `manifest.json` version, push a matching `vX.Y.Z` tag; `.github/workflows/release.yml` tests, runs `scripts/package.sh` and attaches the zip to a GitHub release.
