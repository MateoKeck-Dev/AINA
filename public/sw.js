// AINA service worker. Keeps the app shell and saved stories available
// offline, and removes any story the editors have removed as soon as the
// server's removal list is seen — compared by story id, never by clock.
const VERSION = 'aina-v1';
const SHELL = [
  '/', '/index.html', '/styles.css', '/manifest.webmanifest', '/icon.svg',
  '/js/app.js', '/js/core.js', '/js/narrator.js', '/js/listen.js', '/js/watch.js', '/js/scroll.js',
];
const STORY = /^\/api\/(story|image)\/(s_[0-9a-f]{14})$/;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function purge(ids) {
  const cache = await caches.open(VERSION);
  let n = 0;
  for (const id of ids) {
    if (!/^s_[0-9a-f]{14}$/.test(id)) continue;
    if (await cache.delete(`/api/story/${id}`)) n++;
    await cache.delete(`/api/image/${id}`);
  }
  return n;
}

async function networkFirst(request, key) {
  const cache = await caches.open(VERSION);
  try {
    const res = await fetch(request);
    if (res.ok) await cache.put(key, res.clone());
    else if (res.status === 404) await cache.delete(key);
    return res;
  } catch (err) {
    const hit = await cache.match(key);
    if (hit) return hit;
    throw err;
  }
}

async function shell(request, path) {
  const cache = await caches.open(VERSION);
  try {
    const res = await fetch(request);
    if (res.ok && SHELL.includes(path)) await cache.put(path, res.clone());
    return res;
  } catch (err) {
    const hit = (await cache.match(path)) || (request.mode === 'navigate' ? await cache.match('/index.html') : null);
    if (hit) return hit;
    throw err;
  }
}

async function removals(request) {
  const res = await fetch(request);
  if (res.ok) {
    try {
      const body = await res.clone().json();
      if (Array.isArray(body.removed)) await purge(body.removed);
    } catch { /* ignore */ }
  }
  return res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const path = url.pathname;
  if (path === '/api/removals') return event.respondWith(removals(req));
  const m = STORY.exec(path);
  if (m) return event.respondWith(networkFirst(req, path));
  if (path.startsWith('/api/') || path.startsWith('/podcast/')) return;
  event.respondWith(shell(req, path === '/' ? '/' : path));
});

self.addEventListener('message', (event) => {
  const msg = event.data || {};
  if (msg.type === 'purge' && Array.isArray(msg.ids)) event.waitUntil(purge(msg.ids));
  if (msg.type === 'unsave' && typeof msg.id === 'string') event.waitUntil(purge([msg.id]));
  if (msg.type === 'save' && typeof msg.id === 'string' && /^s_[0-9a-f]{14}$/.test(msg.id)) {
    event.waitUntil(caches.open(VERSION).then((c) => c.add(`/api/story/${msg.id}`)).catch(() => {}));
  }
});
