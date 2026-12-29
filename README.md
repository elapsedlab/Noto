# Noto — AI-Powered Paper Reading

**English** | [繁體中文](README.zh-TW.md)

[![Tests](https://github.com/elapsedlab/noto/actions/workflows/test.yml/badge.svg)](https://github.com/elapsedlab/noto/actions/workflows/test.yml)

**Noto = Note + Knowledge**: turn what you read into knowledge you can come back to and cite.

Noto is an open-source Chrome extension (Manifest V3) for reading research papers and web articles with AI: explain, translate, summarize, ask questions, highlight key passages and explain figures, right on the PDF or page you are reading. You choose the model: a local Ollama / vLLM / LM Studio server, or OpenAI, Claude or a company endpoint. There is no backend; requests go straight from your browser to the model you configure.

## Install

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and select this folder (the one containing `manifest.json`).
3. The settings page opens: add a provider → enter the Base URL / API key → **Load list** to pick a model → **Test connection**.
4. To open local PDFs (`file://`) directly, turn on **Allow access to file URLs** in the extension's details.

## Interface language

The interface is available in English and Traditional Chinese. It follows your browser language by default; switch it at the top right of the settings page. The language of AI answers is a separate setting (**Answer language**), so you can, for example, use the English interface and get answers in Chinese.

## Features

| Feature | How |
|---|---|
| Explain / translate | Select text → floating toolbar. The answer window can be dragged, resized and asked follow-ups |
| Ask about a passage | Select text → **Ask**, type a question in place; the whole paper is used as context. **Full chat ↗** continues in the AI window |
| Highlights | Select text → pick a color. Highlights survive reloads; click one to recolor or remove it. In the Notes tab you can search, filter by color and add your own comment (✎), which is included in the Markdown export. The reader also reopens a PDF on the page you left |
| AI window | The floating button (bottom right on papers and articles), `Alt+Shift+A`, **AI chat** in the reader, or the toolbar menu open a draggable, resizable chat window on the page (quick actions, questions, notes). **Move to side panel** if you prefer |
| Toolbar menu | Click the extension icon (`Alt+Shift+P`): AI window, summary, auto-highlight, bilingual translation, open a PDF in the reader, side panel, switch model, settings |
| Quick actions | Summary, contributions, method, results, limitations, glossary |
| Suggested follow-ups | Optional (Settings, off by default): after each answer Noto offers three clickable follow-up questions. It costs one extra small model call per answer and sends only the question and answer, not the paper |
| Jump to source | Quotes in answers are clickable and scroll to the exact sentence, which flashes; [p.44], (p.44) and "page 44" jump to the page; every answer ends with **Jump to source** links. Quotes not found in the text are marked ⚠ |
| Auto-highlight | Marks contributions / methods / results / limitations in the text, color-coded |
| Figure explanations | **Explain figure** in the reader: drag a box around a figure, table or formula. On web pages, right-click an image → **Explain this image** (needs a vision model) |
| Notes | The **Notes** tab lists every highlight, jumps to it, and exports Markdown |
| Long-paper mode | Kicks in automatically when a paper is longer than the model's context: questions send only the relevant passages (a question in another language is first turned into keywords in the paper's language); quick actions first read the paper in sections and take notes (with page numbers and verbatim quotes, saved for reuse and resumable), then answer from the notes; auto-highlight runs section by section |
| Bilingual translation | Without leaving the page: on web pages, a translation appears under each paragraph (translated as you scroll, batched, keeps formulas and code, cached); in the PDF reader, a translation pane beside the page follows your scrolling, and clicking a paragraph marks the original. **Where translations appear** in settings swaps these: a pane beside web pages, or bilingual text in the reader with each translation under its original paragraph |
| Reasoning models | Shows the model's thinking and the wait time live; if it only thought and never answered, one click turns thinking off and retries, or doubles the output limit |
| PDF reader | Built on PDF.js. When Chrome opens a PDF, an **Open with Noto** button appears bottom left (or open PDFs in Noto automatically, or turn it off, in settings). You can also drag in local files |
| References | The **Refs** tab lists the paper's reference list; click an entry to find where it is cited, or ask about it. Select a reference → **Scholar** |
| Library | Toolbar menu → **Library**: search across every paper you have read (titles, notes, highlights, chats), and export a paper's notes as Markdown |
| Read aloud | Select text → **Read**, or read the page with its translation side by side, sentence by sentence (pause, skip, speed). Uses your browser's built-in voices; nothing is sent anywhere |
| Usage and cost | Settings → **Usage and cost** counts tokens per request; enter your own price per million input and output tokens to see the cost |
| Backup and restore | Settings → **Backup and restore** exports highlights, notes, chats, long-paper notes and settings to one JSON file and restores it on another computer. API keys and custom headers are left out; restoring only adds and never overwrites |
| First-run guide | A short setup page opens after install: pick a model, test the connection, done |

## Model endpoints

| Type | API format | Base URL example |
|---|---|---|
| Ollama | Ollama native `/api/chat` | `http://localhost:11434` |
| Ollama Cloud | Ollama native `/api/chat` | `https://ollama.com` (API key from ollama.com/settings/keys) |
| vLLM | OpenAI-compatible | `http://localhost:8000/v1` |
| LM Studio / llama.cpp / LiteLLM | OpenAI-compatible | `http://localhost:1234/v1` |
| OpenAI | OpenAI-compatible | `https://api.openai.com/v1` |
| Claude | Anthropic Messages | `https://api.anthropic.com` |
| Company gateway | OpenAI-compatible or Anthropic, per gateway | Your URL; custom HTTP headers supported |

- **Ollama 403**: Ollama rejects `chrome-extension://` origins. With the provider's **Rewrite the Origin header** option on, Noto handles this; if it still fails, start Ollama with `OLLAMA_ORIGINS="chrome-extension://*" ollama serve`.
- **Context length**: every provider has a context length; **Detect** asks Ollama / vLLM for it. Papers longer than this use long-paper mode, so set the real value. A larger Ollama `num_ctx` uses more memory and makes the first reply slower.
- **Thinking**: for reasoning models (GLM, Qwen3, DeepSeek-R1…) you can turn thinking off per provider, which makes long papers much faster. Noto sends `think:false` to Ollama and `chat_template_kwargs.enable_thinking=false` to vLLM.
- **Translation model**: under **Bilingual translation** in settings you can pick a smaller, faster model just for translation.
- **Azure OpenAI**: use its OpenAI v1-compatible path as the Base URL; if the key must go in an `api-key` header, put it under **Custom HTTP headers**.

## Shortcuts

| Keys | Action |
|---|---|
| `Alt+Shift+A` | Toggle the AI window on the page |
| `Alt+Shift+P` | Open the toolbar menu |
| `Alt+Shift+T` | Toggle bilingual translation |

Change them at `chrome://extensions/shortcuts`. Where the floating button appears is set in settings (papers and articles / all pages / only in the reader / never).

## Privacy

No backend and no analytics. Requests go directly from your browser to the endpoint you configure; with a local model, the paper never leaves your machine. Settings (including API keys), chats, highlights, long-paper notes, the translation cache and usage counts stay in this browser's `chrome.storage.local`, out of reach of web pages. Noto only reaches your own computer, OpenAI and Anthropic by default; other sites are requested when you need them. See [PRIVACY.md](PRIVACY.md) for what each permission is used for.

## Project structure

```
manifest.json
_locales/              Extension name, description and shortcut descriptions (en, zh_TW)
background.js          Service worker: context menus, PDF redirect, Origin rules, model requests and storage bridge for content scripts
lib/i18n.js            Interface strings (English, Traditional Chinese)
lib/llm.js             Streaming for the three API formats, including reasoning (add new providers here)
lib/longdoc.js         Long papers: token estimates, sections, BM25 retrieval, section notes
lib/context.js         Decides whether a request sends the whole paper, excerpts or notes
lib/trcore.js          Bilingual translation: batching, streaming parser, cache
lib/prompts.js         All prompts (tune tone and summary formats here)
lib/usage.js           Token usage and cost
lib/backup.js          Backup file: export, validation, merge-only restore
lib/refs.js            Reference-list parsing
lib/speech.js          Sentence splitting and read-aloud
lib/perms.js           Optional host permissions
lib/store.js           Storage access for content scripts (through the background page)
lib/dockey.js          Document keys (URLs without secrets)
lib/markdown.js        Markdown + LaTeX rendering
content/               Content scripts: selection toolbar, answer window, highlights, page translation, read-aloud, text extraction (main.js starts them)
library/               Cross-paper library and search
welcome/               First-run guide
popover/               Explain / translate / ask answer window
popup/                 Toolbar menu
sidepanel/             Chat, quick actions, notes (also embedded in pages as the AI window: ?embed=1)
viewer/                PDF.js reader, figure capture, translation pane
options/               Settings page
vendor/                PDF.js, KaTeX, Readability.js
```

When you add interface text, add the same key to both the `zh` and `en` tables in `lib/i18n.js`.

## Known limitations

- Scanned PDFs have no text layer: you can't select or chat about them, only send regions to a vision model with **Explain figure**.
- In long-paper mode, free questions only see the relevant passages; for questions that need the whole paper, use a quick action or **Build paper notes now** first.
- Auto-highlight needs the model to quote the text verbatim and return JSON; small models hit fewer passages.
- Extensions can't read Chrome's built-in PDF viewer, so AI features work in the Noto reader (use the button at the bottom left).
- **Jump to source** relies on verbatim quotes; when the model paraphrases or translates a quote, Noto falls back to the page it cited.

## Contributing

No build step: load the repository folder as an unpacked extension. The tests run the real extension in Chrome against mock model servers:

```bash
cd tests && npm install && npm test
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the code layout, guidelines and the release process.

## License

[MIT](LICENSE) © 2026 Elapsed Lab. The bundled third-party libraries (PDF.js, KaTeX, Readability.js) keep their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

The name comes from **Note + Knowledge** and has no connection to Google's Noto font family.
