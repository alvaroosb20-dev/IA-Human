// Base de conocimiento local: lectura de archivos, troceado y búsqueda (RAG ligero, BM25).
import { norm } from './lipsync.js';

const STOP = new Set('del las los una unos unas por con para que como mas pero sus este esta estos estas ese esa eso son entre cuando muy sin sobre ser tiene tambien hasta hay donde quien desde todo todos nos les contra otro otra otros ante ellos esto antes algo nada poco ella cual cuales porque the and for that what with this from are you your'.split(' '));
export const toks = s => norm(s).split(/[^a-z0-9ñ]+/).filter(w => w.length > 2 && !STOP.has(w)).map(w => w.length > 4 ? w.replace(/(es|s)$/, '') : w);

export function chunk(text) {
  const paras = text.replace(/\r/g, '').split(/\n\s*\n/).map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const out = [];
  let c = '';
  for (const p of paras) {
    if ((c + ' ' + p).length > 900 && c) { out.push(c); c = c.slice(-150) + ' ' + p; }
    else c = (c ? c + ' ' : '') + p;
  }
  if (c.trim()) out.push(c.trim());
  return out.flatMap(x => x.length > 1400 ? x.match(/.{1,1100}(\s|$)/g) : [x]);
}

export function retrieve(docs, q, k = 5) {
  const all = [];
  docs.forEach(d => d.chunks.forEach(t => all.push({ doc: d.name, text: t, tk: toks(t) })));
  if (!all.length) return [];
  const qt = [...new Set(toks(q))], N = all.length, df = {};
  for (const w of qt) df[w] = all.filter(c => c.tk.includes(w)).length;
  for (const c of all) {
    let s = 0;
    for (const w of qt) {
      if (!df[w]) continue;
      const tf = c.tk.filter(x => x === w).length;
      s += tf / (tf + 1.2) * Math.log(1 + N / df[w]);
    }
    c.score = s;
  }
  const hits = all.filter(c => c.score > 0).sort((a, b) => b.score - a.score).slice(0, k);
  return hits.length ? hits : (N <= 4 ? all : all.slice(0, 2));
}

const loaded = {};
function loadScript(src) {
  return loaded[src] || (loaded[src] = new Promise((ok, ko) => {
    const s = document.createElement('script');
    s.src = src; s.onload = ok; s.onerror = () => ko(new Error('No se pudo cargar ' + src));
    document.head.appendChild(s);
  }));
}
const PDF = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
const PDFW = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
const MAMMOTH = 'https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js';

export async function readFile(f, onProgress = () => {}) {
  const ext = (f.name.split('.').pop() || '').toLowerCase();
  if (ext === 'pdf') {
    // El worker se carga como script normal para que pdf.js trabaje en el hilo principal (evita bloqueos de CORS).
    await loadScript(PDF); await loadScript(PDFW);
    const lib = window.pdfjsLib; lib.GlobalWorkerOptions.workerSrc = PDFW;
    const pdf = await lib.getDocument({ data: new Uint8Array(await f.arrayBuffer()), isEvalSupported: false }).promise;
    let out = '';
    for (let p = 1; p <= pdf.numPages; p++) {
      onProgress(`Leyendo ${f.name}: página ${p}/${pdf.numPages}`);
      const tc = await (await pdf.getPage(p)).getTextContent();
      out += tc.items.map(i => i.str + (i.hasEOL ? '\n' : ' ')).join('') + '\n\n';
    }
    return out;
  }
  if (ext === 'docx') {
    await loadScript(MAMMOTH);
    return (await window.mammoth.extractRawText({ arrayBuffer: await f.arrayBuffer() })).value;
  }
  return await f.text();
}
