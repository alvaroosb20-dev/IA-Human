import { checkAuth } from './_auth.js';

// Cerebro del agente: llama a la API de Claude (Anthropic) con la clave guardada en Vercel.
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  if (!checkAuth(req, res)) return;
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return res.status(500).json({ error: 'Falta ANTHROPIC_API_KEY en Vercel' });

  const { system, messages } = req.body || {};
  if (typeof system !== 'string' || !Array.isArray(messages) || !messages.length) {
    return res.status(400).json({ error: 'Petición no válida' });
  }
  const clean = messages.slice(-24).map(m => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: String(m.content || '').slice(0, 8000),
  }));

  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
        max_tokens: 700,
        system: system.slice(0, 60000),
        messages: clean,
      }),
    });
    const j = await r.json();
    if (!r.ok) return res.status(502).json({ error: j?.error?.message || 'Error de Anthropic' });
    const text = (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    res.status(200).json({ text });
  } catch (e) {
    res.status(502).json({ error: 'No se pudo contactar con Anthropic' });
  }
}
