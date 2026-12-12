// APC Beta – Offline-Speicher (eigener Cache-Name, löscht nur Beta-Caches). Neue Versionen werden beim Start geholt (Netz zuerst), offline gilt die zuletzt geladene Version.
const CACHE = 'apcbeta-v57';
const CORE = ['./', './index.html', './manifest.webmanifest', './icon-180.png', './icon-192.png', './icon-512.png', './pdf-lib.min.js', './avatar3d.js', './beta.js', './sync.js', './rescue.js', './i18n.js', './lang/en.js', './lang/en-missionen.js', './lang/en-rest.js', './anleitung.js', './lang/en-anleitung.js', './img/intro.jpg', './img/fortschritt.jpg', './img/trainings.jpg', './three/three.module.min.js', './three/addons/OrbitControls.js', './three/addons/RoundedBoxGeometry.js', './three/addons/RoomEnvironment.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k.startsWith('apcbeta-')).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  // APC 3.03: nur Dateien der App selbst (und Schriften) zwischenspeichern – nie Anfragen an die Datenbank (Supabase)
  const u = new URL(req.url);
  if (u.origin !== self.location.origin && u.hostname !== 'fonts.googleapis.com' && u.hostname !== 'fonts.gstatic.com') return;
  e.respondWith(fetch(req, { cache: 'no-cache' }).then(res => {
    if (res && (res.ok || res.type === 'opaque')) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req).then(r => r || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error()))));
});
