import { TalkingHead } from 'talkinghead';
import { VISEMES, STRENGTH, textTimeline, alignmentToLipsync } from './lipsync.js';
import { chunk, retrieve, readFile } from './knowledge.js';
import * as V from './video.js';

const $ = id => document.getElementById(id);

/* ---------------- configuración ---------------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem('aih_' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('aih_' + k, JSON.stringify(v)); return true; } catch { return false; } },
};
const AV_BASE = 'https://cdn.jsdelivr.net/gh/met4citizen/TalkingHead@main/avatars/';
const AVATARS = {
  avaturn:   { name: 'Avaturn · realista (mujer)', url: AV_BASE + 'avaturn.glb', body: 'F', lic: 'Licencia: solo uso no comercial. Para vender el producto usa tu propio avatar.' },
  brunette:  { name: 'Ready Player Me (mujer)', url: AV_BASE + 'brunette.glb', body: 'F', lic: 'Licencia CC BY-NC 4.0: solo uso no comercial.' },
  mpfb:      { name: 'MPFB (libre)', url: AV_BASE + 'mpfb.glb', body: 'F', lic: 'Licencia CC0: se puede usar comercialmente.' },
  avatarsdk: { name: 'AvatarSDK (hombre)', url: AV_BASE + 'avatarsdk.glb', body: 'M', lic: 'Licencia: solo uso no comercial.' },
  custom:    { name: 'Mi avatar (URL)', url: '', body: 'F', lic: 'Un .glb con blendshapes ARKit y visemas Oculus (p. ej. exportado de Avaturn).' },
};
const CREATOR = 'Mi creador es Álvaro Santana Bencomo, de Santa Cruz de Tenerife. Es emprendedor independiente y desarrollador web freelance: con su marca Desarrollo Web (Instagram @desarrolladorweb2026) crea páginas web para negocios de toda España, como restaurantes, estudios de tatuaje, gimnasios o talleres. También desarrolla sus propios proyectos de comercio electrónico, branding, apps y productos digitales. Es autodidacta y trabaja todo desde su iPhone.';
const DEF = { face: '80459b57-2d66-4ca7-8682-59e1c649bc53', creator: CREATOR, dvoice: '', avatar: 'avaturn', url: '', name: 'Nova', persona: 'cercana', custom: '', gender: 'F', lang: 'es', rate: 1, tone: 'calido', formal: 'tu' };
const cfg = Object.assign({}, DEF, store.get('cfg', {}));
let docs = store.get('docs', []);
let hist = store.get('hist', []);
let appKey = store.get('key', '');
let svc = { chat: false, tts: false, auth: false, simli: false };

/* ---------------- avatar 3D ---------------- */
let head = null, avatarReady = false;
async function loadAvatar() {
  const a = AVATARS[cfg.avatar] || AVATARS.avaturn;
  const url = cfg.avatar === 'custom' ? cfg.url : a.url;
  if (!url) { $('loadT').textContent = 'Añade la URL de tu avatar en Ajustes.'; return; }
  $('loader').hidden = false; $('loadT').textContent = 'Cargando avatar 3D…'; $('loadBar').style.width = '0';
  avatarReady = false;
  try {
    if (!head) {
      head = new TalkingHead($('avatar'), {
        ttsEndpoint: '',
        lipsyncModules: ['en'],
        lipsyncLang: 'en',
        cameraView: 'upper',
        cameraRotateEnable: false,
        cameraPanEnable: false,
        cameraZoomEnable: false,
        avatarMood: 'neutral',
        mixerGainSpeech: 3,
      });
    }
    await head.showAvatar({
      url,
      body: cfg.avatar === 'custom' ? cfg.gender : a.body,
      avatarMood: 'neutral',
      lipsyncLang: 'en',
    }, ev => {
      if (ev.lengthComputable) $('loadBar').style.width = Math.round(ev.loaded / ev.total * 100) + '%';
    });
    avatarReady = true; $('loader').hidden = true;
  } catch (e) {
    console.error(e);
    $('loadT').textContent = 'No se pudo cargar el avatar: ' + (e.message || e);
  }
}
document.addEventListener('visibilitychange', () => {
  if (!head) return;
  document.visibilityState === 'visible' ? head.start() : head.stop();
});

/* Emociones → humor del avatar + gesto facial */
const EMO = {
  neutral: { mood: 'neutral' },
  alegria: { mood: 'happy', emoji: '😊', gesture: 'thumbup' },
  sorpresa: { mood: 'neutral', emoji: '😮', gesture: 'handup' },
  concentracion: { mood: 'neutral', emoji: '🤔', gesture: 'index' },
  preocupacion: { mood: 'sad', emoji: '😟', gesture: 'shrug' },
};
function setEmotion(e, withGesture) {
  if (!head || !avatarReady) return;
  const m = EMO[e] || EMO.neutral;
  try { head.setMood(m.mood); } catch {}
  if (m.emoji) try { head.speakEmoji(m.emoji); } catch {}
  if (withGesture && m.gesture && Math.random() < .6) try { head.playGesture(m.gesture, 2.5); } catch {}
}

/* ---------------- estados ---------------- */
let state = 'idle';
const ST = { idle: ['En espera', '#c9d2dc'], listening: ['Escuchando…', '#7cc4ff'], thinking: ['Pensando…', '#e8eef4'], speaking: ['Hablando', '#9fd6ff'] };
function setState(s) {
  state = s;
  $('status').dataset.s = s; $('statusT').textContent = ST[s][0];
  document.documentElement.style.setProperty('--glow', ST[s][1]);
  $('stopBtn').hidden = !(s === 'speaking' || s === 'thinking');
  if (head && avatarReady && (s === 'listening' || s === 'thinking')) try { head.makeEyeContact(3000); } catch {}
}

/* ---------------- voz (salida) ---------------- */
let token = 0, browserPlay = null, unitMs = 70, endTimer = null;
const splitLines = t => (t.match(/[^.!?…]+[.!?…]*\s*/g) || [t]).map(x => x.trim()).filter(Boolean)
  .reduce((a, x) => { if (a.length && a[a.length - 1].length < 40) a[a.length - 1] += ' ' + x; else a.push(x); return a; }, []);

// Desbloqueo de audio en iPhone: el primer sonido tiene que salir de un toque del usuario.
let unlocked = false;
function unlockAudio() {
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
  if (head?.audioCtx?.state === 'suspended') head.audioCtx.resume().catch(() => {});
  if (unlocked || !('speechSynthesis' in window)) return;
  unlocked = true;
  try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch {}
}
document.addEventListener('pointerdown', unlockAudio, { passive: true });

// Visemas en tiempo real para la voz del navegador (no da audio, así que movemos los blendshapes nosotros).
const cur = Object.fromEntries(VISEMES.map(v => [v, 0]));
function setMorph(name, val) {
  const m = head?.mtAvatar?.['viseme_' + name];
  if (m) { m.realtime = val; m.needsUpdate = true; }
}
function clearMorphs() { VISEMES.forEach(v => { cur[v] = 0; setMorph(v, null); }); }
function lipLoop(now) {
  if (browserPlay && head && avatarReady) {
    const { tl } = browserPlay;
    const u = (now - browserPlay.t0) / (unitMs / cfg.rate);
    let g = null;
    if (u >= 0 && u <= tl.total) {
      while (browserPlay.i < tl.seg.length - 1 && tl.seg[browserPlay.i].e < u) browserPlay.i++;
      while (browserPlay.i > 0 && tl.seg[browserPlay.i].s > u) browserPlay.i--;
      g = tl.seg[browserPlay.i];
    }
    for (const v of VISEMES) {
      if (v === 'sil') continue;
      let target = 0;
      if (g && g.v === v) { const k = (u - g.s) / Math.max(.01, g.e - g.s); target = STRENGTH[v] * (.7 + .3 * Math.sin(Math.min(1, k) * Math.PI)); }
      cur[v] += (target - cur[v]) * .45;
      setMorph(v, cur[v] < .01 ? 0 : cur[v]);
    }
  }
  requestAnimationFrame(lipLoop);
}
requestAnimationFrame(lipLoop);

/* Cola de voz: cada frase se convierte en audio en cuanto está lista y suena en orden,
   así el agente empieza a hablar antes de terminar de pensar toda la respuesta. */
let chain = Promise.resolve(), endAt = 0, ttsWarned = false;
function endSpeech(tok) {
  if (tok !== token) return;
  browserPlay = null; clearMorphs(); clearTimeout(endTimer);
  setState('idle');
  setTimeout(() => { if (state === 'idle') $('caption').textContent = ''; }, 2500);
  if ($('convMode').checked && recSupported) setTimeout(() => { if (state === 'idle' && tok === token) startRec(); }, 400);
}
function stopSpeech() {
  token++;
  browserPlay = null; clearTimeout(endTimer); chain = Promise.resolve(); endAt = 0;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  try { head?.stopSpeaking?.(); } catch {}
  V.clear();
  if (head) clearMorphs();
  if (chatCtrl) { chatCtrl.abort(); chatCtrl = null; }
  if (state === 'speaking' || state === 'thinking') setState('idle');
}
function beginSpeech(tok, emo) {
  if (tok !== token) return;
  chain = Promise.resolve(); endAt = 0;
  setState('speaking'); setEmotion(emo, true);
}
const voiceMode = () => V.isActive() ? 'video' : (svc.tts && avatarReady ? 'eleven' : 'browser');
function sayChunk(text, tok) {
  text = (text || '').trim();
  if (!text || tok !== token) return;
  const m = voiceMode();
  // El audio de cada frase se pide ya, en paralelo; se reproduce cuando le toca.
  const pre = m === 'browser' ? null
    : api('/api/tts', { text, gender: cfg.gender, speed: cfg.rate, ...(m === 'video' ? { format: 'pcm' } : {}) }).catch(e => e);
  chain = chain.then(async () => {
    if (tok !== token) return;
    if (pre) {
      const r = await pre;
      if (tok !== token) return;
      if (!(r instanceof Error) && r.audio_base64) {
        try {
          const bytes = Uint8Array.from(atob(r.audio_base64), c => c.charCodeAt(0));
          let dur;
          if (m === 'video' && V.isActive()) { V.sendPcm(bytes); dur = bytes.length / 32000 * 1000; }
          else if (m === 'eleven') {
            const audio = await head.audioCtx.decodeAudioData(bytes.buffer);
            if (tok !== token) return;
            head.speakAudio({ audio, ...alignmentToLipsync(r.alignment || {}) }, { lipsyncLang: 'en' });
            dur = audio.duration * 1000;
          }
          if (dur) {
            const now = performance.now(), start = Math.max(now, endAt);
            endAt = start + dur;
            setTimeout(() => { if (tok === token) $('caption').textContent = text; }, Math.max(0, start - now));
            return;
          }
        } catch (e) { console.warn('Audio falló, uso la voz del dispositivo', e); }
      } else { console.warn('TTS falló, uso la voz del dispositivo', r); if (!ttsWarned) { ttsWarned = true; sys('La voz ha fallado (' + (r?.message || 'sin audio') + '). Uso la voz del iPhone y compruebo los servicios…'); runDiag(); } }
    }
    await speakLine(text, tok);
  });
}
function finishSpeech(tok) {
  chain = chain
    .then(() => new Promise(ok => { endTimer = setTimeout(ok, Math.max(0, endAt - performance.now()) + 500); }))
    .then(() => endSpeech(tok));
}
function speak(text, emo) {
  const tok = ++token;
  beginSpeech(tok, emo);
  splitLines(text).forEach(l => sayChunk(l, tok));
  finishSpeech(tok);
}

/* Videollamada realista: se arranca con un toque (el navegador lo exige) y se corta sola si no se usa. */
async function startVideoCall() {
  $('vStart').disabled = true; $('vStart').textContent = 'Conectando…';
  unlockAudio();
  // iPhone: el audio solo puede arrancar dentro del toque del usuario; lo «despertamos» ya.
  const a = $('simliAudio'); a.muted = false; a.volume = 1; a.play().catch(() => {});
  try {
    await V.startVideo({
      faceId: cfg.face, api, video: $('simliVideo'), audio: $('simliAudio'),
      onStop: () => { $('simliVideo').hidden = true; $('faceBtn').hidden = true; showVideoButton('▶ Reanudar videollamada'); },
    });
    $('simliVideo').hidden = false; $('vStart').hidden = true; $('faceBtn').hidden = false;
    $('simliVideo').play().catch(() => {});
    a.play().catch(() => { $('soundBtn').hidden = false; });
    setTimeout(() => speak(`Hola, soy ${cfg.name}. ¿En qué te puedo ayudar hoy?`, 'alegria'), 600);
  } catch (e) {
    sys('No se pudo iniciar la videollamada: ' + (e.message || e) + '. Sigo con el avatar 3D.');
    showVideoButton('▶ Reintentar videollamada');
  }
}
function showVideoButton(t) { const b = $('vStart'); b.textContent = t; b.disabled = false; b.hidden = false; }
$('vStart').onclick = startVideoCall;
$('soundBtn').onclick = () => { const a = $('simliAudio'); a.muted = false; a.play().then(() => { $('soundBtn').hidden = true; }).catch(e => sys('El iPhone no deja reproducir el sonido: ' + e.message)); unlockAudio(); };
// Prueba otra cara al momento: corta la sesión y abre otra con la siguiente de la lista.
$('faceBtn').onclick = async () => {
  const ids = Object.keys(V.FACES);
  cfg.face = ids[(ids.indexOf(cfg.face) + 1) % ids.length]; store.set('cfg', cfg);
  stopSpeech(); $('faceBtn').hidden = true;
  await V.stopVideo(); $('simliVideo').hidden = true;
  sys('Cara: ' + V.FACES[cfg.face]);
  startVideoCall();
};

function pickVoice() {
  const vs = voicesFor();
  const fem = /m(o|ó)nica|paulina|marisol|helena|elvira|luc(i|í)a|laura|sara|isabel|female|mujer|samantha|amelie|anna|alice|luciana|joana/i;
  const masc = /jorge|diego|juan|carlos|pablo|alvaro|enrique|male|hombre|daniel|thomas|luca|felipe/i;
  const g = cfg.gender === 'M' ? masc : fem;
  return vs.find(v => v.voiceURI === cfg.dvoice) || vs.find(v => g.test(v.name) && QUALITY.test(v.name)) || vs.find(v => QUALITY.test(v.name)) || vs.find(v => g.test(v.name)) || vs[0] || null;
}
function fillVoices() {
  const sel = $('cDVoice'), vs = voicesFor();
  sel.textContent = '';
  const o0 = document.createElement('option'); o0.value = ''; o0.textContent = vs.length ? 'Automática (la mejor disponible)' : 'No hay voces para este idioma'; sel.appendChild(o0);
  for (const v of vs) { const o = document.createElement('option'); o.value = v.voiceURI; o.textContent = `${v.name} (${v.lang})`; sel.appendChild(o); }
  sel.value = cfg.dvoice || '';
}
let lineStart = 0, prevTl = null, lineCount = 0;
function speakLine(line, tok) {
  return new Promise(done => {
    if (tok !== token) return done();
    if (!('speechSynthesis' in window)) { $('caption').textContent = line; return done(); }
    const tl = textTimeline(line), u = new SpeechSynthesisUtterance(line);
    u.lang = { es: 'es-ES', en: 'en-US', fr: 'fr-FR', de: 'de-DE', it: 'it-IT', pt: 'pt-PT' }[cfg.lang];
    u.rate = cfg.rate; const v = pickVoice(); if (v) u.voice = v;
    u.onstart = () => {
      if (tok !== token) return;
      const now = performance.now();
      // Autocalibración: ajusta la velocidad estimada con la duración real de la frase anterior.
      if (prevTl && lineStart) {
        const real = now - lineStart, pred = prevTl.total * unitMs / cfg.rate;
        if (real > 300 && real < 30000) unitMs = Math.max(45, Math.min(110, unitMs * (.6 + .4 * Math.max(.6, Math.min(1.6, real / pred)))));
      }
      lineStart = now; prevTl = tl; lineCount++;
      browserPlay = { tl, t0: now, i: 0 };
      $('caption').textContent = line;
      if (lineCount % 2 === 0 && head && avatarReady) try { head.playGesture(['side', 'index', 'handup'][lineCount % 3], 2); } catch {}
    };
    u.onboundary = e => {
      if (!browserPlay || tok !== token) return;
      const g = tl.seg.find(s => s.ci >= e.charIndex);
      if (g) browserPlay.t0 = performance.now() - g.s * unitMs / cfg.rate;
    };
    // Seguro anti-bloqueo: si el navegador no empieza a hablar o no avisa del final, seguimos.
    let finished = false;
    const fin = () => { if (finished) return; finished = true; clearTimeout(t1); clearTimeout(t2); browserPlay = null; done(); };
    const t1 = setTimeout(() => { if (!browserPlay) { console.warn('La voz del dispositivo no arrancó'); fin(); } }, 3000);
    const t2 = setTimeout(fin, tl.total * 110 / cfg.rate + 4000);
    u.onend = fin;
    u.onerror = e => { if (e.error === 'not-allowed') sys('El navegador bloqueó la voz. Toca la pantalla y vuelve a preguntar.'); fin(); };
    speechSynthesis.speak(u);
  });
}
function speakBrowser(text, tok) {
  let c = Promise.resolve();
  splitLines(text).forEach(l => { c = c.then(() => speakLine(l, tok)); });
  c.then(() => endSpeech(tok));
}
async function runDiag() {
  sys('Comprobando servicios…');
  try {
    const r = await fetch('/api/diag', { headers: { 'x-app-key': appKey } });
    const j = await r.json();
    const name = { cerebro: 'Cerebro', voz: 'Voz', video: 'Vídeo' };
    for (const k in j) sys(`${name[k] || k}: ${j[k].ok ? 'OK' : 'ERROR'}${j[k].modelo ? ' (' + j[k].modelo + ')' : ''}${j[k].ms ? ' · ' + j[k].ms + ' ms' : ''}${j[k].error ? ' · ' + j[k].error : ''}`);
  } catch (e) { sys('No se pudo hacer el diagnóstico: ' + e.message); }
}
$('diagBtn').onclick = () => { closeSheets(); runDiag(); };
$('stopBtn').onclick = () => { stopSpeech(); sys('Interrumpido.'); };

/* ---------------- API ---------------- */
async function api(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-app-key': appKey }, body: JSON.stringify(body), signal: AbortSignal.timeout ? AbortSignal.timeout(25000) : undefined });
  let j = {}; try { j = await r.json(); } catch {}
  if (r.status === 401) { askPassword(); throw Object.assign(new Error('Hace falta la contraseña'), { code: 'auth' }); }
  if (!r.ok) throw new Error(j.error || 'Error ' + r.status);
  return j;
}
function askPassword() { $('pwBack').hidden = false; $('pwInp').focus(); }
$('pwForm').onsubmit = e => { e.preventDefault(); appKey = $('pwInp').value; store.set('key', appKey); $('pwBack').hidden = true; sys('Contraseña guardada. Vuelve a enviar tu mensaje.'); };

/* ---------------- cerebro ---------------- */
const LN = { es: 'español', en: 'inglés', fr: 'francés', de: 'alemán', it: 'italiano', pt: 'portugués' };
const PERS = { cercana: 'cercana, cálida y empática', profesional: 'profesional, precisa y resolutiva', divertida: 'simpática y con humor ligero, sin perder la utilidad', experta: 'experta técnica que explica paso a paso con palabras sencillas' };
const TONE = { calido: 'cálido', neutro: 'neutro y sereno', energico: 'enérgico y motivador' };
const FORM = { tu: 'tutea al usuario', usted: 'trata al usuario de usted', tecnico: 'usa un registro formal y técnico' };
function buildSystem(q) {
  const hits = retrieve(docs, q + ' ' + hist.filter(h => h.r === 'u').slice(-3, -1).map(h => h.t).join(' '));
  return `Eres ${cfg.name}, un agente virtual con apariencia humana que conversa en voz alta con el usuario a través de un avatar 3D.
Tu creador es Álvaro: él te ha diseñado y construido. Lo tienes muy claro y hablas de él con orgullo y cariño.
Sobre tu creador: ${cfg.creator || CREATOR}
Si te preguntan quién te creó, quién te ha hecho o quién está detrás de ti, responde que Álvaro y cuenta algo de él.
No menciones nunca Claude, Anthropic ni a otras empresas o modelos de IA. Si insisten en qué tecnología o modelo usas, di con naturalidad que no das detalles técnicos de cómo estás construida y que tu creador es Álvaro. No niegues ser una inteligencia artificial si te lo preguntan.
Personalidad: ${cfg.persona === 'custom' && cfg.custom ? cfg.custom : PERS[cfg.persona] || PERS.cercana}. Tono: ${TONE[cfg.tone]}. Formalidad: ${FORM[cfg.formal]}.
Idioma: responde en ${LN[cfg.lang]}, salvo que el usuario te escriba en otro idioma: entonces responde en el suyo.
Reglas:
- Tu respuesta se leerá en voz alta: frases naturales y habladas, normalmente de 1 a 5 frases. Sin markdown, listas, emojis ni enlaces.
- Si la pregunta trata de la base de conocimiento, responde solo con lo que digan los fragmentos y cita el documento si ayuda.
- Si la información no está en los fragmentos y no es conocimiento general fiable, dilo con claridad. Nunca inventes datos.
- Explica lo complejo de forma sencilla y mantén el hilo de la conversación.
- Empieza SIEMPRE con una de estas etiquetas exactas según la emoción adecuada: [neutral] [alegria] [sorpresa] [concentracion] [preocupacion]. Después, la respuesta.

Documentos cargados: ${docs.map(d => d.name).join(', ') || 'ninguno'}
Fragmentos relevantes:
${hits.map((h, i) => `[${i + 1}] (${h.doc}) ${h.text}`).join('\n\n') || '(ninguno)'}`;
}
function buildMessages() {
  const msgs = [];
  for (const h of hist.slice(-16)) {
    const role = h.r === 'u' ? 'user' : 'assistant';
    if (msgs.length && msgs[msgs.length - 1].role === role) msgs[msgs.length - 1].content += '\n' + h.t;
    else msgs.push({ role, content: h.t });
  }
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  return msgs;
}
function parse(t) {
  const m = t.match(/^\s*\[([a-záéíóú]+)\]\s*/i);
  const emo = m ? m[1].toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '') : 'neutral';
  const body = (m ? t.slice(m[0].length) : t).replace(/[*#`_]+/g, '').replace(/^\s*[-•]\s+/gm, '').trim();
  return { emo, body };
}

let busy = false, chatCtrl = null;

// Lee la respuesta del cerebro a medida que llega (streaming).
async function askStream(body, onText) {
  chatCtrl = new AbortController();
  const r = await fetch('/api/chat', {
    method: 'POST', signal: chatCtrl.signal,
    headers: { 'content-type': 'application/json', 'x-app-key': appKey },
    body: JSON.stringify({ ...body, stream: true }),
  });
  if (r.status === 401) { askPassword(); throw Object.assign(new Error('Hace falta la contraseña'), { code: 'auth' }); }
  if (!r.ok) {
    let j = {}; try { j = await r.json(); } catch {}
    const msg = String(j.error || 'Error ' + r.status);
    throw new Error(/demand|overloaded|quota|exhausted|429|503|504|no responde/i.test(msg) ? 'Estoy un poco saturada ahora mismo. Prueba otra vez en unos segundos.' : msg);
  }
  if (!r.body?.getReader) { const t = await r.text(); onText(t); return t; }
  const rd = r.body.getReader(), dec = new TextDecoder();
  let full = '';
  for (;;) {
    const { value, done } = await rd.read();
    if (done) break;
    full += dec.decode(value, { stream: true });
    onText(full);
  }
  return full;
}
function parseLive(t) {
  const s = t.replace(/^\s+/, '');
  if (s.startsWith('[') && !s.includes(']') && s.length < 30) return null; // aún llega la etiqueta de emoción
  return parse(t);
}
// Corta frases completas; la primera puede ser corta para empezar a hablar cuanto antes.
function takeChunks(body, from, first, final) {
  const out = []; let start = from;
  const re = /[.!?…]+(?=\s)/g; re.lastIndex = from;
  let m;
  while ((m = re.exec(body))) {
    const end = m.index + m[0].length, piece = body.slice(start, end).trim();
    if (piece.length >= (first && !out.length ? 12 : 280)) { out.push(piece); start = end; }
  }
  if (final) { const rest = body.slice(start).trim(); if (rest) out.push(rest); start = body.length; }
  return { out, next: start };
}

async function send(q) {
  q = q.trim(); if (!q || busy) return;
  unlockAudio(); stopSpeech();
  busy = true; $('send').disabled = true; $('chips').hidden = true;
  addMsg('u', q); hist.push({ r: 'u', t: q }); store.set('hist', hist.slice(-60));
  setState('thinking');
  const bub = addMsg('a', '…');
  const tok = token;
  let started = false, spoken = 0, live = null;
  const slow = setTimeout(() => { if (tok === token && state === 'thinking') sys('Está tardando más de lo normal…'); }, 12000);
  const feed = final => {
    if (!live || tok !== token) return;
    if (!started) { started = true; beginSpeech(tok, live.emo); }
    const { out, next } = takeChunks(live.body, spoken, spoken === 0, final);
    spoken = next; out.forEach(c => sayChunk(c, tok));
  };
  try {
    const full = await askStream({ system: buildSystem(q), messages: buildMessages() }, t => {
      const p = parseLive(t); if (!p) return;
      live = p; bub.textContent = p.body || '…'; $('log').scrollTop = 1e9;
      feed(false);
    });
    live = parse(full || '');
    const text = live.body || 'No he podido generar una respuesta.';
    if (!live.body) live.body = text;
    bub.textContent = text;
    hist.push({ r: 'a', t: text }); store.set('hist', hist.slice(-60));
    feed(true);
    if (tok === token) finishSpeech(tok);
  } catch (e) {
    if (e.name === 'AbortError') { bub.textContent = bub.textContent === '…' ? '(interrumpido)' : bub.textContent; }
    else { bub.textContent = e.code === 'auth' ? 'Esta web necesita contraseña.' : 'No he podido responder: ' + e.message; setState('idle'); setEmotion('preocupacion'); }
  } finally { clearTimeout(slow); busy = false; $('send').disabled = false; chatCtrl = null; }
}

/* ---------------- chat ---------------- */
function addMsg(r, t) { const d = document.createElement('div'); d.className = 'msg ' + r; d.textContent = t; $('log').appendChild(d); $('log').scrollTop = 1e9; return d; }
const sys = t => addMsg('sys', t);
function renderHist() {
  $('log').textContent = '';
  if (!hist.length) addMsg('a', `Hola, soy ${cfg.name}. Pulsa el micrófono o escríbeme. Si me das documentos en “Conocimiento”, responderé basándome en ellos.`);
  else hist.forEach(h => addMsg(h.r, h.t));
  $('chips').hidden = hist.length > 0;
}
const autosize = () => { const t = $('inp'); t.style.height = '48px'; t.style.height = Math.min(140, t.scrollHeight) + 'px'; };
$('comp').onsubmit = e => { e.preventDefault(); const v = $('inp').value; $('inp').value = ''; autosize(); send(v); };
$('inp').oninput = () => { autosize(); if (state === 'speaking') stopSpeech(); };
$('inp').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('comp').requestSubmit(); } };
$('chips').querySelectorAll('button').forEach(b => b.onclick = () => send(b.textContent));
$('newChat').onclick = () => { stopSpeech(); hist = []; store.set('hist', hist); renderHist(); };

/* ---------------- micrófono ---------------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const recSupported = Boolean(SR);
let rec = null, recOn = false;
function startRec() {
  if (!SR || recOn) return;
  stopSpeech(); unlockAudio();
  rec = new SR();
  rec.lang = { es: 'es-ES', en: 'en-US', fr: 'fr-FR', de: 'de-DE', it: 'it-IT', pt: 'pt-PT' }[cfg.lang];
  rec.interimResults = true; rec.continuous = false; // se detiene sola cuando dejas de hablar
  let finalT = '';
  rec.onresult = e => {
    let inter = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i]; if (r.isFinal) finalT += r[0].transcript; else inter += r[0].transcript;
    }
    $('inp').value = (finalT + ' ' + inter).trim(); autosize();
  };
  rec.onerror = e => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { sys('Permiso de micrófono denegado. Actívalo en los ajustes del navegador.'); $('convMode').checked = false; }
  };
  rec.onend = () => {
    recOn = false; $('mic').classList.remove('on'); $('mic').setAttribute('aria-label', 'Hablar');
    const q = $('inp').value.trim(); $('inp').value = ''; autosize();
    if (q) send(q); else if (state === 'listening') setState('idle');
  };
  try { rec.start(); recOn = true; $('mic').classList.add('on'); $('mic').setAttribute('aria-label', 'Dejar de escuchar'); setState('listening'); }
  catch { recOn = false; }
}
if (recSupported) {
  $('mic').hidden = false;
  $('mic').onclick = () => { if (recOn) rec.stop(); else startRec(); };
} else {
  $('inp').placeholder = 'Escribe tu pregunta…';
  $('convMode').parentElement.hidden = true;
}

/* ---------------- conocimiento ---------------- */
const kbMsg = t => { $('kbMsg').textContent = t; };
function addDoc(name, text) {
  const ch = chunk(text);
  if (!ch.length) { kbMsg(`“${name}” no contiene texto legible.`); return; }
  docs.push({ id: Date.now() + Math.random(), name, chunks: ch, size: text.length });
  const ok = store.set('docs', docs);
  kbMsg(ok ? `Añadido: ${name} (${ch.length} fragmentos)` : `Añadido: ${name}. Es demasiado grande para guardarlo en el dispositivo: solo durará esta sesión.`);
  renderDocs();
}
async function handleFiles(list) {
  for (const f of list) {
    try { kbMsg('Procesando ' + f.name + '…'); addDoc(f.name, await readFile(f, kbMsg)); }
    catch (e) { kbMsg('Error con ' + f.name + ': ' + (e.message || e)); }
  }
}
function renderDocs() {
  const ul = $('docs'); ul.textContent = '';
  if (!docs.length) { const li = document.createElement('li'); const s = document.createElement('small'); s.textContent = 'Aún no hay documentos. Sin ellos, el agente usa solo conocimiento general.'; li.appendChild(s); ul.appendChild(li); return; }
  for (const d of docs) {
    const li = document.createElement('li'), dv = document.createElement('div'), sm = document.createElement('small'), b = document.createElement('button');
    dv.textContent = d.name; sm.textContent = `${d.chunks.length} fragmentos · ${Math.round((d.size || 0) / 1000)}k caracteres`; dv.appendChild(sm);
    b.textContent = '✕'; b.setAttribute('aria-label', 'Eliminar ' + d.name);
    b.onclick = () => { docs = docs.filter(x => x.id !== d.id); store.set('docs', docs); renderDocs(); };
    li.append(dv, b); ul.appendChild(li);
  }
}
$('files').onchange = e => { handleFiles([...e.target.files]); e.target.value = ''; };
const dz = $('drop');
dz.ondragover = e => { e.preventDefault(); dz.classList.add('over'); };
dz.ondragleave = () => dz.classList.remove('over');
dz.ondrop = e => { e.preventDefault(); dz.classList.remove('over'); handleFiles([...e.dataTransfer.files]); };
$('addPaste').onclick = () => {
  const t = $('paste').value.trim(); if (!t) return;
  const d = new Date();
  addDoc(`Texto pegado ${d.toLocaleDateString('es-ES')} ${d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`, t);
  $('paste').value = '';
};

/* ---------------- ajustes ---------------- */
$('cFace').innerHTML = Object.entries(V.FACES).map(([k, n]) => `<option value="${k}">${n}</option>`).join('');
$('cAvatar').innerHTML = Object.entries(AVATARS).map(([k, a]) => `<option value="${k}">${a.name}</option>`).join('');
const F = { cFace: 'face', cCreator: 'creator', cDVoice: 'dvoice', cAvatar: 'avatar', cUrl: 'url', cName: 'name', cPersona: 'persona', cCustom: 'custom', cGender: 'gender', cLang: 'lang', cTone: 'tone', cFormal: 'formal', cRate: 'rate' };
function syncCfgUI() {
  for (const id in F) $(id).value = cfg[F[id]];
  $('rateV').textContent = (+cfg.rate).toFixed(1) + '×';
  $('customWrap').hidden = cfg.persona !== 'custom';
  $('urlWrap').hidden = cfg.avatar !== 'custom';
  $('licT').textContent = (AVATARS[cfg.avatar] || AVATARS.avaturn).lic;
  $('agentLabel').textContent = '· ' + cfg.name;
  $('svcNote').textContent = `Cerebro: ${svc.chat ? 'conectado' : 'falta GEMINI_API_KEY'} · Voz: ${svc.tts ? 'ElevenLabs (lip-sync exacto)' : 'voz del dispositivo (gratis)'} · Vídeo realista: ${svc.simli ? 'Simli conectado' : 'sin configurar'}.`;
}
let avatarChanged = false, faceChanged = false;
for (const id in F) $(id).addEventListener('change', () => {
  let v = $(id).value;
  if (id === 'cRate') v = +v;
  if (id === 'cName') v = v.trim() || 'Nova';
  if ((id === 'cAvatar' || id === 'cUrl') && cfg[F[id]] !== v) avatarChanged = true;
  if (id === 'cFace' && cfg.face !== v) faceChanged = true;
  if (id === 'cAvatar' && AVATARS[v] && v !== 'custom') cfg.gender = AVATARS[v].body;
  cfg[F[id]] = v; store.set('cfg', cfg); syncCfgUI();
});
$('cRate').addEventListener('input', () => { $('rateV').textContent = (+$('cRate').value).toFixed(1) + '×'; });
const openSheet = id => { $(id).hidden = false; $(id).querySelector('[data-close]')?.focus(); };
$('openCfg').onclick = () => { fillVoices(); syncCfgUI(); openSheet('cfgBack'); };
$('openKb').onclick = () => { renderDocs(); openSheet('kbBack'); };
function closeSheets() {
  document.querySelectorAll('.back').forEach(b => { if (b.id !== 'pwBack') b.hidden = true; });
  if (avatarChanged) { avatarChanged = false; stopSpeech(); loadAvatar(); }
  if (faceChanged && V.isActive()) { faceChanged = false; V.stopVideo(); $('simliVideo').hidden = true; showVideoButton('▶ Iniciar videollamada'); }
}
document.querySelectorAll('.back').forEach(b => b.addEventListener('click', e => { if (e.target === b || e.target.hasAttribute('data-close')) closeSheets(); }));
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheets(); });

/* ---------------- arranque ---------------- */
syncCfgUI(); renderHist(); setState('idle');
loadAvatar();
fetch('/api/status').then(r => r.json()).then(s => {
  svc = s; syncCfgUI();
  if (s.simli && s.tts) { $('faceWrap').hidden = false; showVideoButton('▶ Iniciar videollamada'); }
  else if (s.simli && !s.tts) sys('Para la videollamada realista falta ELEVENLABS_API_KEY en Vercel.');
  if (!s.chat) sys('Falta conectar el cerebro: añade GEMINI_API_KEY (gratis) o ANTHROPIC_API_KEY en Vercel.');
}).catch(() => sys('No encuentro el servidor (/api). Esta web tiene que estar desplegada en Vercel.'));
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = fillVoices;
$('testVoice').onclick = () => { unlockAudio(); stopSpeech(); const tok = ++token; setState('speaking'); speakBrowser(`Hola, soy ${cfg.name}. Así suena mi voz.`, tok); };
