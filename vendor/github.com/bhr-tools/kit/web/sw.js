// Service worker: keeps the files of the web app so that it starts without
// network. The server prepends VERSION, FILES and READ_API (kit/server,
// serviceWorker); VERSION changes with any file, which replaces the whole
// cache at once, so a page never mixes two releases.
//
// READ_API: the last answer of each GET /api/ call is kept too. Online, the
// network always answers (and refreshes the copy); offline, the copy answers
// with the header X-Kit-Offline: 1, and the pages are told (kit
// js/connection.js). Locking (logout) or a 401 forgets every copy, so a
// locked app shows nothing offline.
const CACHE = `app-${VERSION}`;
const API = 'api-last';
const API_MAX = 300; // copies kept; the oldest go first

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE)
    .then((cache) => cache.addAll(FILES))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys
      .filter((k) => k !== CACHE && (k !== API || !READ_API))
      .map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Each answer tells the page that asked whether it came from the network
// or from the copy: a page loaded while offline learns it at once.
async function tell(clientId, offline) {
  const c = clientId && await self.clients.get(clientId);
  c?.postMessage({ kit: 'connection', offline });
}

// Network first; the copy only when the network cannot be reached.
async function readAPI(req, clientId) {
  const cache = await caches.open(API);
  let res;
  try {
    res = await fetch(req);
  } catch (err) {
    const hit = await cache.match(req.url);
    if (!hit) throw err;
    tell(clientId, true);
    const headers = new Headers(hit.headers);
    headers.set('X-Kit-Offline', '1');
    return new Response(await hit.blob(), { status: hit.status, statusText: hit.statusText, headers });
  }
  tell(clientId, false);
  if (res.status === 401) await caches.delete(API);
  else if (res.ok && (res.headers.get('Content-Type') || '').includes('application/json')) {
    await cache.delete(req.url); // re-inserted last: the keys stay oldest first
    await cache.put(req.url, res.clone());
    const keys = await cache.keys();
    for (const k of keys.slice(0, Math.max(0, keys.length - API_MAX))) await cache.delete(k);
  }
  return res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) {
    if (!READ_API) return;
    if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
      event.waitUntil(caches.delete(API));
      return;
    }
    if (req.method !== 'GET' || url.pathname === '/api/sync') return;
    if ((req.headers.get('Accept') || '').includes('text/event-stream')) return;
    event.respondWith(readAPI(req, event.clientId));
    return;
  }
  if (req.method !== 'GET' || url.pathname === '/sw.js' || url.pathname === '/healthz') return;
  // Every page is the same single-page app.
  const key = req.mode === 'navigate' ? '/' : url.pathname;
  event.respondWith(caches.open(CACHE)
    .then((cache) => cache.match(key))
    .then((hit) => hit || fetch(req)));
});
