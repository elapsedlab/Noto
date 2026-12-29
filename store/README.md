# Chrome Web Store listing

Everything the developer dashboard asks for, ready to paste. Images in this folder are regenerated with `cd tests && npm run screenshots` (see [CONTRIBUTING.md](../CONTRIBUTING.md#releases-maintainers)).

| Field | Value |
|---|---|
| Package | `noto-<version>.zip` from the GitHub release (built by `scripts/package.sh`) |
| Name / summary | From `_locales/*/messages.json` (`extName`, `extDescription`) |
| Category | Education |
| Language | English (default), plus a Chinese (Traditional) localized listing |
| Homepage URL | https://github.com/elapsedlab/Noto |
| Support URL | https://github.com/elapsedlab/Noto/issues |
| Privacy policy URL | https://noto.privacy.elapsed.work/ (source: elapsedlab/noto-privacy) |
| Icon | `icons/icon128.png` |
| Screenshots (1280×800) | `screenshots/en/*.png`, `screenshots/zh-TW/*.png` |
| Small promo tile (440×280) | `promo/small-en.png`, `promo/small-zh-TW.png` |
| Marquee promo tile (1400×560) | `promo/marquee-en.png`, `promo/marquee-zh-TW.png` |

The screenshots use a demo paper written for them (`tests/fixtures/demo/demo.html`) and scripted model answers; the paper, its authors and numbers are fictional.

## Description

### English

```
Noto helps you read research papers and web articles with AI, right on the page or PDF you are reading.

• Explain, translate or ask about any passage: select text and pick an action from the floating toolbar.
• AI window: summary, contributions, method, results, limitations and a glossary in one click, plus free questions about the whole paper.
• Jump to source: quotes in answers are clickable and scroll to the exact sentence in the paper.
• Bilingual translation without leaving the page: on web pages a translation appears under each paragraph; in the PDF reader a translation pane beside the page follows your scrolling.
• Highlights and notes: color highlights survive reloads; export them as Markdown.
• Auto-highlight: let AI mark contributions, methods, results and limitations in the text.
• Figures: drag a box around a figure, table or formula in the PDF reader to have it explained (needs a vision model).
• Long papers: when a paper is longer than the model's context, Noto reads it in sections, takes notes with page numbers, and answers from them.

Bring your own model:
• Local: Ollama, vLLM, LM Studio, llama.cpp. Your papers never leave your machine.
• Cloud: OpenAI, Claude, or any OpenAI- or Anthropic-compatible company gateway.

Private by design: Noto has no server and no analytics. Requests go straight from your browser to the endpoint you choose, and your settings, highlights and notes stay in your browser.

Open source (MIT): https://github.com/elapsedlab/Noto
```

### 中文（繁體）

```
Noto 用 AI 陪你讀論文與網頁文章，直接在你正在讀的網頁或 PDF 上使用。

• 解釋、翻譯、提問：選取任何段落，從浮動工具列選擇動作。
• AI 視窗：一鍵產生全文摘要、核心貢獻、方法解析、實驗結果、限制與術語表，也能針對整篇論文自由提問。
• 跳回原文：回答中的引文可以點擊，直接捲到論文裡的那一句。
• 雙語翻譯：不用離開頁面，網頁在每段下方顯示譯文；PDF 閱讀器在右側開對照翻譯窗格，跟著頁面捲動。
• 螢光筆與筆記：重新整理後仍保留，可匯出 Markdown。
• 自動畫重點：讓 AI 在原文上標出貢獻、方法、結果與限制。
• 圖表解說：在 PDF 閱讀器框選圖、表或公式，讓 AI 解說（需要視覺模型）。
• 長論文模式：論文超過模型上下文時，Noto 會分段閱讀、做附頁碼的筆記，再根據筆記回答。

模型由你選擇：
• 本機：Ollama、vLLM、LM Studio、llama.cpp，論文完全不離開你的電腦。
• 雲端：OpenAI、Claude，或任何 OpenAI／Anthropic 相容的公司閘道。

重視隱私：Noto 沒有伺服器，也沒有任何統計追蹤。請求從你的瀏覽器直接送到你選的端點；設定、螢光筆與筆記都只存在你的瀏覽器。

開放原始碼（MIT）：https://github.com/elapsedlab/Noto
```

## Privacy practices tab

### Single purpose

```
Noto helps users read research papers and web articles with an AI model they configure: it explains, translates, summarizes and answers questions about the page or PDF the user is reading, and keeps the user's highlights and notes.
```

### Permission justifications

| Permission | Justification |
|---|---|
| `storage` | Stores the user's settings (model endpoints, API keys), highlights, chat history, reading notes and translation cache locally in chrome.storage.local. |
| `unlimitedStorage` | Reading notes and translation caches for long papers can exceed the default local storage quota. Everything stays on the device. |
| `sidePanel` | Shows Noto's chat, quick actions and notes in Chrome's side panel when the user chooses to open it there. |
| `contextMenus` | Adds right-click actions: explain, translate or ask about the selected text, open the AI window, translate the page, explain an image, and open a PDF link or page in the Noto reader. |
| `scripting` | Injects Noto's content script (selection toolbar, highlights, translations, page-text reader) into a tab when the user invokes Noto there and the declared content script is not yet running, e.g. tabs that were open before the extension was installed or updated. |
| `tabs` | Identifies the active tab so features (chat, summary, translation) apply to the page the user is looking at, and opens PDFs in the Noto reader. |
| `webRequest` | Detects when a tab navigates to a PDF (by its Content-Type response header) so Noto can offer or open its PDF reader. Requests are only observed; their contents are never read or modified. |
| `declarativeNetRequestWithHostAccess` | Optional per provider: rewrites the Origin header on Noto's own requests to a local model server (e.g. Ollama at localhost) that rejects chrome-extension origins. It only applies to the model endpoint the user configured. |
| Host permission `<all_urls>` | Noto works on any article or PDF the user chooses to read, so it must run its toolbar and read page text on any site; it downloads the PDF the user opens in its reader; and it sends requests to whatever model endpoint the user configures (localhost, a company gateway or a cloud API), which cannot be known in advance. |

### Remote code

**No, I am not using remote code.** All JavaScript (including PDF.js, KaTeX and Readability.js) ships inside the package; the CSP is `script-src 'self' 'wasm-unsafe-eval'`, and the WebAssembly is PDF.js's own bundled decoder.

### Data usage

Tick the data that leaves the browser when a feature is used. It goes only to the model endpoint the user configures, never to the developer:

- [x] **Website content**: the selected text, page or PDF text, and captured image regions sent to the user's model endpoint.
- [x] **Authentication information**: the user's own API key, stored locally and sent only to that provider.
- [ ] Everything else (personally identifiable info, health, financial, communications, location, web history, user activity).

Certify all three statements: not sold to third parties; not used or transferred for purposes unrelated to the single purpose; not used or transferred to determine creditworthiness or for lending.

## Notes for the reviewer

Paste into **Test instructions** (Distribution tab):

```
Noto needs an AI model endpoint to show answers. Quickest ways to test:
1. Open Noto's settings (it opens on install) → add the "OpenAI" provider → paste an OpenAI API key → "Load list" → pick a model → "Test connection".
   Or, with Ollama installed locally: keep the default "Ollama" provider (http://localhost:11434) → "Load list" → pick a model.
2. Open any article (e.g. a Wikipedia page) or a PDF such as https://arxiv.org/pdf/1706.03762.
3. Select a sentence → "Explain". Click the floating Noto button (bottom right) → "Summary". Press Alt+Shift+T for bilingual translation.
No account or login is required; Noto has no server of its own.
```
