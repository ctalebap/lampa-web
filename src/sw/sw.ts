// Service worker (SPEC §10): an offline shell. Bundled to public/sw.js.
// - Script, styles and icons: from the cache, filled on install. ASSET_VERSION names the cache, so a new
//   version brings a new cache and the old one is dropped on activate.
// - Pages and /api/schedule: from the network; each good answer is kept, and when the network fails the kept
//   copy is shown. The page then still re-renders each minute and says when the data was last checked.
// - Push (SPEC §7): shows what the Worker sent (src/push/jobs.ts NotificationPayload) and opens the
//   site on tap. A renewed subscription is sent back to the Worker.

/// <reference lib="webworker" />

import { ASSET_VERSION } from '../version';

declare const self: ServiceWorkerGlobalScope;

const STATIC_CACHE = `static-${ASSET_VERSION}`;
const PAGES_CACHE = 'pages-1';

const STATIC_FILES = [
  `/style.css?v=${ASSET_VERSION}`,
  `/app.js?v=${ASSET_VERSION}`,
  '/lampa.svg',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/apple-touch-icon.png',
  '/icons/badge-96.png',
  '/banner-645.webp',
  '/banner-1290.webp',
];

/** Pages worth keeping for offline use: no query strings, so the cache stays a handful of entries. */
const KEPT_PAGE = /^\/(?:|address|settings|privacy|terms|[1-6]-[12])$/;
const KEPT_API = /^\/api\/schedule\/[1-6]-[12]$/;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(STATIC_FILES))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== STATIC_CACHE && k !== PAGES_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (STATIC_FILES.includes(url.pathname + url.search)) {
    event.respondWith(caches.match(request).then((hit) => hit ?? fetch(request)));
    return;
  }
  const keep = url.search === '' && (KEPT_API.test(url.pathname) || (request.mode === 'navigate' && KEPT_PAGE.test(url.pathname)));
  if (keep) {
    event.respondWith(networkFirst(request));
  } else if (request.mode === 'navigate') {
    // A search page or anything else: try the network, and offline fall back to the saved first page.
    event.respondWith(fetch(request).catch(() => fromCache('/')));
  }
});

async function networkFirst(request: Request): Promise<Response> {
  const cache = await caches.open(PAGES_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request.url, response.clone());
    return response;
  } catch (e) {
    const hit = (await cache.match(request.url)) ?? (request.mode === 'navigate' ? await cache.match(new URL('/', request.url).href) : undefined);
    if (hit) return hit;
    throw e;
  }
}

async function fromCache(path: string): Promise<Response> {
  const hit = await caches.match(new URL(path, self.location.origin).href);
  return hit ?? Response.error();
}

interface Payload {
  title?: string;
  body?: string;
  tag?: string;
  url?: string;
}

self.addEventListener('push', (event) => {
  let p: Payload = {};
  try {
    p = (event.data?.json() as Payload) ?? {};
  } catch {
    p = { body: event.data?.text() };
  }
  event.waitUntil(
    self.registration.showNotification(p.title ?? 'Lampa', {
      body: p.body ?? '',
      tag: p.tag,
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      data: { url: p.url ?? '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data as { url?: string } | null)?.url ?? '/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (open) {
        await open.focus();
        if (open.url !== url) await open.navigate(url).catch(() => undefined);
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});

// The browser may replace a subscription (key rotation, expiry). Subscribe again with the same server key and
// tell the Worker; the HttpOnly `push` cookie goes along, so the existing row is updated in place.
self.addEventListener('pushsubscriptionchange', (event) => {
  const e = event as ExtendableEvent & { oldSubscription?: PushSubscription | null };
  e.waitUntil(
    (async () => {
      const key = e.oldSubscription?.options.applicationServerKey;
      if (!key) return;
      const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sub.toJSON()),
        credentials: 'same-origin',
      });
    })(),
  );
});
