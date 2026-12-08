import { checkAuth } from './_auth.js';

// Cerebro del agente. Usa Gemini (Google, tiene plan gratis) o Claude (Anthropic, de pago),
// según la clave que haya en Vercel. Si están las dos, usa ANTHROPIC_API_KEY.
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  if (!checkAuth(req, res)) return;

  const { system, messages } = req.body || {};
  if (typeof system !== 'string' || !Array.isArray(messages) || !messages.length) {
    return res.status(400).json({ error: 'Petición no válida' });
  }
  const clean = messages.slice(-24).map(m => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: String(m.content || '').slice(0, 8000),
  }));
  const sys = system.slice(0, 60000);

  try {
    if (process.env.ANTHROPIC_API_KEY) return res.status(200).json({ text: await askAnthropic(sys, clean) });
    if (process.env.GEMINI_API_KEY) return res.status(200).json({ text: await askGemini(sys, clean) });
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

async function askGemini(system, messages) {
  const model = process.env.GEMINI_MODEL || 'gemini-flash-latest';
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      generationConfig: { maxOutputTokens: 700, temperature: 0.7 },
    }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message || 'Error de Gemini');
  return (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
}
