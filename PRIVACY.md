# Privacy

**English** | [繁體中文](PRIVACY.zh-TW.md)

Noto has no server of its own and collects no analytics or telemetry.

## What leaves your browser

When you use an AI feature (explain, translate, ask, summarize, highlight, figure explanation), Noto sends the text you selected, the relevant parts of the page or PDF you are reading, or the image region you captured **directly from your browser to the model endpoint you configured**:

- a local server (Ollama, vLLM, LM Studio…) — the content stays on your machine or network;
- a cloud or company endpoint (OpenAI, Anthropic, or an OpenAI/Anthropic-compatible gateway) — the content is handled under that provider's terms and privacy policy.

Nothing is sent until you trigger a feature, except bilingual translation, which, once you turn it on for a page, translates paragraphs as they scroll into view.

## What is stored, and where

Everything is kept in `chrome.storage.local` in your browser profile and is not synced:

- your settings, including API keys and custom HTTP headers;
- highlights, chat history and long-paper notes per document;
- cached translations.

Remove the extension, or clear its data from `chrome://extensions`, to delete all of it.

## Permissions

| Permission | Why |
|---|---|
| `<all_urls>` host access, `scripting` | Show the selection toolbar, highlights and translations on any page; read the page you ask about; download PDFs you open in the reader; reach the model endpoint you configure (any host). |
| `webRequest` | Detect when a tab navigates to a PDF, to offer or open the Noto reader. Requests are only observed, never read or changed. |
| `declarativeNetRequestWithHostAccess` | Rewrite the `Origin` header on Noto's own requests to local servers that reject extension origins (opt-in per provider). |
| `storage`, `unlimitedStorage` | Settings, highlights, notes and translation cache (long papers can produce large notes). |
| `sidePanel`, `contextMenus`, `tabs` | Side panel, right-click actions, and knowing which tab a feature applies to. |
