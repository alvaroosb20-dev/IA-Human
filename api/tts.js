import { checkAuth } from './_auth.js';

// Voz del agente. Primero ElevenLabs; si falla o no hay clave, la voz de Gemini (Google, plan gratis).
// Devuelve audio en base64 y el tiempo de cada letra, que el frontend convierte en visemas.
// Las cuentas gratis de ElevenLabs solo pueden usar por API las voces de su cuenta (no las de la biblioteca).
// Por eso, si no se indica una voz, se busca automáticamente una de la cuenta.
let voiceCache = null;
async function pickElevenVoice(g) {
  const env = g === 'M' ? process.env.ELEVENLABS_VOICE_M : process.env.ELEVENLABS_VOICE_F;
  if (env) return env;
  if (!voiceCache) {
    const r = await fetch('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.detail?.message || 'No se pudo leer la lista de voces');
    voiceCache = j.voices || [];
  }
  const want = g === 'M' ? 'male' : 'female';
  const usable = voiceCache.filter(v => ['premade', 'default', 'cloned', 'generated', 'professional'].includes(v.category) || !v.sharing);
  const pick = usable.find(v => (v.labels?.gender || '').toLowerCase() === want && /spanish|español|es\b/i.test(JSON.stringify(v.labels || {})))
    || usable.find(v => (v.labels?.gender || '').toLowerCase() === want)
    || usable[0] || voiceCache[0];
  if (!pick) throw new Error('Tu cuenta de ElevenLabs no tiene voces disponibles');
  return pick.voice_id;
}
const GEMINI_VOICES = { F: 'Kore', M: 'Puck' };

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  if (!checkAuth(req, res)) return;
  const { text, gender, speed, format } = req.body || {};
  if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'Texto vacío' });
  const g = gender === 'M' ? 'M' : 'F';
  const pcm = format === 'pcm';
  const errors = [];

  if (process.env.ELEVENLABS_API_KEY) {
    try { return res.status(200).json(await eleven(text, g, speed, pcm)); }
    catch (e) { errors.push('ElevenLabs: ' + e.message); }
  }
  if (process.env.GEMINI_API_KEY) {
    try { return res.status(200).json(await geminiTts(text, g, pcm)); }
    catch (e) { errors.push('Gemini voz: ' + e.message); }
  }
  res.status(errors.length ? 502 : 501).json({ error: errors.join(' | ') || 'no_key' });
}

export async function eleven(text, g, speed, pcm) {
  const voice = await pickElevenVoice(g);
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}/with-timestamps?output_format=${pcm ? 'pcm_16000' : 'mp3_44100_128'}`, {
    method: 'POST',
    headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({
      text: text.slice(0, 2500),
      model_id: process.env.ELEVENLABS_MODEL || 'eleven_flash_v2_5', // rápido y gasta la mitad de créditos
      voice_settings: { stability: 0.45, similarity_boost: 0.8, speed: Math.min(1.2, Math.max(0.7, Number(speed) || 1)) },
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.audio_base64) {
    const d = j?.detail;
    throw new Error(typeof d === 'string' ? d : d?.message || d?.status || 'HTTP ' + r.status);
  }
  return { audio_base64: j.audio_base64, alignment: j.alignment || j.normalized_alignment, provider: 'elevenlabs' };
}

// Gemini TTS devuelve PCM 16 bits a 24 kHz. Para el vídeo lo pasamos a 16 kHz; para el 3D lo envolvemos en WAV.
export async function geminiTts(text, g, pcm) {
  const models = [...new Set([process.env.GEMINI_TTS_MODEL, 'gemini-2.5-flash-preview-tts', 'gemini-2.5-flash-tts', 'gemini-2.5-pro-preview-tts'].filter(Boolean))];
  let lastErr = 'sin respuesta';
  const tries = models.flatMap(m => [m, m]); // cada modelo se intenta dos veces: a veces responde sin audio
  for (const model of tries) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: text.slice(0, 2000) }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: process.env['GEMINI_VOICE_' + g] || GEMINI_VOICES[g] } } },
        },
      }),
    });
    const j = await r.json().catch(() => ({}));
    const part = (j.candidates?.[0]?.content?.parts || []).find(p => p.inlineData?.data);
    if (r.ok && part) {
      const rate = Number((part.inlineData.mimeType || '').match(/rate=(\d+)/)?.[1]) || 24000;
      let pcmBuf = Buffer.from(part.inlineData.data, 'base64');
      if (pcm && rate !== 16000) pcmBuf = resample(pcmBuf, rate, 16000);
      const outRate = pcm ? 16000 : rate;
      const seconds = pcmBuf.length / 2 / outRate;
      const audio = pcm ? pcmBuf : wav(pcmBuf, outRate);
      return { audio_base64: audio.toString('base64'), alignment: estimateAlignment(text, seconds), provider: 'gemini' };
    }
    lastErr = j?.error?.message || (r.ok ? 'respuesta sin audio' : 'HTTP ' + r.status);
    if (!r.ok && ![400, 404, 429, 500, 503].includes(r.status)) break;
  }
  throw new Error(lastErr);
}

function resample(buf, from, to) {
  const inS = new Int16Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 2));
  const n = Math.floor(inS.length * to / from), out = new Int16Array(n), k = from / to;
  for (let i = 0; i < n; i++) {
    const x = i * k, i0 = Math.floor(x), f = x - i0, a = inS[i0] || 0, b = inS[i0 + 1] ?? a;
    out[i] = Math.round(a + (b - a) * f);
  }
  return Buffer.from(out.buffer);
}
function wav(pcmBuf, rate) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcmBuf.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcmBuf.length, 40);
  return Buffer.concat([h, pcmBuf]);
}
// Sin marcas de tiempo reales: reparte la duración entre las letras (vocales más largas, pausas en signos).
function estimateAlignment(text, seconds) {
  const chars = [...text], w = chars.map(c => /[aeiouáéíóú]/i.test(c) ? 1 : /\s/.test(c) ? .5 : /[,;:]/.test(c) ? 2.5 : /[.!?…]/.test(c) ? 4 : .7);
  const total = w.reduce((a, b) => a + b, 0) || 1, lead = Math.min(.15, seconds * .05), k = (seconds - lead * 2) / total;
  const st = [], en = []; let t = lead;
  for (const x of w) { st.push(+t.toFixed(3)); t += x * k; en.push(+t.toFixed(3)); }
  return { characters: chars, character_start_times_seconds: st, character_end_times_seconds: en };
}
