# Contributing to Noto

**English** | [繁體中文](CONTRIBUTING.zh-TW.md)

Thanks for helping! Bug reports, ideas and pull requests are all welcome.

## Run it locally

Noto is plain JavaScript with no build step: the repository root *is* the unpacked extension.

1. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the repository folder.
2. After changing code, click the reload button on the Noto card, then refresh the pages you test on (content scripts are only injected into pages loaded after the reload).
3. A local model is the easiest way to try things: [Ollama](https://ollama.com) with any chat model, `http://localhost:11434` as the Base URL.

## Tests

The tests drive the real extension in Chrome against mock model servers, so no model or API key is needed.

```bash
cd tests
npm install          # also downloads a matching Chrome for Testing
npm test             # lint, interface strings, unit tests, features, end-to-end (Chinese UI), English UI
```

- Use an installed Chrome instead of the download: `PUPPETEER_SKIP_DOWNLOAD=1 npm install`, then `CHROME_PATH=/path/to/chrome npm test`.
- Run one part: `npm run lint`, `npm run test:i18n`, `npm run test:unit`, `npm run test:features`, `npm run test:e2e`, `npm run test:en`.
- Screenshots of every step land in `tests/output/` (git-ignored); CI uploads them as an artifact.
- The mock servers listen on ports 31434, 38000, 38001 and 38080, so a real Ollama or vLLM on the usual ports is not affected.

GitHub Actions runs the same tests on every pull request.

## Where things live

| Change | File |
|---|---|
| Interface text | `lib/i18n.js` — add every key to **both** the `zh` and `en` tables (`npm run test:i18n` checks this) |
| Extension name, store description, shortcut descriptions | `_locales/en` and `_locales/zh_TW` (store description ≤ 132 characters) |
| Prompts sent to the model | `lib/prompts.js` (and the translation prompt in `lib/trcore.js`) |
| A new model API format | `lib/llm.js` (streams `{ type: 'text' \| 'think' }` events) |
| Long-paper behaviour | `lib/longdoc.js` (splitting, retrieval, notes), `lib/context.js` (what each request sends) |
| On-page UI (toolbar, highlights, translation, AI window host) | `content/` (`core.js` shared state, `toolbar.js`, `highlights.js`, `translate.js`, `speak.js`, `dock.js`; `main.js` starts them) |
| Chat UI (side panel and the AI window) | `sidepanel/` |
| PDF reader | `viewer/` |

## Guidelines

- Keep it dependency-free at runtime. Third-party code goes in `vendor/` unmodified, with its license, and is listed in `THIRD_PARTY_NOTICES.md`.
- Never send page content anywhere except the model endpoint the user configured, and never add analytics. If a change affects what leaves the browser or what is stored, update `PRIVACY.md` and `PRIVACY.zh-TW.md`.
- Model output is untrusted: render it through `lib/markdown.js`, which escapes HTML.
- Add or update tests in `tests/` for behaviour you change.
- Docs come in pairs: if you edit `README.md`, `PRIVACY.md` or this file, update the `.zh-TW.md` version too (or say in the PR that you need help translating).

## Pull requests

1. Fork, create a branch, make your change.
2. Run `npm test` in `tests/`.
3. Open a PR and fill in the template. Screenshots help for UI changes.

## Releases (maintainers)

1. Bump `version` in `manifest.json` and merge to `main`.
2. Tag it: `git tag v0.2.0 && git push origin v0.2.0`.
3. The **Release** workflow runs the tests, builds `noto-0.2.0.zip` with `scripts/package.sh` and attaches it to a GitHub release.
4. Upload that zip in the Chrome Web Store developer dashboard. Listing text, permission justifications and images are in [store/](store/README.md); if the interface changed, refresh the screenshots with `cd tests && npm run screenshots`.

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).
