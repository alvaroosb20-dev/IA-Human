// Lip-sync: convierte texto en visemas Oculus (los que traen los avatares 3D).
// Reglas pensadas para el español, que se pronuncia casi como se escribe.

export const VISEMES = ['sil', 'PP', 'FF', 'TH', 'DD', 'kk', 'CH', 'SS', 'nn', 'RR', 'aa', 'E', 'I', 'O', 'U'];

// Intensidad de cada visema (los labiales se cierran del todo, las vocales abren más).
export const STRENGTH = { sil: 0, PP: 1, FF: .9, TH: .7, DD: .6, kk: .6, CH: .75, SS: .7, nn: .6, RR: .6, aa: 1, E: .85, I: .8, O: .9, U: .85 };

export const norm = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const VOWEL = /[aeiou]/;

/** Visema de la letra i del texto ya normalizado (null = no se ve, como la h). */
export function charViseme(s, i) {
  const c = s[i], n = s[i + 1] || '', p = s[i - 1] || '';
  switch (c) {
    case 'a': return 'aa';
    case 'e': return 'E';
    case 'i': return 'I';
    case 'o': return 'O';
    case 'u': return (p === 'q' || (p === 'g' && /[ei]/.test(n))) ? null : 'U';
    case 'y': return VOWEL.test(n) ? 'CH' : 'I';
    case 'w': return 'U';
    case 'm': case 'b': case 'p': return 'PP';
    case 'f': case 'v': return 'FF';
    case 'z': return 'TH';
    case 'c': return n === 'h' ? 'CH' : /[ei]/.test(n) ? 'TH' : 'kk';
    case 'h': return p === 'c' ? null : null;
    case 's': case 'x': return 'SS';
    case 't': case 'd': return 'DD';
    case 'n': return 'nn';
    case 'l': return n === 'l' ? 'CH' : (p === 'l' ? null : 'nn');
    case 'r': return 'RR';
    case 'k': case 'q': case 'g': case 'j': return 'kk';
    default: return /[0-9]/.test(c) ? 'DD' : null;
  }
}

/** Línea de tiempo aproximada (unidades relativas) para voces sin marcas de tiempo. */
export function textTimeline(text) {
  const s = norm(text), seg = [];
  let t = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    let v = charViseme(s, i), d;
    if (v) d = VOWEL.test(c) ? 1 : .68;
    else if (/\s/.test(c)) { v = 'sil'; d = .4; }
    else if (/[,;:]/.test(c)) { v = 'sil'; d = 3; }
    else if (/[.!?…]/.test(c)) { v = 'sil'; d = 5; }
    else { v = 'sil'; d = .12; }
    seg.push({ v, s: t, e: t + d, ci: i });
    t += d;
  }
  return { seg, total: t };
}

/** Visemas exactos a partir de los tiempos por letra que devuelve ElevenLabs. */
export function alignmentToLipsync(al) {
  const chars = al.characters || [], st = al.character_start_times_seconds || [], en = al.character_end_times_seconds || [];
  const s = norm(chars.join(''));
  const visemes = [], vtimes = [], vdurations = [], words = [], wtimes = [], wdurations = [];
  let w = '', wStart = 0, wEnd = 0;
  for (let i = 0; i < chars.length; i++) {
    const t0 = st[i] * 1000, t1 = en[i] * 1000;
    if (/\s/.test(chars[i])) {
      if (w) { words.push(w); wtimes.push(wStart); wdurations.push(Math.max(40, wEnd - wStart)); w = ''; }
      continue;
    }
    if (!w) wStart = t0;
    w += chars[i]; wEnd = t1;
    const v = charViseme(s, i);
    if (!v) continue;
    const last = visemes.length - 1;
    if (last >= 0 && visemes[last] === v && Math.abs(vtimes[last] + vdurations[last] - t0) < 30) {
      vdurations[last] = t1 - vtimes[last];
    } else {
      visemes.push(v); vtimes.push(t0); vdurations.push(Math.max(40, t1 - t0));
    }
  }
  if (w) { words.push(w); wtimes.push(wStart); wdurations.push(Math.max(40, wEnd - wStart)); }
  return { visemes, vtimes, vdurations, words, wtimes, wdurations };
}
