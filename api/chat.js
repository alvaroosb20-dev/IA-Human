import { checkAuth } from './_auth.js';

// Cerebro del agente. Usa Gemini (Google, tiene plan gratis) o Claude (Anthropic, de pago),
// según la clave que haya en Vercel. Si están las dos, usa ANTHROPIC_API_KEY.
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  if (!checkAuth(req, res)) return;

  const { system, messages, stream } = req.body || {};
  if (typeof system !== 'string' || !Array.isArray(messages) || !messages.length) {
    return res.status(400).json({ error: 'Petición no válida' });
  }
  const clean = messages.slice(-24).map(m => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: String(m.content || '').slice(0, 8000),
  }));
  const sys = system.slice(0, 60000);

  if (stream && (process.env.ANTHROPIC_API_KEY || process.env.GEMINI_API_KEY)) return streamAnswer(res, sys, clean);

  try {
    if (process.env.ANTHROPIC_API_KEY) return res.status(200).json({ text: await askAnthropic(sys, clean) });
    if (process.env.GEMINI_API_KEY) {
      const r = await geminiFetch(sys, clean, false);
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error?.message || 'Error de Gemini');
      return res.status(200).json({ text: (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('') });
    }
    return res.status(500).json({ error: 'Falta GEMINI_API_KEY (gratis) o ANTHROPIC_API_KEY en Vercel' });
  } catch (e) {
    return res.status(502).json({ error: e.message || 'Error del cerebro' });
  }
}

async function askAnthropic(system, messages) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5', max_tokens: 700, system, messages }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message || 'Error de Anthropic');
  return (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
}

// Si un modelo de Gemini está saturado (pasa a menudo en el plan gratis), se prueba el siguiente.
// Primero los «lite»: responden mucho antes y para conversar van sobrados.
export const GEMINI_MODELS = () => [...new Set([process.env.GEMINI_MODEL, 'gemini-2.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-2.0-flash', 'gemini-2.5-flash', 'gemini-flash-latest'].filter(Boolean))];
export async function geminiFetch(system, messages, streaming) {
  const bodyFor = model => JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
    // Sin «pensar» antes de hablar en los 2.5: la respuesta empieza mucho antes.
    generationConfig: { maxOutputTokens: 700, temperature: 0.7, ...(model.startsWith('gemini-2.5') ? { thinkingConfig: { thinkingBudget: 0 } } : {}) },
  });
  let last = null; const t0 = Date.now();
  for (const model of GEMINI_MODELS()) {
    const body = bodyFor(model);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:` + (streaming ? 'streamGenerateContent?alt=sse' : 'generateContent');
    // Si un modelo no contesta en 7 s, pasamos al siguiente en vez de quedarnos colgados.
    if (Date.now() - t0 > 22000) break;
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 7000);
    let r;
    try { r = await fetch(url, { method: 'POST', headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, 'content-type': 'application/json' }, body, signal: ctrl.signal }); }
    catch { clearTimeout(timer); last = { ok: false, status: 504, json: async () => ({ error: { message: 'Gemini no responde (' + model + ')' } }) }; continue; }
    clearTimeout(timer);
    if (r.ok) return r;
    last = r;
    if (![400, 404, 429, 500, 503].includes(r.status)) break; // clave mala, etc.: no sirve probar otro
  }
  return last || { ok: false, status: 504, json: async () => ({ error: { message: 'Gemini no responde ahora mismo' } }) };
}


// Streaming: va mandando el texto al navegador según lo genera el modelo, para que el avatar empiece a hablar antes.
async function streamAnswer(res, system, messages) {
  let r, pick;
  try {
    if (process.env.ANTHROPIC_API_KEY) {
      r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5', max_tokens: 700, system, messages, stream: true }),
      });
      pick = j => (j.type === 'content_block_delta' && j.delta?.text) || '';
    } else {
      r = await geminiFetch(system, messages, true);
      pick = j => (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
    }
  } catch {
    return res.status(502).json({ error: 'No se pudo contactar con el cerebro' });
  }
  if (!r.ok || !r.body) {
    const j = await r.json().catch(() => ({}));
    return res.status(502).json({ error: j?.error?.message || 'Error del cerebro' });
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
  const reader = r.body.getReader(), dec = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      // Si el modelo se queda callado 15 s a mitad de respuesta, cerramos con lo que haya.
      const { value, done } = await Promise.race([reader.read(), new Promise(ok => setTimeout(() => ok({ done: true }), 15000))]);
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        try { const t = pick(JSON.parse(data)); if (t) res.write(t); } catch {}
      }
    }
  } catch {}
  res.end();
}
