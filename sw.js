// VERSION est l'empreinte du contenu de pwa/ : `node scripts/check.mjs --fix` la met à jour.
const VERSION = 'a70ce207df96';
const BASE = '/lecturapide/';
const CACHE = `lecturapide-${VERSION}`;
const SHARE = 'lecturapide-partage';
const ASSETS = [
  '', 'manifest.webmanifest', 'style.css',
  'js/app.js', 'js/cadence.js', 'js/import.js', 'js/store.js',
  'js/groups.js', 'js/column.js',
  'vendor/pdfjs/pdf.min.js', 'vendor/pdfjs/pdf.worker.min.js', 'vendor/mammoth/mammoth.browser.min.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png',
].map(p => BASE + p);

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })))));
});

// L'origine angstik.github.io est partagée : ne supprimer que les caches de cette app.
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('lecturapide-') && ![CACHE, SHARE].includes(k)).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('message', e => { if (e.data === 'activer') self.skipWaiting(); });

async function receiveShare(request) {
  try {
    const form = await request.formData(), cache = await caches.open(SHARE);
    const file = form.getAll('fichiers').find(f => f && f.size);
    if (file) await cache.put(`${BASE}partage/fichier`, new Response(file, { headers: { 'content-type': file.type || 'application/octet-stream', 'x-nom': encodeURIComponent(file.name) } }));
    await cache.put(`${BASE}partage/texte`, new Response(JSON.stringify({ title: form.get('titre') || '', text: form.get('texte') || form.get('lien') || '' })));
  } catch (err) { console.error(err); }
  return Response.redirect(`${BASE}?partage=1`, 303);
}

self.addEventListener('fetch', e => {
  const { request } = e, url = new URL(request.url);
  if (url.origin !== location.origin || !url.pathname.startsWith(BASE)) return;
  if (request.method === 'POST' && url.pathname === `${BASE}partage`) return e.respondWith(receiveShare(request));
  if (request.method !== 'GET') return;
  const home = request.mode === 'navigate' && [BASE, `${BASE}index.html`].includes(url.pathname);
  e.respondWith(caches.open(CACHE)
    .then(c => c.match(home ? BASE : url.pathname))
    .then(hit => hit || fetch(request)));
});
