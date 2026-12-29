# Privacy

**English** | [繁體中文](PRIVACY.zh-TW.md)

Noto has no server of its own and collects no analytics or telemetry.

## What leaves your browser

When you use an AI feature (explain, translate, ask, summarize, highlight, figure explanation), Noto sends the text you selected, the relevant parts of the page or PDF you are reading, or the image region you captured **directly from your browser to the model endpoint you configured**:

- a local server (Ollama, vLLM, LM Studio…) — the content stays on your machine or network;
- a cloud or company endpoint (OpenAI, Anthropic, or an OpenAI/Anthropic-compatible gateway) — the content is handled under that provider's terms and privacy policy.

Nothing is sent until you trigger a feature, except bilingual translation, which, once you turn it on for a page, translates paragraphs as they scroll into view. Before the first translation to a cloud endpoint Noto asks you to confirm that the page text will leave your machine, and you can list sites that must never be translated (Settings → Privacy).

## What is stored, and where

Everything is kept in `chrome.storage.local` in your browser profile and is not synced:

- your settings, including API keys and custom HTTP headers;
- highlights (with your own comments), chat history, long-paper notes and the last page you read in the reader, per document;
- cached translations;
- token counts per request (date, model, input and output tokens, estimated cost from the prices you entered) for the usage view, with no text of your prompts or answers;
- the library index (document title, URL and counts) that powers cross-paper search.

Document URLs are stored without the `#fragment`, credentials and token-like query parameters (`token`, `sig`, `X-Amz-*`, `utm_*` …), so signed download links are not kept.

Web pages cannot reach your API keys: content scripts have no access to `chrome.storage` and only get the few keys they need (highlights, translation cache, document notes) through the background page.

Backup: Settings → Backup and restore saves highlights, notes, chats, long-paper notes, reading positions and settings to a file you choose; Noto never uploads it. The file does not contain API keys, custom HTTP headers or translation consent, and credentials or token-like parameters are removed from model base URLs. It is plain text, so keep it as private as the papers you annotate. Restoring only adds to what is already stored.

Remove the extension, or clear its data from `chrome://extensions`, to delete all of it.

## Chrome Web Store page

Everything above is about the extension itself. Noto's Chrome Web Store listing page uses Google Analytics to count visits to that page, and Google also gives the developer aggregate statistics such as install and user counts. Google collects and processes this data under its [Privacy Policy](https://policies.google.com/privacy); it does not include anything you read or type in Noto.

## Permissions

| Permission | Why |
|---|---|
| Host access: your own computer, `api.openai.com`, `api.anthropic.com` | Reach local models and the two hosted APIs out of the box. |
| Optional host access (`<all_urls>`, requested when you need it) | Downloading PDFs from other sites, opening them automatically, and reaching a model endpoint on another host. Noto asks per site or per endpoint; you can revoke it in Settings → Site access. |
| `scripting` | Show the selection toolbar, highlights and translations; read the page you ask about. |
| `webRequest` | Detect when a tab navigates to a PDF, to offer or open the Noto reader. Requests are only observed, never read or changed. |
| `declarativeNetRequestWithHostAccess` | Rewrite the `Origin` header on Noto's own requests to local servers that reject extension origins (opt-in per provider). |
| `storage`, `unlimitedStorage` | Settings, highlights, notes and translation cache (long papers can produce large notes). |
| `sidePanel`, `contextMenus`, `tabs` | Side panel, right-click actions, and knowing which tab a feature applies to. |
