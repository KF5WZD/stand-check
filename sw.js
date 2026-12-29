// Keeps the app and map working without signal.
const SHELL = 'shell-v24', RECENT = 'tiles-recent', MAX_RECENT = 800;
const FILES = ['./', 'index.html', 'app.js', 'app.css', 'config.js', 'public-land.json', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/badge-96.png',
  'fonts/barlow-400.woff2', 'fonts/barlow-600.woff2', 'fonts/barlow-sc-700.woff2'];
self.addEventListener('install', e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'no-cache' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(ks => Promise.all(ks.filter(k => k.startsWith('shell-') && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim())));
// Map squares: photos and lines as images, and Alabama outlines that the app draws itself. Never a tap or an owner search.
const isVec = u => u.pathname.endsWith('/query') && u.searchParams.has('maxAllowableOffset');
const isTile = u => u.origin !== location.origin && (/\/export(Image)?$/.test(u.pathname) || u.hostname === 'basemap.nationalmap.gov' || isVec(u));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url);
  if (isTile(u)) e.respondWith(tile(e));
  else if (u.origin === location.origin) e.respondWith(shell(e.request));
});
async function tile(e) {
  const hit = await caches.match(e.request.url);
  if (hit) return hit;
  const r = await fetch(e.request);
  const good = r.ok && r.type !== 'opaque' && ((r.headers.get('content-type') || '').startsWith('image/') || (isVec(new URL(e.request.url)) && !(await r.clone().text()).startsWith('{"error"')));
  if (good) {
    const copy = r.clone();
    e.waitUntil(caches.open(RECENT).then(async c => {
      await c.put(e.request.url, copy);
      const keys = await c.keys();
      if (keys.length > MAX_RECENT) await Promise.all(keys.slice(0, keys.length - MAX_RECENT).map(k => c.delete(k)));
    }).catch(() => {}));
  }
  return r;
}
// The saved copy opens right away, signal or not. Each release is a new SHELL, fetched whole in the background.
async function shell(req) {
  const c = await caches.open(SHELL);
  const saved = await c.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' && await c.match('index.html'));
  return saved || fetch(req);
}

// Alerts from the helper in /alerts. iPhones require something to be shown for every one.
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(d.title || 'Stand Check', { body: d.body || 'Open the board to see what changed.', tag: d.tag, renotify: !!d.tag, requireInteraction: !!d.stay, icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', data: { camp: d.camp, tab: d.tab } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close(); const { camp, tab } = e.notification.data || {};
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async all => {
    const w = all.find(c => c.url.startsWith(self.registration.scope)); if (!w) return self.clients.openWindow('./' + (camp ? '#join=' + camp : ''));
    await w.focus(); w.postMessage({ camp, tab });
  }));
});
