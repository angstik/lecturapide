// Mode Colonne : un groupe de sens par ligne, sur un axe vertical fixe. C'est le texte qui monte,
// le regard reste en place. Seules les lignes proches existent dans la page : un long document reste fluide.
const AXIS_Y = 0.42;                         // hauteur de la ligne active, en part de la zone (voir style.css)
const SLIDE = 110;                           // durée du glissement, en ms

export function createColumn(root, onTap) {
  const scroll = document.createElement('div'), rows = document.createElement('div');
  scroll.className = 'scroll'; rows.className = 'rows'; scroll.append(rows); root.append(scroll);
  const calm = matchMedia('(prefers-reduced-motion: reduce)'), ruler = document.createElement('canvas').getContext('2d');
  let items = [], live = new Map(), cur = 0, playing = false, raf = 0, H = 40;

  const topOf = n => n * H + H / 2;          // la marge haute place la ligne 0 sur l'axe
  const line = n => {
    const el = document.createElement('div'); el.textContent = items[n].lines[0]; el.dataset.n = n;
    el.style.top = `${n * H + scroll.clientHeight * AXIS_Y}px`;
    const room = (root.clientWidth - 28) / 1.16, w = ruler.measureText(el.textContent).width;
    if (w > room) el.style.fontSize = `${Math.max(11, size() * room / w)}px`;
    return el;
  };
  const size = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--size')) * 1.25;

  function draw() {
    const mid = Math.floor(scroll.scrollTop / H), reach = Math.ceil(scroll.clientHeight / H) + 2;
    const a = Math.max(0, mid - reach), b = Math.min(items.length - 1, mid + reach);
    for (const [n, el] of live) if (n < a || n > b) { el.remove(); live.delete(n); }
    for (let n = a; n <= b; n++) if (!live.has(n) && !items[n].blank) { const el = line(n); live.set(n, el); rows.append(el); }
    for (const [n, el] of live) {
      const d = n - cur, c = d === 0 ? 'now' : d > 0 && d < 4 ? `n${d}` : d === -1 ? 'p1' : '';
      if (el.className !== c) el.className = c;
    }
  }
  function slideTo(y, instant) {
    cancelAnimationFrame(raf); raf = 0;
    const from = scroll.scrollTop, t0 = performance.now();
    if (instant || calm.matches || Math.abs(y - from) > H * 4) { scroll.scrollTop = y; return; }
    const step = now => {
      const t = Math.min(1, Math.max(0, now - t0) / SLIDE);
      scroll.scrollTop = from + (y - from) * (1 - (1 - t) ** 3);
      raf = t < 1 ? requestAnimationFrame(step) : 0;
    };
    raf = requestAnimationFrame(step);
  }
  function layout() {
    live.clear(); rows.replaceChildren();
    H = size() / 1.25 * 2.1;
    ruler.font = `${size()}px ${getComputedStyle(root).getPropertyValue('--serif')}`;
    rows.style.height = `${items.length * H + scroll.clientHeight}px`;
  }
  scroll.addEventListener('scroll', () => { if (items.length) draw(); }, { passive: true });
  scroll.addEventListener('click', e => {
    if (playing) return onTap(cur);
    const n = e.target.dataset?.n; if (n !== undefined) onTap(+n);
  });
  return {
    load(list) { items = list; cur = 0; layout(); },
    clear() { items = []; live.clear(); rows.replaceChildren(); },
    // force : recalcule la mise en page (taille du texte, rotation) et se place sans glisser
    show(n, isPlaying, force = false) {
      if (!items.length) return;
      if (force) layout();
      cur = n; playing = isPlaying; root.classList.toggle('playing', playing);
      root.classList.toggle('blank', playing && !!items[n].blank);   // temps de reconstruction : rien à voir
      slideTo(topOf(n), force); draw();
    },
  };
}
