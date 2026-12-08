import { checkAuth } from './_auth.js';
import { geminiFetch } from './chat.js';
import { eleven, geminiTts } from './tts.js';

// Diagnóstico: prueba cada servicio con una petición mínima y dice qué falla (sin mostrar claves).
export default async function handler(req, res) {
  if (!checkAuth(req, res)) return;
  res.setHeader('Cache-Control', 'no-store');
  const out = {};
  const t = async (name, fn) => { const t0 = Date.now(); try { out[name] = { ok: true, ...(await fn()), ms: Date.now() - t0 }; } catch (e) { out[name] = { ok: false, error: String(e.message || e).slice(0, 300), ms: Date.now() - t0 }; } };

  await t('cerebro', async () => {
    if (process.env.ANTHROPIC_API_KEY) return { proveedor: 'Anthropic' };
    if (!process.env.GEMINI_API_KEY) throw new Error('Falta GEMINI_API_KEY');
    const r = await geminiFetch('Responde solo: ok', [{ role: 'user', content: 'Di ok' }], false);
    const j = await r.json();
    if (!r.ok) throw new Error(j?.error?.message || 'HTTP ' + r.status);
    return { proveedor: 'Gemini', modelo: r.url.split('/models/')[1]?.split(':')[0] };
  });
  await t('voz ElevenLabs', async () => {
    if (!process.env.ELEVENLABS_API_KEY) throw new Error('Falta ELEVENLABS_API_KEY');
    const r = await eleven('Hola.', 'F', 1, true);
    return { bytes: Math.round(r.audio_base64.length * .75) };
  });
  await t('voz Gemini (respaldo)', async () => {
    if (!process.env.GEMINI_API_KEY) throw new Error('Falta GEMINI_API_KEY');
    const r = await geminiTts('Hola, soy tu asistente. ¿En qué te puedo ayudar hoy?', 'F', true);
    return { bytes: Math.round(r.audio_base64.length * .75) };
  });
  await t('video', async () => {
    if (!process.env.SIMLI_API_KEY) throw new Error('Falta SIMLI_API_KEY');
    return {};
  });
  res.status(200).json(out);
}
