// Conversion de tout ce qui entre en texte propre : paragraphes séparés par une ligne vide.

const clean = s => s.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\u2010\u2011]/g, '-').replace(/[\u00AD\u200B\uFEFF]/g, '')
  .replace(/ﬀ/g, 'ff').replace(/ﬁ/g, 'fi').replace(/ﬂ/g, 'fl').replace(/ﬃ/g, 'ffi').replace(/ﬄ/g, 'ffl');

// Trait d'union de fin de ligne : césure à effacer, sauf mot composé ou inversion.
const KEEP_LEFT = /(?:^|[\s'’(«])(?:peut|celui|celle|ceux|celles|lui|elle|eux|soi|moi|toi|nous|vous|quelques|vis|c'est|c’est|au|ci|là|non|sous|demi|vingt|trente|quarante|cinquante|soixante|quatre|dix|grand|avant|après|contre|quasi|semi)-$/i;
const KEEP_RIGHT = /^(?:je|tu|il|elle|on|nous|vous|ils|elles|ce|t|là|ci|même|mêmes|moi|toi|le|la|les|lui|leur|y|en|être|dire)(?![\p{L}])/iu;
export function joinLines(a, b) {
  if (/\p{L}-$/u.test(a) && /^\p{Ll}/u.test(b)) return KEEP_LEFT.test(a) || KEEP_RIGHT.test(b) ? a + b : a.slice(0, -1) + b;
  return a + ' ' + b;
}

const BULLET = /^\s*(?:[-–—•*▪◦]\s|\d{1,2}[.)]\s)/;

// Texte collé : un mail coupé à 72 colonnes doit être recollé, une liste ou une signature non.
export function normalizeText(text) {
  return clean(text).split(/\n[ \t]*\n/).map(block => {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
    if (!lines.length) return '';
    const max = Math.max(...lines.map(l => l.length));
    let out = lines[0];
    for (let i = 1; i < lines.length; i++) {
      const prev = lines[i - 1];
      const wrapped = max >= 50 && max <= 100 && prev.length >= max * 0.6 && !BULLET.test(lines[i]);
      out = wrapped ? joinLines(out, lines[i]) : out + '\n\n' + lines[i];
    }
    return out;
  }).filter(Boolean).join('\n\n');
}

// Retire l'historique cité et la signature d'un mail.
export function stripMail(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const cut = lines.findIndex((l, i) => i > 0 && (
    /^-- ?$/.test(l)
    || /^\s*(?:Le|On)\s.{5,200}(?:a écrit|wrote)\s*:\s*$/.test(l)
    || /^\s*(?:Le|On)\s.{5,200}$/.test(l) && /(?:a écrit|wrote)\s*:\s*$/.test(lines[i + 1] || '')
    || /^\s*-{2,}\s*(?:Message d'origine|Message original|Original Message|Forwarded message|Message transféré)/i.test(l)
    || /^(?:De|From)\s*:\s.+/.test(l) && lines.slice(i + 1, i + 5).some(x => /^(?:Envoyé|Sent|Date|À|To)\s*:/.test(x))));
  const kept = (cut > 0 ? lines.slice(0, cut) : lines).filter(l => !/^\s*>/.test(l)).join('\n');
  return kept.trim() ? kept : text;
}

export function htmlToText(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,style,noscript,template,nav,header nav,footer,svg,form').forEach(n => n.remove());
  const root = doc.querySelector('article') || doc.querySelector('main') || doc.body;
  root.querySelectorAll('br').forEach(n => n.replaceWith('\u2028'));
  root.querySelectorAll('p,div,li,h1,h2,h3,h4,h5,h6,tr,blockquote,section,article,pre,figcaption').forEach(n => { n.prepend('\u2029'); n.append('\u2029'); });
  root.querySelectorAll('td,th').forEach(n => n.append(' '));
  return clean(root.textContent.replace(/\s*\n\s*/g, ' ')).split(/[\u2028\u2029]+/).map(s => s.trim()).filter(Boolean).join('\n\n');
}

/* ---------- PDF ---------- */

// items : sortie de getTextContent() ; renvoie des lignes {s, x, y, w, h}
export function pdfLines(items) {
  const lines = [];
  let cur = null;
  for (const it of items) {
    if (it.str === undefined) continue;
    const x = it.transform[4], y = it.transform[5], h = it.height || Math.abs(it.transform[3]) || 10;
    if (it.str.trim()) {
      // même ligne : hauteur proche (exposants compris) et on avance vers la droite
      if (cur && Math.abs(y - cur.y) < Math.max(h, cur.h) * 0.45 && x >= cur.end - h) {
        if (x - cur.end > h * 0.15 && !/\s$/.test(cur.s)) cur.s += ' ';
        cur.s += it.str; cur.end = x + it.width; cur.h = Math.max(cur.h, h);
      } else {
        if (cur) lines.push(cur);
        cur = { s: it.str, x, y, h, end: x + it.width };
      }
    } else if (cur && it.str && !/\s$/.test(cur.s)) cur.s += ' ';
  }
  if (cur) lines.push(cur);
  return lines.map(l => ({ ...l, s: l.s.replace(/[\u2010\u2011]/g, '-').replace(/\s+/g, ' ').trim() })).filter(l => l.s);
}

export function pagesToText(pages) {
  // En-têtes et pieds : même texte, même hauteur, sur plus de la moitié des pages. Un nombre n'est
  // ignoré que s'il suit le numéro de page, pour ne pas effacer « Article 1 », « Article 2 »…
  const key = (l, n) => Math.round(l.y / 4) + l.s.replace(/\d+/g, d => `#${d - n}`);
  const fixedKey = l => Math.round(l.y / 4) + l.s;
  const counts = new Map();
  const edges = p => [...new Set([p[0], p[1], p.at(-2), p.at(-1)].filter(Boolean))];
  pages.forEach((p, n) => { for (const k of new Set(edges(p).flatMap(l => [key(l, n), fixedKey(l)]))) counts.set(k, (counts.get(k) || 0) + 1); });
  // « Page 3 sur 12 » mêle un nombre qui suit la page et un nombre fixe : traité par pageNo.
  const repeated = (l, n) => pages.length >= 3 && l.s.length < 120 && Math.max(counts.get(key(l, n)), counts.get(fixedKey(l))) > pages.length / 2;
  const pageNo = l => /^(?:page\s*)?[-–]?\s*\d{1,4}\s*(?:(?:\/|sur|of)\s*\d{1,4})?\s*[-–]?$/i.test(l.s);

  const paras = [];
  for (const [n, page] of pages.entries()) {
    const edge = new Set(edges(page));
    const lines = page.filter(l => !(edge.has(l) && (repeated(l, n) || pageNo(l))));
    const gaps = lines.slice(1).map((l, i) => lines[i].y - l.y).filter(g => g > 0).sort((a, b) => a - b);
    const gap = gaps[Math.floor(gaps.length * 0.4)] || 14;
    const right = Math.max(...lines.map(l => l.end));
    lines.forEach((l, i) => {
      const prev = lines[i - 1];
      let brk = true;
      if (prev) {
        const dy = prev.y - l.y;
        brk = dy > gap * 1.45 || Math.abs(prev.h - l.h) > 1.5 || BULLET.test(l.s)
          || (dy > 0 && /[.!?:»]$/.test(prev.s) && (prev.end < right - (right - prev.x) * 0.15 || l.x > prev.x + l.h * 0.8));
      } else if (paras.length) brk = /[.!?:;»]$/.test(paras.at(-1)) || !/^[\p{Ll}\d(«]/u.test(l.s);
      if (brk || !paras.length) paras.push(l.s); else paras[paras.length - 1] = joinLines(paras.at(-1), l.s);
    });
  }
  return clean(paras.join('\n\n'));
}

async function readPdf(file, onProgress) {
  const pdfjs = await import('../vendor/pdfjs/pdf.min.js');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.js', import.meta.url).href;
  const task = pdfjs.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false });
  try {
    const pdf = await task.promise, pages = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      pages.push(pdfLines((await page.getTextContent()).items));
      page.cleanup(); onProgress(n, pdf.numPages);
    }
    const text = pagesToText(pages);
    if (!text) throw new Error("Ce PDF ne contient que des images. Passe-le d'abord dans un outil de reconnaissance de texte (OCR).");
    return text;
  } catch (e) {
    if (e?.name === 'PasswordException') throw new Error('Ce PDF est protégé par un mot de passe. Enregistre une copie sans protection.');
    if (e?.name === 'InvalidPDFException') throw new Error('Ce fichier PDF est illisible ou endommagé.');
    throw e;
  } finally { task.destroy(); }
}

function loadScript(src) {
  return new Promise((ok, ko) => {
    const s = document.createElement('script');
    s.src = src; s.onload = ok; s.onerror = () => { s.remove(); ko(new Error('Module Word indisponible. Réessaie une fois en ligne.')); };
    document.head.append(s);
  });
}
async function readDocx(file) {
  if (!window.mammoth) await loadScript(new URL('../vendor/mammoth/mammoth.browser.min.js', import.meta.url).href);
  const { value } = await window.mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() }, { convertImage: window.mammoth.images.imgElement(async () => ({ src: '' })) });
  return htmlToText(value);
}

export async function readFile(file, onProgress = () => {}) {
  const name = file.name || 'Document', ext = name.split('.').pop().toLowerCase();
  let text;
  if (ext === 'pdf' || file.type === 'application/pdf') text = await readPdf(file, onProgress);
  else if (ext === 'docx') {
    try { text = await readDocx(file); } catch (e) { throw /Module Word/.test(e.message) ? e : new Error('Ce fichier Word est illisible ou endommagé.'); }
  } else if (/^html?$/.test(ext) || file.type === 'text/html') text = htmlToText(await file.text());
  else if (['txt', 'md', 'text'].includes(ext) || file.type.startsWith('text/')) {
    const buf = await file.arrayBuffer();
    let s;
    try { s = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { s = new TextDecoder('windows-1252').decode(buf); }
    if (ext === 'md') s = s.replace(/^#{1,6}\s+(.+)$/gm, '\n$1\n').replace(/(\*\*|__)(.+?)\1/g, '$2').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^```.*$/gm, '').replace(/`/g, '');
    text = normalizeText(s);
  } else throw new Error(`Format « .${ext} » non pris en charge. Formats lus : PDF, Word (.docx), texte, Markdown, HTML.`);
  if (!text.trim()) throw new Error('Aucun texte trouvé dans ce fichier.');
  return { title: name.replace(/\.[^.]+$/, ''), text };
}
