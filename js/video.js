// Avatar de vídeo realista (Simli): una persona real cuya boca se mueve con el audio que le mandamos.
let SimliClient = null, LogLevel = null, client = null, active = false;

// Caras de mujer de la galería de Simli (Trinity-2). Se pueden probar con el botón «Cambiar cara».
export const FACES = {
  '80459b57-2d66-4ca7-8682-59e1c649bc53': 'Elena',
  '99126e69-c224-404c-9aed-80805c1c9a94': 'Sophie',
  'c060fe44-9b14-43e8-b92c-83a0e230db11': 'Kate',
  '4cfcd276-d8c0-4652-bb7c-2096815d13f0': 'Charlotte',
  '8b1a04c8-b548-452f-bf7f-04907ea9720f': 'Lina',
  '8ef039c1-06d7-4ea7-b01c-6b620c755a92': 'Ruby',
  '66d1f5af-9b9b-49e2-a97f-6f5f3d59a2d5': 'Tina',
  'a6d08e06-038a-4b32-84ae-b02e0f0f1140': 'Zahra',
  'bf13113a-355a-4d97-8b90-4edccd1da7b2': 'Cara de ejemplo de Simli',
};

export const isActive = () => active;

export async function startVideo({ faceId, api, video, audio, onStop }) {
  if (!SimliClient) {
    const m = await import('https://esm.sh/simli-client');
    SimliClient = m.SimliClient; LogLevel = m.LogLevel;
  }
  const { session_token } = await api('/api/simli-token', { faceId });
  const c = new SimliClient(session_token, video, audio, null, LogLevel ? LogLevel.ERROR : 2);
  client = c;
  // Solo cuenta el «stop» de la sesión actual (al cambiar de cara se cierra la anterior).
  c.on('stop', () => { if (client !== c) return; active = false; client = null; onStop?.('stop'); });
  c.on('error', e => { console.warn('Simli', e); });
  await c.start();
  if (client === c) active = true;
}

// Audio PCM16 mono 16 kHz, en trozos de ~6000 bytes como recomienda Simli.
export function sendPcm(bytes) {
  if (!client) return;
  for (let i = 0; i < bytes.length; i += 6000) client.sendAudioData(bytes.subarray(i, i + 6000));
}

export function clear() { try { client?.ClearBuffer(); } catch {} }

export async function stopVideo() {
  const c = client; client = null; active = false;
  try { await c?.stop(); } catch {}
}
