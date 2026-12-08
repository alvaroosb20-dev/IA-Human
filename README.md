# AI Human — agente virtual con apariencia humana

Avatar realista de vídeo (Simli) o avatar 3D gratis que habla con voz y mueve los labios sincronizados (visemas), te escucha por micrófono, cambia de expresión y gesticula, y responde con Claude usando los documentos que le subas.

## Qué incluye

| Parte | Cómo funciona |
|---|---|
| Videollamada realista | [Simli](https://www.simli.com): persona real en vídeo con la boca sincronizada al audio. Se activa con un toque y se corta sola tras 2 min sin hablar para ahorrar minutos |
| Avatar 3D (respaldo) | [TalkingHead](https://github.com/met4citizen/TalkingHead) + Three.js. Parpadeo, mirada al usuario, respiración, gestos con las manos y estados de ánimo |
| Lip-sync | Visemas Oculus a partir del texto (reglas para español). Con ElevenLabs se usa el tiempo exacto de cada letra |
| Voz | ElevenLabs si hay clave; si no, la voz del propio dispositivo (gratis) |
| Micrófono | Reconocimiento de voz del navegador (Safari en iPhone y Chrome). Se para solo cuando dejas de hablar. Modo “Conversación continua” |
| Cerebro | Claude (Anthropic) a través de `/api/chat`. La clave nunca llega al navegador |
| Conocimiento | PDF, DOCX, TXT, MD, CSV, JSON o texto pegado. Se trocea y se busca con BM25 en el navegador |
| Emociones | La IA etiqueta cada respuesta: alegría, sorpresa, concentración, preocupación o neutral |

Sin dependencias ni compilación: Vercel lo publica tal cual.

```
index.html        Interfaz
js/app.js         Avatar, voz, micrófono, chat y ajustes
js/lipsync.js     Texto → visemas
js/knowledge.js   Lectura de documentos y búsqueda
api/chat.js       Claude (Anthropic)
api/tts.js        ElevenLabs con marcas de tiempo
api/status.js     Qué servicios están configurados
```

## Publicarlo en Vercel desde el iPhone

1. En vercel.com → **Add New → Project** → importa este repositorio → **Deploy**.
2. Ve a **Settings → Environment Variables** y añade las claves de abajo.
3. En **Deployments**, pulsa **Redeploy** para que las claves surtan efecto.

## Variables de entorno

| Variable | Obligatoria | Para qué |
|---|---|---|
| `GROQ_API_KEY` | Recomendada | Cerebro gratis y muy rápido. Se crea en console.groq.com → API Keys |
| `GEMINI_API_KEY` | Recomendada | Cerebro gratis (plan gratuito de Google). Se crea en aistudio.google.com → Get API key |
| `ANTHROPIC_API_KEY` | Una de las dos | Cerebro de pago (Claude). Si están las dos, se usa esta |
| `ELEVENLABS_API_KEY` | Para la videollamada | Voz natural. Se crea en elevenlabs.io → Developers → API Keys |
| `SIMLI_API_KEY` | Para la videollamada | Avatar de vídeo realista. Se crea en app.simli.com → API Key |
| `SIMLI_FACE_ID` | No | Cara por defecto (también se elige en Ajustes) |
| `ELEVENLABS_VOICE_F` / `ELEVENLABS_VOICE_M` | No | ID de la voz femenina/masculina que prefieras de ElevenLabs |
| `ANTHROPIC_MODEL` | No | Por defecto `claude-sonnet-5-5`. `claude-haiku-5-5` es más barato y más rápido |
| `APP_PASSWORD` | Recomendada | Contraseña para que nadie use tu web gastando tus créditos |

## Costes aproximados (diciembre 2026)

- **Claude Sonnet 5.5:** 2 $ por millón de tokens de entrada y 10 $ por millón de salida. Cada respuesta con documentos ronda 1 céntimo. Para empezar, recarga 5 $ en console.anthropic.com.
- **ElevenLabs:** el plan Free da 10.000 créditos al mes (unos 10 minutos de voz), sin uso comercial. El Starter cuesta unos 6 $/mes (30.000 créditos, con licencia comercial).
- **Simli:** plan gratis con 50 minutos de videollamada al mes. De pago, unos 10 $/mes por 1.000 minutos.
- **Vercel y avatar 3D:** gratis.

## Avatares y licencias

Los avatares de ejemplo vienen del repositorio de TalkingHead:

- **Avaturn**, **Ready Player Me** y **AvatarSDK**: solo uso no comercial.
- **MPFB**: CC0, se puede usar comercialmente.

Para vender el producto con otra cara, crea tu propio avatar (por ejemplo en Avaturn, a partir de una foto), exporta el `.glb` con blendshapes ARKit y visemas Oculus, súbelo a este repositorio y pon su URL en **Ajustes → Avatar → Mi avatar (URL)**.

## Limitaciones actuales

- Los documentos y el historial se guardan en el navegador (localStorage), no en una base de datos. El siguiente paso es Supabase con pgvector.
- Con la voz del dispositivo el lip-sync es una estimación que se recalibra frase a frase. El sincronizado exacto llega con ElevenLabs.
- La “conversación continua” reactiva el micrófono al acabar cada respuesta. Algunos iPhone exigen tocar el botón cada vez.
- Dentro del visor de Claude no funciona: ábrelo en Safari o Chrome.
