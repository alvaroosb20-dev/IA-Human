// Indica al frontend qué servicios están configurados (sin revelar claves).
export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    chat: Boolean(process.env.ANTHROPIC_API_KEY || process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY),
    tts: Boolean(process.env.ELEVENLABS_API_KEY || process.env.GEMINI_API_KEY),
    auth: Boolean(process.env.APP_PASSWORD),
    simli: Boolean(process.env.SIMLI_API_KEY),
  });
}
