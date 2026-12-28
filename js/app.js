import { tokenize, schedule, pivot, createPlayer, sentenceStart, sentenceEnd, previousSentence, nextSentence } from './cadence.js';
import { readFile, normalizeText, stripMail } from './import.js';
import { sequence, time } from './groups.js';
import { createColumn } from './column.js';
import { listDocs, saveDoc, deleteDoc, loadSettings, saveSettings } from './store.js';

const BASE = '/lecturapide/';
const ALOUD_WPM = 183;                      // lecture à voix haute, Brysbaert 2019
const $ = id => document.getElementById(id);
const cfg = loadSettings({ mode: 'column', wpm: 300, rate: 1.5, size: 21, theme: 'auto', voice: '', blank: 700, lines: 1 });
const MODES = { column: 'Colonne', block: 'Bloc fixe', guide: 'Guidé', rsvp: 'Mot à mot', voice: 'Voix' };
if (!MODES[cfg.mode]) cfg.mode = 'column';  // le Survol n'existe plus

// items : ce que le lecteur affiche tour à tour (unités, ou groupes de sens en Colonne et Bloc fixe)
let doc = null, units = [], items = [], itemOf = [], spans = [], player = null, at = 0, speaking = false, ended = false;
let vWords = 0, vMs = 0, vStart = 0;        // mots et temps cumulés hors du lecteur courant (voix, modes précédents)
let lock = null, shownSent = [], lastSaved = 0;

const minutes = ms => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')}`;
};
const nf = n => Math.round(n).toLocaleString('fr-FR');

let toastTimer;
function toast(msg, action, fn) {
  const t = $('toast'), b = t.querySelector('button');
  t.querySelector('span').textContent = msg;
  b.hidden = !action; b.textContent = action || ''; b.onclick = () => { t.hidden = true; fn?.(); };
  t.hidden = false; clearTimeout(toastTimer);
  if (!action || action === 'Annuler') toastTimer = setTimeout(() => { t.hidden = true; }, 6000);
}

/* ---------- Bibliothèque ---------- */

async function refresh() {
  let docs = [];
  try { docs = await listDocs(); } catch { toast('Stockage indisponible : tes textes ne seront pas conservés.'); }
  $('empty').hidden = docs.length > 0;
  $('docs').replaceChildren(...docs.map(d => {
    const li = document.createElement('li'), open = document.createElement('button'), del = document.createElement('button');
    const b = document.createElement('b'), s = document.createElement('span');
    b.textContent = d.title; s.className = 'hint';
    const pct = Math.round((d.pos || 0) * 100);
    s.textContent = `${nf(d.words)} mots, ${pct >= 100 ? 'lu' : pct ? `lu à ${pct} %` : 'pas commencé'}`;
    open.className = 'open'; open.append(b, s); open.onclick = () => openDoc(d);
    del.className = 'del'; del.textContent = 'Supprimer'; del.setAttribute('aria-label', `Supprimer ${d.title}`);
    del.onclick = async () => {
      await deleteDoc(d.id); refresh();
      toast('Texte supprimé.', 'Annuler', async () => { await saveDoc(d); refresh(); });
    };
    li.append(open, del); return li;
  }));
}

async function addDoc(title, text) {
  const words = tokenize(text).reduce((s, u) => s + u.words, 0);
  if (!words) return toast('Aucun mot à lire dans ce texte.');
  const d = { id: crypto.randomUUID(), title, text, words, pos: 0, opened: Date.now() };
  try { await saveDoc(d); navigator.storage?.persist?.(); } catch { toast('Texte non enregistré : stockage plein ou refusé.'); }
  openDoc(d);
}
function titleOf(text) {
  const parts = text.split('\n').map(s => s.trim()).filter(Boolean);
  const first = (parts[0].length < 25 && /^(?:bonjour|bonsoir|salut|hello|ch[eè]re?s?|madame|monsieur)(?!\p{L})/iu.test(parts[0]) && parts[1]) || parts[0];
  return first.length > 60 ? first.slice(0, 58).replace(/\s+\S*$/, '') + '…' : first;
}
async function importFile(file) {
  toast(`Ouverture de « ${file.name} »…`);
  try {
    const { title, text } = await readFile(file, (n, total) => total > 5 && toast(`Page ${n} sur ${total}…`));
    $('toast').hidden = true;
    await addDoc(title, text);
  } catch (e) { console.error(e); toast(e.message || 'Ce fichier est illisible.'); }
}
function importText(raw, mail = false) {
  const text = normalizeText(mail ? stripMail(raw) : raw);
  if (!text) { toast("Colle d'abord un texte à lire."); return false; }
  addDoc(titleOf(text), text); return true;
}

$('read').onclick = () => { if (importText($('paste').value, $('mail').checked)) $('paste').value = ''; else $('paste').focus(); };
$('pick').onclick = () => $('file').click();
$('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) importFile(f); };
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && !doc) importFile(f); });

/* ---------- Lecteur ---------- */

function applySpeed() {
  schedule(units, { wpm: cfg.wpm }).forEach((u, i) => { units[i].ms = u.ms; });
  if (items !== units) time(items, units);
}

function openDoc(d) {
  doc = d; doc.opened = Date.now();
  player?.pause(); player = null;
  delete doc.sem;                            // reste de l'ancien Survol
  units = tokenize(d.text); items = units; applySpeed();
  at = d.pos >= 1 ? 0 : Math.min(units.length - 1, Math.floor((d.pos || 0) * units.length));
  ended = false; vWords = vMs = 0;

  const frag = document.createDocumentFragment();
  spans = []; shownSent = [];
  let p, cur = -1;
  units.forEach((u, i) => {
    if (u.para !== cur) { p = document.createElement('p'); frag.append(p); cur = u.para; } else p.append(' ');
    const s = document.createElement('span'); s.textContent = u.text; s.dataset.i = i; p.append(s); spans.push(s);
  });
  $('text').replaceChildren(frag);
  $('title').textContent = d.title; $('seek').max = units.length - 1;
  $('library').hidden = true; $('reader').hidden = false;
  if (!history.state?.reader) history.pushState({ reader: true }, '');
  setMode(cfg.mode); $('text').focus({ preventScroll: true });
}

function newSession() {
  player?.pause(); player = null;
  buildPlayer(); ended = false; vWords = vMs = 0;
}
// Chaque mode a sa suite d'affichages ; la position (`at`, en unités) est commune à tous.
function buildPlayer() {
  if (player) { player.pause(); vWords += player.words; vMs += player.ms; }
  items = cfg.mode === 'column' ? sequence(units, { blankMs: cfg.blank })
    : cfg.mode === 'block' ? sequence(units, { lines: cfg.lines, blankMs: cfg.blank }) : units;
  itemOf = [];
  if (items === units) units.forEach((_, i) => itemOf.push(i));
  else items.forEach((it, n) => { if (!it.blank) for (let k = it.first; k <= it.last; k++) itemOf[k] = n; });
  tailKey = '';
  player = createPlayer(items, { render: n => { at = items === units ? n : items[n].first; show(); }, onEnd: finish, rampUnits: items === units ? 6 : 3 });
  player.seekSilently(itemOf[at]);
  if (cfg.mode === 'column') column.load(items);
}
const column = createColumn($('column'), n => { if (isPlaying()) pause(); else { go(items[n].first); play(); } });

const isPlaying = () => speaking || !!player?.playing;

function setMode(mode) {
  const was = isPlaying(); if (was) pause();
  cfg.mode = mode; saveSettings(cfg);
  document.querySelectorAll('[data-mode]').forEach(b => {
    const on = b.dataset.mode === mode; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1;
  });
  $('stage').hidden = mode !== 'rsvp' && mode !== 'block'; $('column').hidden = mode !== 'column';
  $('text').hidden = mode !== 'guide' && mode !== 'voice';
  $('word').hidden = mode !== 'rsvp'; $('block').hidden = mode !== 'block';
  buildPlayer(); showSpeed(); show(true);
  if (was) play();
}

function showSpeed() {
  const v = cfg.mode === 'voice';
  const small = document.createElement('small'); small.textContent = v ? 'vitesse' : 'mots/min';
  $('speed').replaceChildren(v ? `${cfg.rate.toLocaleString('fr-FR')}x` : String(cfg.wpm), small);
  $('note').textContent = !v && cfg.wpm > 350 ? 'Au-delà de 350 mots/min, la compréhension baisse nettement dans les études.' : '';
}

function show(force = false) {
  const i = at;
  shownSent.forEach(s => s.classList.remove('now', 'sent'));
  shownSent = [];
  if (cfg.mode === 'rsvp') showWord(i);
  else if (cfg.mode === 'block') showBlock();
  else if (cfg.mode === 'column') column.show(player.index, player.playing, force);
  else {
    if (cfg.mode === 'voice') for (let k = sentenceStart(units, i), e = sentenceEnd(units, i); k <= e; k++) { spans[k].classList.add('sent'); shownSent.push(spans[k]); }
    spans[i].classList.add('now'); shownSent.push(spans[i]);
    const box = $('text'), y = spans[i].getBoundingClientRect().top - box.getBoundingClientRect().top;
    if (force || y < 0 || y > box.clientHeight * 0.55) {
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
      box.scrollTo({ top: box.scrollTop + y - box.clientHeight * 0.22, behavior: force || calm ? 'auto' : 'smooth' });
    }
  }
  $('seek').value = i;
  $('seek').setAttribute('aria-valuetext', `${Math.round(100 * i / Math.max(1, units.length - 1))} %`);
  showLeft();
  if (Date.now() - lastSaved > 5000) savePos();
}

let tails = [], tailKey = '';
function showLeft() {
  const key = `${doc.id}|${cfg.wpm}`;
  if (tailKey !== key) {                     // cumuls depuis la fin, recalculés si le débit ou le mode change
    tailKey = key; tails = new Array(items.length);
    for (let i = items.length - 1, ms = 0, w = 0; i >= 0; i--) { ms += items[i].ms; w += items[i].words; tails[i] = [ms, w]; }
  }
  const [ms, w] = tails[itemOf[at]];
  $('left').textContent = cfg.mode === 'voice' ? `≈ ${minutes(w / (ALOUD_WPM * cfg.rate) * 60000)}` : minutes(ms);
}

const ruler = document.createElement('canvas').getContext('2d');
function showWord(i) {
  const t = units[i].text, p = pivot(t), box = $('word');
  $('wl').textContent = t.slice(0, p); $('wp').textContent = t[p]; $('wr').textContent = t.slice(p + 1);
  const full = cfg.size * 1.9, w = box.clientWidth;
  ruler.font = `${full}px ${getComputedStyle(box).fontFamily}`;
  const need = Math.max(ruler.measureText(t.slice(0, p)).width / (w * 0.38 - 16), ruler.measureText(t.slice(p)).width / (w * 0.62 - 16));
  const k = need > 0.92 ? Math.max(11 / full, 0.92 / need) : 1;
  box.style.fontSize = k < 1 ? `${full * k}px` : '';
  // le centre de la lettre pivot reste exactement sous le repère, quelle que soit sa largeur
  box.style.gridTemplateColumns = `${w * 0.38 - ruler.measureText(t[p]).width * k / 2}px auto minmax(0, 1fr)`;
  showContext(i, i);
}

// Bloc fixe : une ou deux lignes, toujours au même endroit, calées sur le même axe que la Colonne.
function showBlock() {
  const it = items[player.index], box = $('block'), full = cfg.size * 1.5;
  ruler.font = `${full}px ${getComputedStyle(box).fontFamily}`;
  const w = Math.max(0, ...it.lines.map(t => ruler.measureText(t).width)), room = (box.clientWidth - 28) / 1.16;
  box.style.fontSize = w > room ? `${Math.max(11, full * room / w)}px` : '';
  box.firstElementChild.replaceChildren(...it.lines.map(t => { const s = document.createElement('span'); s.textContent = t; return s; }));
  showContext(it.first, it.last);
}

function showContext(i, j) {
  const ctx = $('context');
  if (player.playing) { if (ctx.firstChild) ctx.replaceChildren(); return; }
  let a = i, b = j;                          // à l'arrêt : le paragraphe entier, avec la position
  while (a > 0 && units[a - 1].para === units[i].para) a--;
  while (b < units.length - 1 && units[b + 1].para === units[i].para) b++;
  const m = document.createElement('mark'); const join = (x, y) => units.slice(x, y).map(u => u.text).join(' ');
  m.textContent = join(i, j + 1);
  ctx.replaceChildren(join(a, i) + (i > a ? ' ' : ''), m, (j < b ? ' ' : '') + join(j + 1, b + 1));
  ctx.scrollTop = Math.max(0, m.offsetTop - ctx.offsetTop - 40);
}

function playButton() {
  const on = isPlaying();
  $('play').classList.toggle('on', on); $('play').setAttribute('aria-label', on ? 'Pause' : 'Lire');
}
async function keepAwake(on) {
  try {
    if (on && !lock) { lock = await navigator.wakeLock?.request('screen') ?? null; if (lock && !isPlaying()) { lock.release(); lock = null; } }
    else if (!on && lock) { const l = lock; lock = null; await l.release(); }
  } catch { lock = null; }
}

function play() {
  if (ended) { at = 0; newSession(); }
  if (cfg.mode === 'voice') speak();
  else { player.seekSilently(itemOf[at]); player.play(); show(); }
  playButton(); keepAwake(true);
}
function pause() {
  player.pause(); stopVoice();
  if (cfg.mode === 'rsvp') showWord(at); else if (cfg.mode === 'block') showBlock(); else if (cfg.mode === 'column') column.show(player.index, false);
  playButton(); keepAwake(false); savePos();
}
const toggle = () => isPlaying() ? pause() : play();

function go(i) {
  at = Math.max(0, Math.min(units.length - 1, i)); ended = false;
  if (speaking) speak(); else player.seek(itemOf[at]);
}

function finish() {
  ended = true; stopVoice(); playButton(); keepAwake(false); doc.pos = 1; store();
  const ms = player.ms + vMs, words = player.words + vWords;
  const rows = [['Mode', MODES[cfg.mode]], ['Mots lus', nf(words)], ['Durée', minutes(ms)], ['Débit réel', `${nf(words * 60000 / Math.max(1, ms))} mots/min`],
    ['À voix haute, à vitesse normale', `≈ ${minutes(words / ALOUD_WPM * 60000)}`]];
  $('stats').replaceChildren(...rows.flatMap(([k, v]) => { const t = document.createElement('dt'), d = document.createElement('dd'); t.textContent = k; d.textContent = v; return [t, d]; }));
  $('done').returnValue = ''; $('done').showModal();
}
$('done').onclose = () => {
  if ($('done').returnValue === 'library') history.back();
  else if ($('done').returnValue === 'again') { at = 0; newSession(); show(true); play(); }
};

const store = () => doc && saveDoc(doc).catch(() => {});
function savePos() {
  if (!doc) return;
  lastSaved = Date.now(); if (!ended) doc.pos = at / units.length; store();
}
function closeReader() {
  if (!doc) return;
  pause(); $('done').open && $('done').close(); $('prefs').open && $('prefs').close();
  doc = null; $('reader').hidden = true; $('library').hidden = false; $('text').replaceChildren(); spans = [];
  column.clear();
  refresh();
}
addEventListener('popstate', closeReader);
$('back').onclick = () => history.back();

/* ---------- Voix ---------- */

const synth = window.speechSynthesis;
let turn = 0;                                // invalide les événements d'une phrase annulée
let utter = null;                            // référence gardée : sinon Chrome peut perdre onend

function voices() {
  const all = synth?.getVoices() ?? [];
  return [...all].sort((a, b) => b.lang.startsWith('fr') - a.lang.startsWith('fr') || b.localService - a.localService || a.name.localeCompare(b.name));
}
function fillVoices() {
  const list = voices();
  $('voice').replaceChildren(...[null, ...list].map(v => {
    const o = document.createElement('option');
    o.value = v?.voiceURI ?? ''; o.textContent = v ? `${v.name} (${v.lang}${v.localService ? '' : ', en ligne'})` : "Automatique (voix de l'appareil)"; return o;
  }));
  if (list.some(v => v.voiceURI === cfg.voice)) $('voice').value = cfg.voice;
}
synth?.addEventListener?.('voiceschanged', fillVoices);

function stopVoice() {
  turn++;
  if (!speaking) return;
  speaking = false; if (vStart) vMs += performance.now() - vStart; vStart = 0; synth.cancel();
}
function speak() {
  if (!synth) return toast("La synthèse vocale n'est pas disponible dans ce navigateur.");
  const busy = speaking || synth.speaking;
  stopVoice(); speaking = true;
  // WebKit perd des événements si l'on parle juste après cancel()
  if (busy) { const mine = turn; setTimeout(() => mine === turn && sayFrom(at), 80); } else sayFrom(at);
}
function sayFrom(i) {
  const mine = ++turn, end = sentenceEnd(units, i), offs = [];
  let text = '';
  for (let k = i; k <= end; k++) { offs.push(text.length); text += units[k].text + ' '; }
  // Une voix en ligne envoie le texte hors de l'appareil : jamais sans un choix explicite.
  const list = voices(), v = list.find(x => x.voiceURI === cfg.voice) ?? list.find(x => x.localService && x.lang.startsWith('fr'));
  if (!v && list.length) {
    pause();
    return toast("Aucune voix française n'est installée sur cet appareil. Les voix « en ligne » envoient le texte au service vocal du navigateur : choisis-en une dans les réglages (Aa) si cela te convient.");
  }
  const u = utter = new SpeechSynthesisUtterance(text.trim());
  if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'fr-FR';
  u.rate = cfg.rate;
  const live = () => mine === turn && speaking;
  const guard = setTimeout(() => { if (live()) { pause(); toast('La voix ne démarre pas. Essaie une autre voix dans les réglages (Aa).'); } }, 6000);
  u.onstart = () => { clearTimeout(guard); if (live() && !vStart) vStart = performance.now(); };
  u.onboundary = e => {
    if (!live() || e.name === 'sentence') return;
    let k = offs.length - 1; while (k > 0 && offs[k] > e.charIndex) k--;
    if (i + k !== at) { at = i + k; show(); }
  };
  u.onend = () => {
    clearTimeout(guard); if (!live()) return;
    for (let k = i; k <= end; k++) vWords += units[k].words;
    if (end === units.length - 1) { at = end; return finish(); }
    at = end + 1; sayFrom(at);
  };
  u.onerror = e => { clearTimeout(guard); if (live()) { pause(); toast(`La voix s'est arrêtée (${e.error}). Essaie une autre voix dans les réglages (Aa).`); } };
  at = i; show(); synth.speak(u);
}

/* ---------- Commandes ---------- */

$('play').onclick = toggle;
$('prev').onclick = () => go(previousSentence(units, at));
$('next').onclick = () => go(nextSentence(units, at));
$('seek').oninput = e => { if (isPlaying()) pause(); go(+e.target.value); show(true); };
$('text').onclick = e => { const i = e.target.dataset?.i; if (i !== undefined && !getSelection().toString()) go(+i); };

function speedBy(d) {
  if (cfg.mode === 'voice') {
    cfg.rate = Math.round(Math.max(0.8, Math.min(2.5, cfg.rate + d * 0.1)) * 10) / 10;
    if (speaking) speak();
  } else { cfg.wpm = Math.max(100, Math.min(900, cfg.wpm + d * 25)); applySpeed(); }
  saveSettings(cfg); showSpeed(); showLeft();
}
for (const [id, d] of [['slower', -1], ['faster', 1]]) $(id).onclick = () => speedBy(d);

const modeButtons = [...document.querySelectorAll('[data-mode]')];
modeButtons.forEach((b, i) => {
  b.onclick = () => setMode(b.dataset.mode);
  b.onkeydown = e => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return;
    e.preventDefault(); e.stopPropagation();
    const n = modeButtons[(i + d + modeButtons.length) % modeButtons.length]; setMode(n.dataset.mode); n.focus();
  };
});

addEventListener('keydown', e => {
  if (!doc || document.querySelector('dialog[open]') || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.matches('input') || (e.key === ' ' && e.target.matches('button'))) return;
  const f = { ' ': toggle, ArrowLeft: $('prev').onclick, ArrowRight: $('next').onclick, ArrowUp: () => speedBy(1), ArrowDown: () => speedBy(-1), Escape: $('back').onclick }[e.key];
  if (f) { e.preventDefault(); f(); }
});

// Mot à mot et Bloc fixe : toucher = pause ou reprise ; glisser à droite = phrase précédente, à gauche = suivante.
let down = null;
$('stage').onpointerdown = e => { down = [e.clientX, e.clientY]; };
$('stage').onpointerup = e => {
  if (!down) return;
  const dx = e.clientX - down[0], dy = e.clientY - down[1]; down = null;
  if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) $(dx > 0 ? 'prev' : 'next').click();
  else if (Math.hypot(dx, dy) < 12) toggle();
};
$('stage').onpointercancel = () => { down = null; };

document.addEventListener('visibilitychange', () => {
  if (!document.hidden || !doc) return;
  if (player.playing) pause(); else savePos(); // la voix, elle, peut continuer en arrière-plan
});
addEventListener('pagehide', () => { if (doc) savePos(); synth?.cancel(); });
addEventListener('resize', () => { if (doc && player && !player.playing) show(true); });

/* ---------- Réglages ---------- */

function applyLook() {
  document.documentElement.style.setProperty('--size', `${cfg.size}px`);
  if (cfg.theme === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = cfg.theme;
}
$('settings').onclick = () => {
  if (isPlaying()) pause();
  fillVoices(); $('size').value = cfg.size; $('theme').value = cfg.theme;
  $('blank').value = cfg.blank; $('lines').value = cfg.lines; $('prefs').showModal();
};
$('size').oninput = e => { cfg.size = +e.target.value; applyLook(); saveSettings(cfg); show(true); };
$('theme').onchange = e => { cfg.theme = e.target.value; applyLook(); saveSettings(cfg); };
for (const id of ['blank', 'lines']) $(id).onchange = e => { cfg[id] = +e.target.value; saveSettings(cfg); buildPlayer(); show(true); };
$('voice').onchange = e => { cfg.voice = e.target.value; saveSettings(cfg); };

/* ---------- PWA ---------- */

let installEvent = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; $('install').hidden = false; });
addEventListener('appinstalled', () => { $('install').hidden = true; });
$('install').onclick = async () => { await installEvent?.prompt(); installEvent = null; $('install').hidden = true; };
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
$('ioshint').hidden = standalone || !ios;

if ('serviceWorker' in navigator) {
  const hadWorker = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadWorker && !reloaded) { reloaded = true; location.reload(); } });
  navigator.serviceWorker.register(`${BASE}sw.js`, { scope: BASE, updateViaCache: 'none' }).then(reg => {
    const offer = w => toast('Une nouvelle version est prête.', 'Mettre à jour', () => { if (doc) savePos(); w.postMessage('activer'); });
    if (reg.waiting && hadWorker) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); });
    });
  }).catch(e => console.error('Service worker', e));
}

// Contenu reçu depuis le menu Partager (Android) : déposé en cache par le service worker.
async function takeShared() {
  if (!new URLSearchParams(location.search).has('partage')) return;
  history.replaceState(null, '', BASE);
  const c = await caches.open('lecturapide-partage');
  const file = await c.match(`${BASE}partage/fichier`), meta = await c.match(`${BASE}partage/texte`);
  await caches.delete('lecturapide-partage');
  if (file) return importFile(new File([await file.blob()], decodeURIComponent(file.headers.get('x-nom') || 'Document'), { type: file.headers.get('content-type') || '' }));
  const { title = '', text = '' } = meta ? await meta.json() : {};
  if (/\s/.test(text.trim())) return addDoc(title || titleOf(text), normalizeText(text));
  toast('Seul un lien a été partagé. Ouvre la page, copie son texte, puis colle-le ici.');
}

applyLook(); fillVoices();
refresh().then(takeShared);
