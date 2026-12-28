// Cadence RSVP pour le français. Aucun import, utilisable tel quel dans une PWA.
// Les coefficients sont des valeurs de départ à calibrer, pas des constantes issues de la littérature.

export const DEFAULTS = {
  wpm: 300,
  base: 0.6,          // coût fixe d'affichage d'une unité
  perChar: 0.07,      // coût par lettre
  digit: 0.16,        // surcoût par chiffre
  rare: 0.35,         // surcoût maximal d'un mot rare (si zipf fourni)
  opaque: 1.2,        // surcoût URL / e-mail
  pause: { comma: 0.5, clause: 0.8, sentence: 1.2, paragraph: 1.8 },
  minMs: 110,         // plancher d'affichage par unité
  maxChunk: 12,       // longueur maximale d'une unité groupée
  zipf: null,         // (mot) => fréquence Zipf, ou undefined si inconnue
};

const SP = '[\\u0020\\u00A0\\u202F\\u2009]';
const GLUE = '\u2060';                       // marqueur interne d'espace insécable
const MONTHS = 'janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre';
const ABBR = /^(m|mm|mme|mlle|dr|pr|me|art|al|cf|p|pp|n|vol|chap|fig|ex|env|tél|av|bd|st|ste)\.$/i;
export const LIGHT = new Set(('le la les un une des du de d au aux à en et ou où ni ce cet cette ces mon ma mes ton ta tes '
  + 'son sa ses nos vos leur leurs je tu il elle on nous vous ils elles se me te y ne que qui dans par pour sur sous '
  + 'avec sans si est a').split(' '));
const NEG = new Set(['pas', 'jamais', 'aucun', 'aucune', 'rien', 'sauf', 'sans', 'ni']);

function protect(s) {
  const g = (re, f) => { s = s.replace(re, f); };
  g(/’/g, "'");
  g(new RegExp(`(\\d)${SP}(?=\\d{3}(?!\\d))`, 'g'), `$1${GLUE}`);                 // 12 500
  g(new RegExp(`(\\d)${SP}+(?=(?:€|\\$|%|°C|k€|M€|km|kg|cm|mm|ms|h|min)(?![\\p{L}]))`, 'gu'), `$1${GLUE}`);
  g(new RegExp(`\\b(\\d{1,2}|1er)${SP}+(?=(?:${MONTHS})(?!\\p{L}))`, 'giu'), `$1${GLUE}`); // 28 décembre
  g(new RegExp(`(${MONTHS})${SP}+(?=\\d{4}(?!\\d))`, 'giu'), `$1${GLUE}`);              // décembre 2026
  g(new RegExp(`${SP}+(?=[;:!?»%])`, 'g'), GLUE);                                // ponctuation haute
  g(new RegExp(`«${SP}*`, 'g'), `«${GLUE}`);
  g(new RegExp(`\\b(M|MM|Mme|Mlle|Dr|Pr|Me|art|p|n°|cf)(\\.?)${SP}+(?=[\\p{Lu}\\d])`, 'gu'), `$1$2${GLUE}`);
  return s;
}

const bare = t => t.replace(/^[«"“(\[\u2060]+|[»"”)\].,;:!?…\u2060]+$/g, '');
const isOpaque = t => /^(https?:|www\.)|\S+@\S+\.\S+/.test(t);

function pauseOf(t, lastOfPara) {
  if (lastOfPara) return 'paragraph';
  const e = t.replace(/[»"”)\]\u2060]+$/g, '');
  if (/[.!?…]$/.test(e) && !ABBR.test(bare(e) + '.') ) return 'sentence';
  if (/[;:]$/.test(e) || /^[–—]$/.test(e)) return 'clause';
  if (/,$/.test(e)) return 'comma';
  return null;
}

export function tokenize(text, opt = {}) {
  const o = { ...DEFAULTS, ...opt };
  const units = [];
  text.split(/\n\s*\n/).forEach((para, p) => {
    const raw = protect(para).split(/[ \t\r\n\u00A0\u202F\u2009]+/).filter(Boolean);
    let buf = null;
    const flush = () => { if (buf) { units.push(buf); buf = null; } };
    raw.forEach((t, i) => {
      const b = bare(t).toLowerCase();
      const pause = pauseOf(t, i === raw.length - 1);
      const light = LIGHT.has(b) && !NEG.has(b);
      const len = t.replaceAll(GLUE, ' ').length;
      if (buf && buf.text.length + 1 + len > o.maxChunk) flush();
      const words = t.split(GLUE).filter(x => /[\p{L}\d]/u.test(x)).length;
      const shown = t.replaceAll(GLUE, '\u00A0');
      if (buf) { buf.text += ' ' + shown; buf.words += words; buf.parts.push(t); buf.pause = pause; }
      else buf = { text: shown, words, parts: [t], pause, para: p };
      if (!light || pause) flush();         // un mot plein ou une ponctuation ferme l'unité
    });
    flush();
  });
  return units;
}

export function weight(u, opt = {}) {
  const o = { ...DEFAULTS, ...opt };
  const core = u.parts.map(bare).join('');
  let w = o.base;
  if (u.parts.some(isOpaque)) w += o.opaque + o.perChar * 12;   // longueur plafonnée
  else {
    const digits = (core.match(/\d/g) || []).length;
    w += o.perChar * (core.length - digits) + (o.perChar + o.digit) * digits;
    if (o.zipf) for (const p of u.parts) {
      const word = bare(p).toLowerCase().replace(/^(?:[ldjmtscn]|qu|jusqu|lorsqu|puisqu)'/, '');
      if (!/^\p{L}/u.test(word)) continue;
      const z = o.zipf(word) ?? 2;
      w += o.rare * Math.min(1, Math.max(0, (5 - z) / 3));
    }
  }
  return w + (u.pause ? o.pause[u.pause] : 0);
}

// Normalisation : la somme des durées vaut exactement mots / wpm, plancher compris.
export function schedule(units, opt = {}) {
  const o = { ...DEFAULTS, ...opt };
  if (!units.length) return [];
  const w = units.map(u => weight(u, o));
  const words = units.reduce((s, u) => s + u.words, 0);
  const total = words * 60000 / o.wpm;
  if (units.length * o.minMs >= total) return units.map(u => ({ ...u, ms: total / units.length }));
  const fixed = new Set();
  let k;
  for (;;) {
    const free = w.reduce((s, x, i) => fixed.has(i) ? s : s + x, 0);
    k = (total - fixed.size * o.minMs) / free;
    const low = w.flatMap((x, i) => !fixed.has(i) && k * x < o.minMs ? [i] : []);
    if (!low.length) break;
    low.forEach(i => fixed.add(i));
  }
  return units.map((u, i) => ({ ...u, ms: fixed.has(i) ? o.minMs : k * w[i] }));
}

// Lettre pivot : calculée sur le mot le plus long, hors élision.
export function pivot(text) {
  let best = { len: -1, at: 0 }, m;
  const re = /[^\s\u00A0]+/g;
  while ((m = re.exec(text))) {
    const lead = m[0].match(/^[^\p{L}\d]*(?:(?:[ldjmtscn]|qu|jusqu|lorsqu|puisqu)')?/iu)[0].length;
    const len = m[0].slice(lead).replace(/[^\p{L}\d]+$/u, '').length;
    if (len > best.len) best = { len, at: m.index + lead };
  }
  const n = best.len;
  return best.at + (n <= 1 ? 0 : n <= 5 ? 1 : n <= 9 ? 2 : n <= 13 ? 3 : 4);
}

const endsSentence = u => u.pause === 'sentence' || u.pause === 'paragraph';

export function sentenceStart(units, i) {
  while (i > 0 && !endsSentence(units[i - 1])) i--;
  return i;
}
export function sentenceEnd(units, i) {
  while (i < units.length - 1 && !endsSentence(units[i])) i++;
  return i;
}
// Début de phrase, ou phrase précédente si l'on est déjà (presque) au début.
export function previousSentence(units, i) {
  const s = sentenceStart(units, i);
  return i - s < 2 && s > 0 ? sentenceStart(units, s - 1) : s;
}
export function nextSentence(units, i) {
  return Math.min(units.length - 1, sentenceEnd(units, i) + 1);
}

// Lecteur : échéances cumulées, donc pas de dérive ; reprise progressive après une pause.
// Les durées sont relues à chaque unité : on peut changer units[i].ms pendant la lecture.
export function createPlayer(units, { render, onEnd = () => {}, rampUnits = 6, rampFrom = 1.6 }) {
  let i = 0, raf = 0, due = 0, since = 0, readMs = 0, startedAt = 0, seen = 0;
  const dur = () => units[i].ms * (since < rampUnits ? rampFrom - (rampFrom - 1) * since / rampUnits : 1);
  const stop = now => { if (raf) { cancelAnimationFrame(raf); readMs += now - startedAt; raf = 0; } };
  const tick = now => {
    let moved = false;
    while (now >= due) {
      seen += units[i].words;
      if (i === units.length - 1) { stop(now); onEnd(); return; }
      i++; since++; moved = true;
      due += dur();
      if (now - due > 250) due = now + dur();     // onglet gelé : on ne rattrape pas
    }
    if (moved) render(i);
    raf = requestAnimationFrame(tick);
  };
  return {
    get index() { return i; },
    get playing() { return raf !== 0; },
    get words() { return seen; },
    get ms() { return readMs + (raf ? performance.now() - startedAt : 0); },
    play() {
      if (raf) return;
      since = 0; startedAt = performance.now(); due = startedAt + dur();
      render(i); raf = requestAnimationFrame(tick);
    },
    pause() { stop(performance.now()); },
    seekSilently(n) { i = Math.max(0, Math.min(units.length - 1, n)); since = 0; due = performance.now() + dur(); },
    seek(n) {
      i = Math.max(0, Math.min(units.length - 1, n));
      since = 0; due = performance.now() + dur(); render(i);
    },
  };
}
