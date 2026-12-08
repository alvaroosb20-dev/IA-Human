import { checkAuth } from './_auth.js';

// Crea un token de sesión de Simli (avatar de vídeo realista). La clave nunca llega al navegador.
const DEFAULT_FACE = 'bf13113a-355a-4d97-8b90-4edccd1da7b2';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  if (!checkAuth(req, res)) return;
  const key = process.env.SIMLI_API_KEY;
  if (!key) return res.status(501).json({ error: 'no_key' });

  const asked = (req.body || {}).faceId;
  const faceId = (asked && UUID.test(asked)) ? asked : (process.env.SIMLI_FACE_ID || DEFAULT_FACE);

  try {
    const r = await fetch('https://api.simli.ai/compose/token', {
      method: 'POST',
      headers: { 'x-simli-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({
        faceId,
        handleSilence: true,
        maxSessionLength: 600, // 10 min por sesión para no gastar los minutos gratis
        maxIdleTime: 120,      // se corta sola tras 2 min sin hablar
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.session_token) {
      const d = j.detail;
      return res.status(502).json({ error: typeof d === 'string' ? d : 'Simli no ha dado sesión' });
    }
    res.status(200).json({ session_token: j.session_token });
  } catch {
    res.status(502).json({ error: 'No se pudo contactar con Simli' });
  }
}
