/*
 * Pliki aplikacji trzymane w telefonie, żeby otwierała się od razu i bez zasięgu.
 * Budowanie (vite.config.ts) wstawia numer wersji i listę plików, więc każda wersja
 * ma własny komplet. Nowa pobiera się w tle, a włącza przy następnym otwarciu albo
 * po dotknięciu „Odśwież". Danych (/api, /rest) ten plik nie dotyka.
 */
const VERSION = '__BUILD_ID__'
const FILES = ['__FILES__']
const ENTRY = '__ENTRY__'
const CACHE = `ss-${VERSION}`

async function install() {
  const cache = await caches.open(CACHE)
  await cache.addAll(FILES)
  await cache.add(new Request('/', { cache: 'reload' }))
  // W chwili wydania strona może być już z innej wersji niż lista plików. Taki komplet nie działałby bez sieci.
  if (!(await (await cache.match('/')).text()).includes(ENTRY)) {
    await caches.delete(CACHE)
    throw new Error('Strona i pliki są z różnych wersji')
  }
  await self.skipWaiting()
}

async function activate() {
  for (const key of await caches.keys()) if (key.startsWith('ss-') && key !== CACHE) await caches.delete(key)
  await self.clients.claim()
}

self.addEventListener('install', event => event.waitUntil(install()))
self.addEventListener('activate', event => event.waitUntil(activate()))

self.addEventListener('fetch', event => {
  const { request } = event
  const { origin, pathname } = new URL(request.url)
  if (request.method !== 'GET' || origin !== self.location.origin) return
  if (request.mode === 'navigate' ? pathname !== '/' : !FILES.includes(pathname)) return
  event.respondWith(caches.open(CACHE)
    .then(cache => cache.match(request.mode === 'navigate' ? '/' : pathname))
    .then(saved => saved ?? fetch(request)))
})
