// Groupes de sens : regroupe les unités de cadence.js en lignes courtes qui se lisent d'un seul regard.
// Le découpage minimise un coût par paragraphe (programmation dynamique) : mieux vaut couper devant une
// préposition ou une conjonction, jamais après un déterminant, ni dans « ne … pas » ou « est + participe ».
import { LIGHT } from './cadence.js';

export const TARGET = { min: 12, ideal: 16, max: 20 };   // caractères ; ≈ 12 dans Cocklin et al. (1984) pour un point fixe

const set = s => new Set(s.split(/\s+/));
const LINKS = set(`et ou où mais donc or car ni puis que qu' qui dont quand lorsque lorsqu' puisque si comme parce afin tandis alors ainsi
à au aux de du des d' en dans par pour sur sous avec sans avant après pendant depuis chez vers contre entre dès jusque jusqu'à jusqu'au selon malgré auprès
moyennant hors parmi outre lors`);
const STRONG = set(`et ou mais donc or car puis que qui dont où quand lorsque puisque si parce afin tandis dans par pour sur sous avec sans avant après pendant depuis
chez vers contre entre dès jusqu'à jusqu'au selon malgré auprès`);
const DANGLE = set(`avant après pendant depuis chez vers contre entre dès selon malgré auprès moyennant sans mais donc car puis comme lorsque quand puisque
très plus moins trop aussi assez encore déjà chaque quelques plusieurs notre votre deux trois quatre cinq six sept huit neuf dix
jusqu'à jusqu'au jusqu'aux ainsi même tout toute tous toutes tandis afin lors aucun aucune au-delà grâce`);
const AUX = set(`est sont était étaient sera seront serait seraient été être a ont avait avaient aura auront avons avez avoir suis sommes êtes
doit doivent devra devront peut peuvent pourra pourront va vont faut n'est n'a n'ont n'était s'est c'est`);
const NEG2 = /^(?:pas|jamais|plus|rien|aucune?|encore)$/;

const clean = w => w.toLowerCase().replace(/^[«"“(\[]+|[»"”)\],.;:!?…]+$/g, '');
const firstOf = u => { const w = clean(u.text.split(/[ \u00A0]/).find(x => /[\p{L}\d]/u.test(x)) || ''); return { w, elided: (w.match(/^(?:[ldjmtscn]|qu|jusqu|lorsqu|puisqu)'/) || [''])[0] }; };
const lastOf = u => clean(u.text.split(/[ \u00A0]/).filter(x => /[\p{L}\d]/u.test(x)).at(-1) || '');

// Coût d'une fin de ligne entre deux unités : 0 = coupure naturelle.
function breakCost(a, b) {
  if (a.pause === 'clause') return -6;
  if (a.pause === 'comma') return -4;
  const last = lastOf(a).replace(/^(?:[ldjmtscn]|qu|jusqu)'(?=une?$|la$|les$|en$|y$)/, ''), { w: first, elided } = firstOf(b);
  if (LIGHT.has(last) && !/^(?:pas|si)$/.test(last) && !(AUX.has(last))) return 40;
  if (DANGLE.has(last)) return 25;
  if (NEG2.test(last)) return 12;
  if (NEG2.test(first)) return 14;
  if (AUX.has(last)) return 20;
  if (STRONG.has(first)) return 0;
  if (LINKS.has(first) || elided === "d'" || elided === "qu'") return 2.5;     // « de », « à » : complément souvent soudé
  if (LIGHT.has(first) || elided) return 3;                                     // début de groupe nominal
  return 7;                                                                     // nom + adjectif, verbe + adverbe…
}
function lengthCost(n, whole) {
  if (n > TARGET.max) return 3 + 2 * (n - TARGET.max);
  if (n < TARGET.min && !whole) return 0.12 * (TARGET.min - n) ** 2;
  return 0.06 * (n - TARGET.ideal) ** 2;
}

const isEnd = u => u.pause === 'sentence' || u.pause === 'paragraph';

// Renvoie [{ text, first, last, para, pause }] : first et last sont des indices d'unités.
export function groupUnits(units) {
  const out = [];
  for (let s = 0; s < units.length;) {
    let e = s; while (e < units.length - 1 && !isEnd(units[e])) e++;
    const n = e - s + 1, best = new Array(n + 1).fill(Infinity), from = new Array(n + 1).fill(0);
    best[0] = 0;
    for (let i = 0; i < n; i++) {
      let len = -1;
      for (let j = i + 1; j <= n; j++) {
        len += 1 + units[s + j - 1].text.length;
        if (len > 34 && j > i + 1) break;
        const c = best[i] + lengthCost(len, i === 0 && j === n) + (j < n ? 3 + breakCost(units[s + j - 1], units[s + j]) : 0);
        if (c < best[j]) { best[j] = c; from[j] = i; }
      }
    }
    const cuts = []; for (let j = n; j > 0; j = from[j]) cuts.unshift([from[j], j]);
    for (const [i, j] of cuts) {
      const part = units.slice(s + i, s + j);
      out.push({ text: part.map(u => u.text).join(' '), first: s + i, last: s + j - 1, para: part[0].para, pause: part.at(-1).pause });
    }
    s = e + 1;
  }
  return out;
}

// Suite d'affichages pour le lecteur : groupes de `lines` lignes, plus un blanc après chaque paragraphe.
export function sequence(units, { lines = 1, blankMs = 0 } = {}) {
  const items = [];
  const groups = groupUnits(units);
  for (let g = 0; g < groups.length; g++) {
    const it = { ...groups[g], lines: [groups[g].text] };
    while (it.lines.length < lines && !isEnd(groups[g]) && groups[g].pause !== 'clause') {
      g++; it.lines.push(groups[g].text); it.last = groups[g].last; it.pause = groups[g].pause;
    }
    items.push(it);
    if (blankMs && it.pause === 'paragraph' && it.last < units.length - 1) items.push({ blank: true, lines: [], first: it.last, last: it.last, para: it.para, words: 0, ms: blankMs });
  }
  return time(items, units);
}
// Durées recopiées des unités : le débit reste celui affiché, les blancs s'y ajoutent.
export function time(items, units) {
  for (const it of items) {
    if (it.blank) continue;
    it.ms = it.words = 0;
    for (let k = it.first; k <= it.last; k++) { it.ms += units[k].ms; it.words += units[k].words; }
  }
  return items;
}
