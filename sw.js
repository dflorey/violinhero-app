// Crescendu's service worker (src/push.ts registers it; instrumenthero's src/cr/push.ts on the
// profile and student pages): it makes the sites installable and usable offline, and shows the
// notifications pushed to this device.
//
// Offline, as the hero apps' sw.js: a page (a navigation) comes from the network first, so every
// visit shows the latest deploy, and the copy kept from the last visit is used offline or when the
// network takes longer than NETWORK_TIMEOUT_MS. The scripts (/assets/ and the shared pages' /hub/,
// their names carrying their hash, so a name never changes its content) come from the cache once
// kept, the oldest dropped past MAX_ASSETS. Everything else (Firebase's /__/ pages, the session
// page, other origins: Firestore, the worker) is left to the network as before.
//
// One worker for all of www.crescendu.com (ONE-ORIGIN-PLAN.md): the hero apps under /violinhero/ … too, whose
// files (samples, scores, their one-file page) have no hash in their names: answered from the cache at once and
// refreshed behind (HEROES), and fetched ahead when an installed app asks (a 'precache' message, the app's
// keepOffline()). On an old subdomain (school.crescendu.com …, which only goes on to www now) it takes itself away.
//
// Pushes (the functions' push.js: { title, body, link, id, tag }): a newer one of a conversation
// in place of the one before; a click opens its page (an open window of the site if there is
// one), with ?notification=<id> so the page marks it read.

const VERSION = 2;
const PAGES = `crescendu-pages-v${VERSION}`;
const ASSETS = `crescendu-assets-v${VERSION}`;
const HEROES = `crescendu-heroes-v${VERSION}`;
/** The hero apps' files (not hashed) */
const HERO = /^\/(violinhero|violahero|cellohero|recorderhero|voicehero|choirhero)\//;
/** The pages of their own (hub pages, hero apps): a path never visited offline gets their own page, not Crescendu's start */
const OWN_PAGE = /^\/(profile|student|creator|marketplace|halloffame|score|violinhero|violahero|cellohero|recorderhero|voicehero|choirhero)(\/|$)/;
/** An old subdomain, which only goes on to www.crescendu.com: no worker there */
const OLD_HOST = /\.crescendu\.com$/.test(self.location.hostname) && self.location.hostname !== 'www.crescendu.com';
/** How many files a 'precache' fetches at once */
const PRECACHE_AT_ONCE = 6;
const NETWORK_TIMEOUT_MS = 3000;
const MAX_ASSETS = 400;
/** Hashed, so kept as they are */
const HASHED = /^\/(assets|hub)\/[^/]+-[0-9a-f]{8}\.(js|css)$/;
/** Never answered from here: Firebase's sign-in handler, the session page (session-sync.ts), this worker */
const PASS = /^\/(__\/|session\.html|sw\.js)/;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) =>
  event.waitUntil(
    OLD_HOST
      ? caches
          .keys()
          .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
          .then(() => self.registration.unregister())
      : caches
          .keys()
          .then((keys) => Promise.all(keys.filter((key) => key.startsWith('crescendu-') && ![PAGES, ASSETS, HEROES].includes(key)).map((key) => caches.delete(key))))
          .then(() => self.clients.claim())
  )
);

/** A hero app's file: from the cache at once where kept, refreshed behind (no-cache: a cheap 304 when unchanged) */
async function heroFile(event) {
  const cache = await caches.open(HEROES);
  const cached = await cache.match(event.request, { ignoreSearch: true });
  const fresh = fetch(event.request.url, { cache: 'no-cache' }).then((response) => {
    if (response.ok && response.type === 'basic') {
      const copy = response.clone();
      event.waitUntil(cache.put(event.request, copy));
    }
    return response;
  });
  if (!cached) return fresh;
  event.waitUntil(fresh.catch(() => undefined));
  return cached;
}

// An installed hero app asks for everything it needs offline (its scores and samples): each file not kept yet fetched, a few at a time
self.addEventListener('message', (event) => {
  const { data } = event;
  if (!data || data.type !== 'precache' || !Array.isArray(data.urls)) return;
  const urls = data.urls.filter((url) => typeof url === 'string' && new URL(url, self.location.origin).origin === self.location.origin);
  event.waitUntil(
    caches.open(HEROES).then(async (cache) => {
      let next = 0;
      const worker = async () => {
        while (next < urls.length) {
          const url = new URL(urls[next++], self.location.origin).href;
          try {
            if (await cache.match(url, { ignoreSearch: true })) continue;
            const response = await fetch(url, { cache: 'no-cache' });
            if (response.ok) await cache.put(url, response);
          } catch {
            // Offline or gone: asked for again at the next start
          }
        }
      };
      await Promise.all(Array.from({ length: PRECACHE_AT_ONCE }, worker));
    })
  );
});

/** The oldest scripts dropped while there are more than MAX_ASSETS (a cache lists in the order put) */
async function trim(cache) {
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_ASSETS)).map((key) => cache.delete(key)));
}

async function asset(event) {
  const cache = await caches.open(ASSETS);
  const cached = await cache.match(event.request);
  if (cached) return cached;
  const response = await fetch(event.request);
  if (response.ok && response.type === 'basic') {
    const copy = response.clone();
    event.waitUntil(cache.put(event.request, copy).then(() => trim(cache)));
  }
  return response;
}

async function page(event) {
  const cache = await caches.open(PAGES);
  const url = new URL(event.request.url);
  const key = url.origin + url.pathname;
  const fresh = fetch(event.request).then((response) => {
    if (response.ok && response.type === 'basic' && (response.headers.get('content-type') || '').includes('text/html')) {
      const copy = response.clone();
      event.waitUntil(cache.put(key, copy));
    }
    return response;
  });
  // A path never visited offline: the site's start page, whose script reads the path itself (not for a page of its own)
  const cached = (await cache.match(key)) || (OWN_PAGE.test(url.pathname) ? undefined : await cache.match(url.origin + '/'));
  if (!cached) return fresh;
  event.waitUntil(fresh.catch(() => undefined));
  const network = fresh.then((response) => (response.ok || response.type === 'opaqueredirect' ? response : cached), () => cached);
  const slow = new Promise((resolve) => setTimeout(() => resolve(cached), NETWORK_TIMEOUT_MS));
  return Promise.race([network, slow]);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (OLD_HOST || url.origin !== self.location.origin || PASS.test(url.pathname)) return;
  if (HASHED.test(url.pathname)) return event.respondWith(asset(event));
  if (HERO.test(url.pathname) && request.mode !== 'navigate') return event.respondWith(heroFile(event));
  if (request.mode === 'navigate') return event.respondWith(page(event));
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Crescendu', {
      body: data.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      tag: data.tag || undefined,
      renotify: !!data.tag,
      data: { link: data.link || '/', id: data.id || '' },
    })
  );
});

/** How long an open page has to say it follows a notification's link itself (ms) */
const FOLLOW_WAIT_MS = 800;

/** Asks an open page to follow `href` in place: true once it says it did */
function followedInPlace(client, href) {
  return new Promise((done) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => done(false), FOLLOW_WAIT_MS);
    channel.port1.onmessage = (e) => {
      clearTimeout(timer);
      done(e.data === true);
    };
    try {
      client.postMessage({ type: 'crescendu-follow', href }, [channel.port2]);
    } catch {
      clearTimeout(timer);
      done(false);
    }
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { link, id } = event.notification.data || {};
  const url = new URL(link || '/', self.location.origin);
  // Every Crescendu site marks it read (crescendu-app.ts); the profile page reads its chat instead
  if (id) url.searchParams.set('notification', id);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((w) => new URL(w.url).origin === url.origin);
      if (open) {
        await open.focus();
        // The page follows it in place where it can (crescendu-app.ts's onWorkerMessage(): the choir
        // site, no reload); a page that doesn't answer within FOLLOW_WAIT_MS is loaded anew
        if (await followedInPlace(open, url.href)) return undefined;
        if ('navigate' in open) return open.navigate(url.href).catch(() => self.clients.openWindow(url.href));
        return undefined;
      }
      return self.clients.openWindow(url.href);
    })()
  );
});
