# Noto — AI 論文閱讀助手

[English](README.md) | **繁體中文**

[![Tests](https://github.com/elapsedlab/noto/actions/workflows/test.yml/badge.svg)](https://github.com/elapsedlab/noto/actions/workflows/test.yml)

**Noto = Note + Knowledge**：把讀過的內容變成可以回頭查、可以引用的知識。

Noto 是開源的 Chrome 擴充功能（Manifest V3），讓你在論文 PDF 與網頁文章上直接解釋、翻譯、摘要、提問、畫重點與解說圖表。模型由你決定：本機的 Ollama / vLLM / LM Studio，或 OpenAI、Claude、企業私有端點。沒有後端，請求直接從瀏覽器送到你設定的模型。

## 安裝

1. 開啟 `chrome://extensions`，打開右上角的「開發人員模式」。
2. 按「載入未封裝項目」，選擇這個資料夾（含 `manifest.json` 的那一層）。
3. 安裝後會自動開啟設定頁：新增供應者 → 填 Base URL / API Key → 「載入清單」選模型 → 「測試連線」。
4. 想直接開啟本機 PDF（`file://`）：在擴充功能的「詳細資料」開啟「允許存取檔案網址」。

## 介面語言

介面有繁體中文與英文，預設跟隨瀏覽器語言，可在設定頁右上角切換。AI 回答的語言是另一個設定（「回答語言」），可以不同，例如英文介面、中文回答。

## 功能

| 功能 | 怎麼用 |
|---|---|
| 解釋 / 翻譯 | 選取文字 → 浮動工具列。回答視窗可拖曳、縮放、追問 |
| 選取文字提問 | 選取後按「提問」，在原地輸入問題，以全文為上下文回答；「完整對話 ↗」接到 AI 視窗繼續 |
| 螢光筆 | 選取文字 → 點顏色。重新整理後仍在；點螢光可換色、移除。「筆記」分頁可搜尋、依顏色篩選，並替每個螢光加上自己的註解（✎），註解會一起匯出到 Markdown。閱讀器會回到你上次讀到的頁面 |
| AI 對話視窗 | 論文／文章頁右下角的浮動按鈕、`Alt+Shift+A`、閱讀器的「AI 對話」或工具列選單，都會在頁面上開啟可拖曳縮放的對話視窗（快速動作、提問、筆記），也可「移到側邊欄」 |
| 工具列選單 | 點擴充功能圖示（`Alt+Shift+P`）：AI 對話視窗、全文摘要、自動畫重點、雙語翻譯、用閱讀器開啟 PDF、側邊欄、切換模型、設定 |
| 快速動作 | 全文摘要、核心貢獻、方法解析、實驗與結果、限制與未來方向、術語表 |
| 建議追問 | 選用（設定中開關，預設關閉）：每則回答後提供三個可點擊的追問。每則回答會多一次小型模型呼叫，只送問題與回答，不含全文 |
| 跳至原文 | 回答中的「引用原文」可點擊，直接捲到該句並閃爍標示；[p.44]、(p.44)、第 44 頁可點擊跳頁；每則回答下方有「跳至原文」快速連結。找不到原文的引用會標 ⚠ |
| 自動畫重點 | 依貢獻／方法／結果／限制分色標在原文上 |
| 圖表解說 | PDF 閱讀器「框選圖表」拖曳框選；網頁圖片按右鍵 →「解說這張圖」（需支援影像的模型） |
| 筆記 | 「筆記」分頁：列出所有螢光、點擊跳轉、匯出 Markdown |
| 長文模式 | 論文超過模型上下文時自動啟用：提問只送出相關段落（中文問英文論文時會先轉成英文關鍵字）；快速動作先分段讀完全文寫成筆記（含頁碼與逐字引用，存起來重複使用，中斷可續讀），再根據筆記回答；自動畫重點逐段進行 |
| 雙語翻譯 | 不離開頁面：網頁在每段下方插入譯文（捲到才翻、批次送出、保留公式與程式碼、有快取）；PDF 閱讀器右側開對照翻譯窗格，跟著頁面捲動，點譯文會標出原文。設定的「譯文位置」可以對調：網頁也用旁邊窗格，或 PDF 改成每段原文下面接譯文的雙語排版 |
| 推理模型 | 即時顯示思考過程與等待秒數；只思考沒寫出答案時，一鍵「關閉思考模式並重試」或「輸出上限加倍」 |
| PDF 閱讀器 | 內建 PDF.js。用 Chrome 開啟 PDF 時左下角會出現「用 Noto 開啟」按鈕（設定可改為自動開啟或關閉），也可拖曳本機檔案 |
| 參考文獻 | 「參考文獻」分頁列出論文的參考文獻清單；點一筆可找到文中引用處，或直接詢問它。選取參考文獻文字 →「Scholar」也能查文獻 |
| 文獻庫 | 工具列選單 →「文獻庫」：跨所有讀過的論文搜尋（標題、筆記、螢光筆、對話），並可把一篇論文的筆記匯出成 Markdown |
| 朗讀 | 選取文字 →「朗讀」，或把整頁連同譯文逐句對照朗讀（暫停、跳句、調速）。使用瀏覽器內建語音，不會傳送任何資料 |
| 用量與費用 | 設定 →「用量與費用」逐次統計 token；填入你自己的每百萬輸入／輸出 token 單價即可看到費用 |
| 備份與還原 | 設定 →「備份與還原」把螢光、筆記、提問紀錄、長文筆記與設定匯出成一個 JSON 檔，換電腦後可還原。檔案不含 API Key 與自訂標頭；還原只會新增，不會覆蓋 |
| 首次引導 | 安裝後會開啟簡短的設定頁：選模型、測試連線，完成 |

## 模型端點

| 類型 | API 格式 | Base URL 範例 |
|---|---|---|
| Ollama | Ollama 原生 `/api/chat` | `http://localhost:11434` |
| Ollama 雲端 | Ollama 原生 `/api/chat` | `https://ollama.com`（API Key 到 ollama.com/settings/keys 建立） |
| vLLM | OpenAI 相容 | `http://localhost:8000/v1` |
| LM Studio / llama.cpp / LiteLLM | OpenAI 相容 | `http://localhost:1234/v1` |
| OpenAI | OpenAI 相容 | `https://api.openai.com/v1` |
| Claude | Anthropic Messages | `https://api.anthropic.com` |
| 企業閘道 | 依閘道選 OpenAI 相容或 Anthropic | 你的網址；可加自訂 HTTP 標頭 |

- **Ollama 403**：Ollama 會拒絕 `chrome-extension://` 來源。供應者的「改寫 Origin 標頭」開啟時會自動處理；若仍失敗，以 `OLLAMA_ORIGINS="chrome-extension://*" ollama serve` 啟動。
- **上下文長度**：每個供應者都有「上下文長度」，可按「偵測」向 Ollama / vLLM 查詢。論文超過它就會改用長文模式，所以請填實際值；Ollama 的 `num_ctx` 越大越吃記憶體、首次回應越慢。
- **思考模式**：推理模型（如 GLM、Qwen3、DeepSeek-R1）可在供應者設定中關閉思考，長文件會快很多。Ollama 送 `think:false`，vLLM 送 `chat_template_kwargs.enable_thinking=false`。
- **翻譯模型**：設定頁「雙語翻譯」可指定另一個較小、較快的模型專門翻譯。
- **Azure OpenAI**：使用其 OpenAI v1 相容路徑作為 Base URL；金鑰若需放在 `api-key` 標頭，請填在「自訂 HTTP 標頭」。

## 快捷鍵

| 按鍵 | 作用 |
|---|---|
| `Alt+Shift+A` | 開關頁面上的 AI 視窗 |
| `Alt+Shift+P` | 開啟工具列選單 |
| `Alt+Shift+T` | 開關雙語翻譯 |

可在 `chrome://extensions/shortcuts` 修改。浮動按鈕的顯示範圍在設定頁調整（論文與文章頁／所有網頁／只在閱讀器／不顯示）。

## 隱私

沒有後端，也不收集任何使用資料。請求由瀏覽器直接送到你設定的端點；選本機模型時，論文內容不會離開你的電腦。設定（含 API Key）、對話、螢光筆、長文筆記與翻譯快取與用量統計都只存在這個瀏覽器的 `chrome.storage.local`，網頁讀不到。Noto 預設只連到你的電腦、OpenAI 與 Anthropic，其他網站在需要時才會請你授權。各項權限的用途見 [PRIVACY.zh-TW.md](PRIVACY.zh-TW.md)。

## 專案結構

```
manifest.json
_locales/              擴充功能名稱、說明、快捷鍵說明（en、zh_TW）
background.js          服務工作者：右鍵選單、PDF 轉址、Origin 規則、內容腳本的模型請求與儲存橋接
lib/i18n.js            介面文字（繁體中文、English）
lib/llm.js             三種 API 格式的串流實作，含思考內容（要加新供應者改這裡）
lib/longdoc.js         長文：token 估算、分段、BM25 檢索、分段筆記
lib/context.js         決定每次請求送出全文、節錄或筆記
lib/trcore.js          雙語翻譯的批次、串流解析與快取
lib/prompts.js         所有提示詞（要調整語氣、摘要格式改這裡）
lib/usage.js           token 用量與費用
lib/backup.js          備份檔：匯出、驗證、只新增不覆蓋的還原
lib/refs.js            參考文獻清單解析
lib/speech.js          斷句與朗讀
lib/perms.js           選用主機權限
lib/store.js           內容腳本的儲存存取（經由背景頁）
lib/dockey.js          文件鍵（去除機密的網址）
lib/markdown.js        Markdown + LaTeX 渲染
content/               內容腳本：選取工具列、回答視窗、螢光筆、網頁翻譯、朗讀、文字擷取（由 main.js 啟動）
library/               跨論文文獻庫與搜尋
welcome/               首次引導
popover/               解釋／翻譯／提問回答視窗
popup/                 工具列圖示選單
sidepanel/             對話、快速動作、筆記（也嵌入頁面成為浮動 AI 視窗：?embed=1）
viewer/                PDF.js 閱讀器、框選圖表、翻譯窗格
options/               設定頁
vendor/                PDF.js、KaTeX、Readability.js
```

新增介面文字時，請在 `lib/i18n.js` 的 `zh` 與 `en` 兩組都加上同一個 key。

## 已知限制

- 掃描版 PDF 沒有文字層：無法選取或對話，只能用「框選圖表」交給影像模型。
- 長文模式下，自由提問只看到相關段落；需要通盤理解的問題請用快速動作或先「建立全文筆記」。
- 自動畫重點需要模型逐字引用原文並輸出 JSON，小模型的命中率較低。
- Chrome 內建 PDF 檢視器無法被擴充功能讀取，AI 功能需在 Noto 閱讀器中使用（按左下角按鈕切換）。
- 「跳至原文」靠模型逐字引用原文；模型改寫或翻譯了引用時，會退回跳到它標註的頁碼。

## 參與開發

不需要建置：直接把儲存庫資料夾當作未封裝的擴充功能載入。測試會在 Chrome 裡對模擬的模型伺服器實際操作擴充功能：

```bash
cd tests && npm install && npm test
```

程式碼位置、開發原則與發佈流程見 [CONTRIBUTING.zh-TW.md](CONTRIBUTING.zh-TW.md)。

## 授權

[MIT](LICENSE) © 2026 Elapsed Lab。內附的第三方函式庫（PDF.js、KaTeX、Readability.js）各自保留原授權，見 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

名稱來自 **Note + Knowledge**，與 Google 的 Noto 字型家族無關。
