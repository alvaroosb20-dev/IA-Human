import { checkAuth } from './_auth.js';

// Cerebro del agente con varios proveedores en cadena: si uno está saturado o tarda, pasa al siguiente.
// Orden: Anthropic (de pago) → Groq (gratis y muy rápido) → Gemini (gratis).
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  if (!checkAuth(req, res)) return;

  const { system, messages, stream } = req.body || {};
  if (typeof system !== 'string' || !Array.isArray(messages) || !messages.length) {
    return res.status(400).json({ error: 'Petición no válida' });
  }
  const msgs = messages.slice(-24).map(m => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: String(m.content || '').slice(0, 8000),
  }));
  const sys = system.slice(0, 60000);

  const opened = await openStream(sys, msgs);
  if (!opened.r) return res.status(502).json({ error: opened.error });
  const { r, pick } = opened;

  if (!stream) {
    let text = '';
    await readSSE(r, pick, t => { text += t; });
    return res.status(200).json({ text });
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
  await readSSE(r, pick, t => res.write(t));
  res.end();
}

// Lista de intentos (proveedor + modelo), según las claves que haya en Vercel.
function attempts() {
  const list = [];
  if (process.env.ANTHROPIC_API_KEY) list.push({ p: 'anthropic', model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5' });
  if (process.env.GROQ_API_KEY) {
    for (const model of new Set([process.env.GROQ_MODEL, 'llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'llama-3.1-8b-instant'].filter(Boolean))) list.push({ p: 'groq', model });
  }
  if (process.env.GEMINI_API_KEY) {
    for (const model of GEMINI_MODELS()) list.push({ p: 'gemini', model });
  }
  return list;
}
export const GEMINI_MODELS = () => [...new Set([process.env.GEMINI_MODEL, 'gemini-2.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-2.0-flash', 'gemini-2.5-flash', 'gemini-flash-latest'].filter(Boolean))];

function request(a, system, messages) {
  if (a.p === 'anthropic') return {
    url: 'https://api.anthropic.com/v1/messages',
    headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: { model: a.model, max_tokens: 700, system, messages, stream: true },
    pick: j => (j.type === 'content_block_delta' && j.delta?.text) || '',
  };
  if (a.p === 'groq') return {
    url: 'https://api.groq.com/openai/v1/chat/completions',
    headers: { authorization: 'Bearer ' + process.env.GROQ_API_KEY },
    body: {
      model: a.model, stream: true, max_tokens: 700, temperature: 0.7,
      ...(a.model.includes('gpt-oss') ? { reasoning_effort: 'low' } : {}),
      messages: [{ role: 'system', content: system }, ...messages],
    },
    pick: j => j.choices?.[0]?.delta?.content || '',
  };
  return {
    url: `https://generativelanguage.googleapis.com/v1beta/models/${a.model}:streamGenerateContent?alt=sse`,
    headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY },
    body: {
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      generationConfig: { maxOutputTokens: 700, temperature: 0.7, ...(a.model.startsWith('gemini-2.5') ? { thinkingConfig: { thinkingBudget: 0 } } : {}) },
    },
    pick: j => (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join(''),
  };
}

// Abre el primer proveedor que conteste a tiempo.
export async function openStream(system, messages) {
  const list = attempts();
  if (!list.length) return { error: 'Falta una clave del cerebro en Vercel: GROQ_API_KEY o GEMINI_API_KEY (gratis) o ANTHROPIC_API_KEY' };
  const t0 = Date.now(); let error = 'Ningún cerebro disponible ahora mismo';
  for (const a of list) {
    if (Date.now() - t0 > 30000) break;
    const q = request(a, system, messages);
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const r = await fetch(q.url, { method: 'POST', headers: { 'content-type': 'application/json', ...q.headers }, body: JSON.stringify(q.body), signal: ctrl.signal });
      clearTimeout(timer);
      if (r.ok && r.body) return { r, pick: q.pick, used: a };
      const j = await r.json().catch(() => ({}));
      error = `${a.p} (${a.model}): ${j?.error?.message || 'HTTP ' + r.status}`;
    } catch {
      clearTimeout(timer);
      error = `${a.p} (${a.model}): no responde`;
    }
  }
  return { error };
}

// Lee eventos SSE y entrega solo el texto. Si el modelo se queda callado 15 s, corta.
export async function readSSE(r, pick, onText) {
  const reader = r.body.getReader(), dec = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { value, done } = await Promise.race([reader.read(), new Promise(ok => setTimeout(() => ok({ done: true }), 15000))]);
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        try { const t = pick(JSON.parse(data)); if (t) onText(t); } catch {}
      }
    }
  } catch {}
  try { reader.cancel(); } catch {}
}
