// Prompt templates. Everything the model is told lives here so it is easy to tune.

const LEVELS = {
  beginner: '讀者是剛接觸這個領域的大學生：先用直白的話說明，再補上必要的術語。',
  graduate: '讀者是相關領域的研究生：可以使用專業術語，但要把推導與直覺講清楚。',
  expert: '讀者是該領域的研究者：精簡、精確，直接講重點與細節，不需鋪陳基礎。'
};

function base(s) {
  return [
    '你是一位協助閱讀學術論文的研究同事。',
    `請一律使用「${s.language}」回答；專有名詞第一次出現時在括號內保留原文。`,
    LEVELS[s.level] || LEVELS.graduate,
    '數學式請用 LaTeX：行內用 $...$，獨立公式用 $$...$$。',
    '只根據提供的內容作答；內容沒有提到的事請明說「文中未提及」，不要編造。',
    s.customPrompt ? `使用者的額外要求：${s.customPrompt}` : ''
  ].filter(Boolean).join('\n');
}

const QUOTE_RULE = {
  paged: '提到文件中的具體段落時，請用「」逐字引用該處原文的一句關鍵句（10–40 字，保持原文語言，不可翻譯、改寫或刪節），緊接著標註頁碼，例如：「the encoder maps an input sequence」(p.3)。讀者會點擊引用直接跳到原文，所以引用必須與原文一字不差。',
  web: '提到文件中的具體段落時，請用「」逐字引用該處原文的一句關鍵句（10–40 字，保持原文語言，不可翻譯、改寫或刪節）。讀者會點擊引用直接跳到原文，所以引用必須與原文一字不差。'
};

/** Ask for three short follow-up questions. Carries only the question and the answer, not the paper, so it stays cheap. */
export function followUpPrompt(s, question, answer) {
  return {
    system: [
      '你是閱讀學術論文的助手。根據使用者剛問的問題與下方的回答，建議三個值得接著問的追問（建議追問）。',
      `請使用「${s.language}」，每個問題一行，不超過 30 字，不要編號、符號、引號或任何說明。`
    ].join('\n'),
    messages: [{ role: 'user', content: `問題：${String(question).slice(0, 500)}\n\n回答：\n${String(answer).slice(0, 3000)}` }],
    maxTokens: 200,
    temperature: 0.7,
    think: 'off'
  };
}

/** Pull up to three questions out of the model's reply. */
export function parseFollowUps(text) {
  return String(text || '').split('\n')
    .map((l) => l.replace(/^[\s>*\-\d.、)）]+/, '').replace(/^["「『]|["」』]$/g, '').trim())
    .filter((l) => l.length >= 4 && l.length <= 120)
    .slice(0, 3);
}

/**
 * System prompt carrying the paper.
 *   ctx.mode: 'full' (whole paper) | 'excerpt' (passages relevant to the question) | 'digest' (section notes [+ passages])
 */
export function paperSystem(s, doc, ctx = { mode: 'full', text: doc.text }) {
  const parts = [base(s), doc.paged ? QUOTE_RULE.paged : QUOTE_RULE.web, '', `使用者正在閱讀的文件標題：${doc.title || '（未知）'}`];
  if (ctx.mode === 'full') {
    parts.push('以下是完整內容：', '<document>', ctx.text, '</document>');
  } else if (ctx.mode === 'excerpt') {
    parts.push(
      '這份文件很長，以下只是與問題最相關的節錄（含開頭），「……」代表中間省略。節錄沒有涵蓋的內容請說明「節錄中沒有提到」，不要猜。',
      '<excerpts>', ctx.text, '</excerpts>'
    );
  } else {
    parts.push(
      '這份文件很長。你先前已經分段讀完全文並寫下閱讀筆記（筆記中「」內是逐字原文，可直接引用）。請以筆記為主回答。',
      '<notes>', ctx.notes, '</notes>'
    );
    if (ctx.text) parts.push('另外附上與問題相關的原文節錄：', '<excerpts>', ctx.text, '</excerpts>');
  }
  return parts.filter((x) => x !== '').join('\n');
}

/** Prompts used while reading a long paper in sections. */
export function digestPrompts(s, doc) {
  return {
    section: (sec, i, n) => ({
      system: base(s),
      messages: [{
        role: 'user',
        content: [
          `你正在分段閱讀一份長文件「${doc.title || ''}」，這是第 ${i + 1}/${n} 段${sec.from ? `（第 ${sec.from}${sec.to !== sec.from ? '–' + sec.to : ''} 頁）` : ''}。`,
          '<section>', sec.text, '</section>',
          `請用「${s.language}」為這一段寫閱讀筆記，之後會只根據筆記回答關於全文的問題，所以要完整但精簡（約 250–450 字）：`,
          '- 這段在做什麼（章節主題）',
          '- 關鍵概念、定義、方法細節、公式的意義',
          '- 數字結果、比較對象、資料集',
          '- 作者提到的限制或假設',
          doc.paged ? '- 每一點標註頁碼 (p.N)' : '',
          '- 另外逐字摘錄 1–3 句最關鍵的原文，用「」包住，保持原文語言，一字不差',
          '如果這段只有參考文獻或附錄清單，簡短註明即可。只輸出筆記。'
        ].filter(Boolean).join('\n')
      }],
      temperature: 0.2
    }),
    merge: (notes) => ({
      system: base(s),
      messages: [{ role: 'user', content: `以下是一份長文件的分段筆記。請合併、去除重複並精簡成約一半長度，保留頁碼 (p.N)、數字與「」內的逐字原文：\n<notes>\n${notes}\n</notes>` }],
      temperature: 0.2
    })
  };
}

/** Turn a question into search keywords in the document's language (for cross-language retrieval). */
export function keywordPrompt(question, docIsCJK) {
  return {
    messages: [{
      role: 'user',
      content: `Rewrite this question about a research paper as 6–14 search keywords ${docIsCJK ? 'in Chinese' : 'in English'}, including likely technical terms and synonyms the paper would use. Output only the keywords separated by spaces.\n\nQuestion: ${question}`
    }],
    temperature: 0,
    maxTokens: 120,
    think: 'off'
  };
}

export function selectionJob(s, job) {
  const ctx = job.context ? `\n\n為了讓你理解上下文，這段文字前後的內容如下（僅供參考，不需逐句解釋）：\n<context>\n${job.context}\n</context>` : '';
  const title = job.title ? `文件標題：${job.title}\n` : '';
  if (job.action === 'translate') {
    return {
      system: base(s) + '\n你現在的工作是學術翻譯：忠實、通順，保留數學式、符號、引用標記與專有名詞原文。只輸出譯文，不要加說明。',
      user: `${title}請把下面這段文字翻譯成「${s.language}」：\n<text>\n${job.text}\n</text>${ctx}`
    };
  }
  if (job.action === 'explainImage') {
    return {
      system: base(s),
      user: `${title}請解說這張從論文中擷取的圖片（可能是圖、表或公式）：\n1. 它呈現什麼、座標軸／欄位各代表什麼\n2. 最重要的觀察或結論\n3. 它在論文論證中的角色\n如果是公式，請逐項說明每個符號並附上 LaTeX。${job.context ? `\n\n圖片所在頁面的文字（可用來找圖說）：\n<context>\n${job.context}\n</context>` : ''}`
    };
  }
  return {
    system: base(s),
    user: `${title}請解釋下面這段論文內容：先用一兩句話講出它在說什麼，再說明關鍵概念、符號或公式，以及它為什麼重要。\n<text>\n${job.text}\n</text>${ctx}`
  };
}

export function selectionAsk(s, job, question) {
  const q = `關於文中這段文字：\n<quote>\n${job.text}\n</quote>\n\n我的問題：${question}`;
  if (job.doc?.text) return { system: paperSystem(s, job.doc, job.ctx || { mode: 'full', text: job.doc.text }), user: q };
  const ctx = job.context ? `\n\n這段文字的上下文（僅供參考）：\n<context>\n${job.context}\n</context>` : '';
  return { system: base(s), user: (job.title ? `文件標題：${job.title}\n` : '') + q + ctx };
}

// Button labels: lib/i18n.js 'qa.<key>'. Prompts stay as written: they are instructions for the model.
export const QUICK_ACTIONS = [
  { key: 'summary', prompt: '請為這篇論文寫一份結構化摘要，依序包含：研究問題與動機、方法、主要結果（附關鍵數字）、結論。最後用三點列出「讀完應該記住的事」。' },
  { key: 'contrib', prompt: '這篇論文的核心貢獻是什麼？請條列，並說明每一點相對於既有研究新在哪裡。' },
  { key: 'method', prompt: '請一步一步解釋這篇論文的方法：輸入與輸出、模型或流程的各個組件、關鍵公式與其直覺、訓練或實驗設定。' },
  { key: 'results', prompt: '整理這篇論文的實驗：使用的資料集與基準、比較對象、主要指標與數字、消融實驗的發現。可用表格呈現。' },
  { key: 'limits', prompt: '以審稿人的角度評論這篇論文：有哪些假設、限制或可能站不住腳的地方？作者自己承認了哪些？有哪些值得做的後續研究？' },
  { key: 'terms', prompt: '列出讀懂這篇論文需要的 10–15 個關鍵術語或縮寫，每個用一兩句話解釋，並標註它在文中的角色。' }
];

// Labels: lib/i18n.js 'hl.type.<type>'
export const HL_TYPES = {
  contribution: { color: 'yellow' },
  method: { color: 'blue' },
  result: { color: 'green' },
  limitation: { color: 'pink' }
};

export function autoHighlightPrompt(count = '8–14') {
  return [
    `請從文件中挑出 ${count} 個最值得畫重點的句子。`,
    '嚴格規則：quote 必須是文件中「一字不差」的原文片段（不可翻譯、不可改寫、不可跨段落），長度約 8–40 個英文單字。',
    'type 只能是 contribution、method、result、limitation 其中之一。',
    '只輸出 JSON 陣列，不要有任何其他文字，格式：',
    '[{"quote":"...","type":"contribution"}]'
  ].join('\n');
}

/** Question about one reference-list entry, with the sentences that cite it (see lib/refs.js). */
export function refQuestion(entry, contexts) {
  const where = contexts.length
    ? '\n\n本文中引用它的地方：\n' + contexts.slice(0, 6).map((c, i) => `${i + 1}. ${c.page ? `[p.${c.page}] ` : ''}${c.snippet}`).join('\n')
    : '';
  return `請說明這篇參考文獻在本文中扮演什麼角色：作者為什麼引用它、它提供了什麼方法、資料或結論，以及本文與它的關係（沿用、改進或對比）。如果文中沒有足夠的資訊，就直接說明哪些部分是你不知道的，不要編造。\n\n參考文獻：${entry.n ? `[${entry.n}] ` : ''}${entry.text}${where}`;
}
