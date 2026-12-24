/* Caches the app shell and the pictures seen; map tiles are cached by the app. */
'use strict';
const SHELL = 'map-shell-v1';
const PICTURES = 'map-pictures-v1';
const FILES = ['./', 'index.html', 'dist/app.js', 'dist/LICENSES.txt', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
const MAX_PICTURES = 4000;
let stored = 0;
const PICTURE_HOSTS = ['server.arcgisonline.com', 's3.amazonaws.com'];
// ms to wait for the network before the app comes from the phone (a slow or weak link mustn't keep it blank)
const PATIENCE = 4000;

// Tells the open pages whether the network answered (they show a "no internet" sign when it doesn't, even
// where the answer came from the cache)
function tell(ok) {
  self.clients.matchAll().then((list) => list.forEach((client) => client.postMessage({dotpathNet: ok}))).catch(() => null);
}

// Keeps the newest MAX_PICTURES pictures
async function trimPictures() {
  const cache = await caches.open(PICTURES);
  const keys = await cache.keys();
  for (const request of keys.slice(0, Math.max(0, keys.length - MAX_PICTURES))) await cache.delete(request);
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  // (the worker is started anew often, so the count of pictures stored rarely reaches 100: trimmed here too)
  event.waitUntil(Promise.all([self.clients.claim(), trimPictures().catch(() => null)]));
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;
  if (PICTURE_HOSTS.includes(url.host)) {
    event.respondWith(caches.open(PICTURES).then(async (cache) => {
      const hit = await cache.match(event.request);
      if (hit) return hit;
      const res = await fetch(event.request).catch((error) => {
        tell(false);
        throw error;
      });
      tell(true);
      if (res.ok) {
        await cache.put(event.request, res.clone());
        if (++stored % 100 === 0) await trimPictures();
      }
      return res;
    }));
  } else if (url.origin === location.origin) {
    // network first, so a new version comes at once; the cached copy offline, or when the network is slow
    // (it is still stored when it comes, for next time)
    let saved = Promise.resolve();
    const fresh = fetch(event.request).then((res) => {
      tell(true);
      if (res.ok) {
        const copy = res.clone();
        saved = caches.open(SHELL).then((cache) => cache.put(event.request, copy));
      }
      return res;
    });
    event.waitUntil(fresh.then(() => saved).catch(() => tell(false)));
    const fallback = () => caches.match(event.request).then((hit) => hit || (event.request.mode === 'navigate' ? caches.match('index.html') : undefined));
    const slow = new Promise((resolve) => setTimeout(resolve, PATIENCE)).then(fallback);
    event.respondWith(Promise.race([fresh.catch(() => fallback()), slow.then((hit) => hit || fresh)])
      .then((res) => res || fresh).catch(() => Response.error()));
  }
});
