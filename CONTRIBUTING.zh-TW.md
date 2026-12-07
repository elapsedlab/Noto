# 參與 Noto 開發

[English](CONTRIBUTING.md) | **繁體中文**

謝謝你願意幫忙！回報問題、提出想法或送 PR 都非常歡迎。

## 在本機執行

Noto 是純 JavaScript，不需要建置：儲存庫根目錄本身就是可以直接載入的擴充功能。

1. 開啟 `chrome://extensions`，打開「開發人員模式」，按「載入未封裝項目」並選擇儲存庫資料夾。
2. 修改程式後，按 Noto 卡片上的重新載入，再重新整理要測試的頁面（內容腳本只會注入重新載入之後才開啟的頁面）。
3. 最方便的測試方式是本機模型：裝 [Ollama](https://ollama.com) 和任一聊天模型，Base URL 填 `http://localhost:11434`。

## 測試

測試會在 Chrome 裡實際操作擴充功能，對象是模擬的模型伺服器，所以不需要任何模型或 API 金鑰。

```bash
cd tests
npm install          # 同時下載對應版本的 Chrome for Testing
npm test             # lint、介面字串、單元測試、功能測試、端對端（中文介面）、英文介面
```

- 想用已安裝的 Chrome、不另外下載：`PUPPETEER_SKIP_DOWNLOAD=1 npm install`，再執行 `CHROME_PATH=/path/to/chrome npm test`。
- 只跑其中一部分：`npm run lint`、`npm run test:i18n`、`npm run test:unit`、`npm run test:features`、`npm run test:e2e`、`npm run test:en`。
- 每個步驟的截圖會存到 `tests/output/`（已在 .gitignore 中）；CI 也會把截圖上傳成 artifact。
- 模擬伺服器使用 31434、38000、38001、38080 埠，不會影響你本機在預設埠上跑的 Ollama 或 vLLM。

每個 PR 都會由 GitHub Actions 自動跑同一套測試。

## 程式碼位置

| 要改的東西 | 檔案 |
|---|---|
| 介面文字 | `lib/i18n.js`：每個 key 都要同時加進 `zh` 與 `en` 兩組（`npm run test:i18n` 會檢查） |
| 擴充功能名稱、商店說明、快捷鍵說明 | `_locales/en` 與 `_locales/zh_TW`（商店說明最多 132 字元） |
| 送給模型的提示詞 | `lib/prompts.js`（翻譯提示詞在 `lib/trcore.js`） |
| 新的模型 API 格式 | `lib/llm.js`（串流輸出 `{ type: 'text' \| 'think' }` 事件） |
| 長文處理 | `lib/longdoc.js`（分段、檢索、筆記）、`lib/context.js`（每次請求送出什麼） |
| 網頁上的介面（工具列、螢光筆、翻譯、AI 視窗外框） | `content/`（`core.js` 共用狀態、`toolbar.js`、`highlights.js`、`translate.js`、`speak.js`、`dock.js`；由 `main.js` 啟動） |
| 對話介面（側邊欄與 AI 視窗） | `sidepanel/` |
| PDF 閱讀器 | `viewer/` |

## 原則

- 執行時不引入相依套件。第三方程式碼原封不動放在 `vendor/`，附上授權，並列在 `THIRD_PARTY_NOTICES.md`。
- 頁面內容只能送到使用者自己設定的模型端點，也不加入任何統計追蹤。如果改動影響到「哪些資料離開瀏覽器」或「儲存了什麼」，請同步更新 `PRIVACY.md` 與 `PRIVACY.zh-TW.md`。
- 模型輸出不可信任：一律透過會跳脫 HTML 的 `lib/markdown.js` 顯示。
- 改了行為，就在 `tests/` 新增或更新對應的測試。
- 文件成對維護：修改 `README.md`、`PRIVACY.md` 或本文件時，請一併更新 `.zh-TW.md` 版本（或在 PR 裡說明需要翻譯協助）。

## 送出 PR

1. Fork、建立分支、完成修改。
2. 在 `tests/` 執行 `npm test`。
3. 開 PR 並填寫範本；介面相關的改動附上截圖會很有幫助。

## 發佈版本（維護者）

1. 修改 `manifest.json` 的 `version`，合併到 `main`。
2. 打標籤：`git tag v0.2.0 && git push origin v0.2.0`。
3. **Release** 工作流程會先跑測試，再用 `scripts/package.sh` 打包出 `noto-0.2.0.zip`，附在 GitHub Release 上。
4. 把這個 zip 上傳到 Chrome 線上應用程式商店的開發人員資訊主頁。商店說明、權限用途與圖片都在 [store/](store/README.md)；介面有改動的話，用 `cd tests && npm run screenshots` 重新產生截圖。

送出貢獻即表示你同意以 [MIT 授權](LICENSE) 釋出你的貢獻。
