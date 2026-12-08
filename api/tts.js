import { checkAuth } from './_auth.js';

// Voz natural con ElevenLabs. Devuelve el audio y el tiempo exacto de cada letra,
// que el frontend convierte en visemas para el lip-sync.
const DEFAULT_VOICES = {
  F: '21m00Tcm4TlvDq8ikWAM', // Rachel (voz prediseñada de ElevenLabs)
  M: 'pNInz6obpgDQGcFmaJgB', // Adam (voz prediseñada de ElevenLabs)
};

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  if (!checkAuth(req, res)) return;
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) return res.status(501).json({ error: 'no_key' });

  const { text, gender, speed, format } = req.body || {};
  // 'pcm' = audio crudo 16 kHz para el avatar de vídeo (Simli); por defecto mp3 para el avatar 3D.
  const outFmt = format === 'pcm' ? 'pcm_16000' : 'mp3_44100_128';
  if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'Texto vacío' });
  const voice = gender === 'M'
    ? (process.env.ELEVENLABS_VOICE_M || DEFAULT_VOICES.M)
    : (process.env.ELEVENLABS_VOICE_F || DEFAULT_VOICES.F);

  try {
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}/with-timestamps?output_format=${outFmt}`, {
      method: 'POST',
      headers: { 'xi-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({
        text: text.slice(0, 2500),
        model_id: process.env.ELEVENLABS_MODEL || 'eleven_flash_v2_5', // rápido y gasta la mitad de créditos
        voice_settings: {
          stability: 0.45,
          similarity_boost: 0.8,
          speed: Math.min(1.2, Math.max(0.7, Number(speed) || 1)),
        },
      }),
    });
    const j = await r.json();
    if (!r.ok) return res.status(502).json({ error: j?.detail?.message || j?.detail || 'Error de ElevenLabs' });
    res.status(200).json({ audio_base64: j.audio_base64, alignment: j.alignment || j.normalized_alignment });
  } catch (e) {
    res.status(502).json({ error: 'No se pudo contactar con ElevenLabs' });
  }
}
