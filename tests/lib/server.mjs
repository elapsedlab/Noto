// Mock model servers (Ollama, OpenAI-compatible, Anthropic) and a static file server for the e2e tests.
// Ports are chosen so they don't collide with a real Ollama (11434) or vLLM (8000) on a developer's machine.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { FIXTURES, OUT } from './env.mjs';
const log = [];
export const requests = log;

const lastUser = (body) => [...(body.messages || [])].reverse().find((m) => m.role === 'user')?.content || '';
const sysOf = (body) => (body.messages || []).find((m) => m.role === 'system')?.content || body.system || '';

const reply = (body) => {
  const all = JSON.stringify(body);
  const sys = sysOf(body);
  const user = lastUser(body);
  if (sys.includes('學術翻譯')) {
    // Translation batch: answer every [[n]] block, keep {{k}} placeholders.
    const blocks = user.split(/\[\[(\d+)\]\]\n/).slice(1);
    const out = [];
    for (let i = 0; i < blocks.length; i += 2) {
      const src = blocks[i + 1].trim();
      const ph = (src.match(/\{\{\d+\}\}/g) || []).join(' ');
      out.push(`[[${blocks[i]}]]\n譯文：${src.slice(0, 24)}${ph ? ' ' + ph : ''}`);
    }
    return out.join('\n\n');
  }
  if (all.includes('建議追問')) return '這個方法的限制是什麼？\n實驗是怎麼設計的？\n和先前的方法差在哪裡？';
  if (user.includes('search keywords')) return 'zebrafish regeneration experiment results fin';
  if (user.includes('分段閱讀一份長文件')) {
    const sec = user.split('<section>')[1].split('</section>')[0].trim();
    const page = (/\[p\.(\d+)\]/.exec(sec) || [])[1];
    const first = sec.replace(/\[p\.\d+\]\n?/g, '').trim().split(/(?<=\.)\s/)[0].split(' ').slice(0, 9).join(' ');
    return `- 本段重點${page ? ` (p.${page})` : ''}\n- 「${first}」${page ? ` (p.${page})` : ''}`;
  }
  if (user.includes('以下是一份長文件的分段筆記')) return '- 精簡後的筆記';
  if (all.includes('只輸出 JSON 陣列')) return JSON.stringify([
    { quote: 'We propose a new simple network architecture, the Transformer, based solely on attention mechanisms', type: 'contribution' },
    { quote: 'the model achieves 28.4 BLEU on the WMT 2014 English- to-German translation task', type: 'result' },
    { quote: 'this sentence does not exist anywhere in the paper at all', type: 'method' }]);
  return '根據 **[p.1]** 的段落：「We propose a new simple network architecture, the Transformer」(p.1)，以及「model achieves 28.4 BLEU on the WMT 2014」[p.2]，還有「這句話不存在於原文之中喔」。\n\n## 說明\n這段在講 **注意力機制**，核心公式 $E=mc^2$：\n\n$$\\mathrm{Attention}(Q,K,V)=\\mathrm{softmax}\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right)V$$\n\n- 重點一 (p.1)\n- 重點二 (p.2)\n\n| 模型 | BLEU |\n|---|---|\n| Transformer | 28.4 |';
};
const chunks = (s) => s.match(/[\s\S]{1,7}/g) || [];
const tick = () => new Promise((r) => setImmediate(r));
function read(req) { return new Promise((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => r(b)); }); }
const cors = (res) => { res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', '*'); };

// Ollama: rejects chrome-extension origins like the real one
http.createServer(async (req, res) => {
  const origin = req.headers.origin || '';
  log.push({ srv: 'ollama', url: req.url, origin });
  if (origin.startsWith('chrome-extension://')) { res.writeHead(403); return res.end('forbidden origin'); }
  if (req.url === '/api/tags') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ models: [{ name: 'qwen3:14b' }, { name: 'llava:13b' }] })); }
  if (req.url === '/api/show') { await read(req); res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ model_info: { 'qwen3.context_length': 40960 } })); }
  if (req.url === '/api/chat') {
    const body = JSON.parse(await read(req));
    const entry = { srv: 'ollama', body, t0: Date.now() };
    log.push(entry);
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    if (/^think/.test(body.model) && body.think !== false) {
      for (const c of chunks('Let me think about the structure of this paper first. The question asks for a summary...')) {
        res.write(JSON.stringify({ message: { role: 'assistant', content: '', thinking: c }, done: false }) + '\n');
        await tick();
      }
      if (body.model === 'think-only') return res.end(JSON.stringify({ done: true, done_reason: 'length' }) + '\n');
    }
    for (const c of chunks(reply(body))) { res.write(JSON.stringify({ message: { role: 'assistant', content: c }, done: false }) + '\n'); await tick(); }
    entry.t1 = Date.now();
    return res.end(JSON.stringify(/nousage/.test(body.model) ? { done: true } : { done: true, prompt_eval_count: 1200, eval_count: 340 }) + '\n');
  }
  res.writeHead(404); res.end();
}).listen(31434, '127.0.0.1');

// OpenAI-compatible (vLLM): rejects max_tokens for the "strict" team to exercise the retry
http.createServer(async (req, res) => {
  cors(res); if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (req.url === '/v1/models') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'my-vllm-model', max_model_len: 65536 }] })); }
  const body = JSON.parse(await read(req));
  log.push({ srv: 'openai', body, auth: req.headers.authorization, xteam: req.headers['x-team'] });
  if ('max_tokens' in body && req.headers['x-team'] === 'strict') { res.writeHead(400, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { message: "Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens' instead." } })); }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const c of chunks(reply(body))) { res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`); await tick(); }
  if (body.stream_options?.include_usage && !/nousage/.test(body.model)) res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 900, completion_tokens: 120 } })}\n\n`);
  res.end('data: [DONE]\n\n');
}).listen(38000, '127.0.0.1');

// Anthropic
http.createServer(async (req, res) => {
  cors(res); if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const body = JSON.parse(await read(req));
  log.push({ srv: 'anthropic', body, key: req.headers['x-api-key'], ver: req.headers['anthropic-version'], url: req.url });
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.write(`event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: 700, output_tokens: 1 } } })}\n\n`);
  for (const c of chunks(reply(body))) res.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: c } })}\n\n`);
  res.write(`event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', usage: { output_tokens: 80 } })}\n\n`);
  res.end('event: message_stop\ndata: {"type":"message_stop"}\n\n');
}).listen(38001, '127.0.0.1');

// static files: fixtures/ and generated PDFs in output/
http.createServer((req, res) => {
  const name = path.basename(new URL(req.url, 'http://x').pathname);
  const f = [path.join(FIXTURES, name), path.join(OUT, name)].find((p) => fs.existsSync(p));
  if (!f) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': f.endsWith('.pdf') ? 'application/pdf' : f.endsWith('.png') ? 'image/png' : 'text/html; charset=utf-8' });
  fs.createReadStream(f).pipe(res);
}).listen(38080, '127.0.0.1');
