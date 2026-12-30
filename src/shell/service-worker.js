// Builds the source of the service worker that keeps Tapedeck's own files on the
// computer, so that the installed app opens without a server. It never touches a
// request to another host: nothing from Spotify is kept.
export function buildServiceWorker({ files, version }) {
  return `const CACHE = ${JSON.stringify(`tapedeck-${version}`)};
const FILES = ${JSON.stringify(files)};

async function keep() {
  const cache = await caches.open(CACHE);
  await Promise.all(FILES.map(async (file) => {
    const response = await fetch(file, { cache: 'reload' });
    if (!response.ok) throw new Error('Could not fetch ' + file);
    await cache.put(file, response);
  }));
  await self.skipWaiting();
}

async function dropOld() {
  const names = await caches.keys();
  await Promise.all(names.filter((name) => name.startsWith('tapedeck-') && name !== CACHE)
    .map((name) => caches.delete(name)));
  await self.clients.claim();
}

self.addEventListener('install', (event) => event.waitUntil(keep()));
self.addEventListener('activate', (event) => event.waitUntil(dropOld()));
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  // Every address of the app, /callback too, is the same page.
  const path = request.mode === 'navigate' ? '/index.html' : url.pathname;
  if (!FILES.includes(path)) return;
  event.respondWith(caches.open(CACHE).then((cache) => cache.match(path)).then((kept) => kept ?? fetch(request)));
});
`;
}
