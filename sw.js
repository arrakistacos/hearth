// Hearth's offline copy. Once a device has opened Hearth, the app (and the Firebase library it uses) is
// kept on that device, so Hearth still opens when the internet is down. Household data then comes from
// Firestore's own offline copy, and AI from the home PC over the home network. Nothing from the AI
// server or Google's data services is stored here.
//   - the page: from the network when it answers within a few seconds, else the saved copy
//   - scripts and styles carry a ?v=<hash> stamp: a stamped file never changes, so the saved one is used
//   - pictures and other files: the saved copy at once, refreshed in the background
// On localhost (development) everything comes from the network first, so edits show without a restamp.
const CACHE = 'hearth-app-v2'; // v2: the page is always revalidated
const DEV = ['localhost', '127.0.0.1'].includes(self.location.hostname);
const SHELL = new URL('./', self.location).href;

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(precache().catch(() => {}));
});
// the page, plus every stamped script and style it names, so the first visit is enough to work offline
async function precache() {
  const c = await caches.open(CACHE);
  const res = await fetch(SHELL, { cache: 'no-cache' }); if (!res.ok) return;
  await c.put(SHELL, res.clone());
  const html = await res.text();
  const urls = new Set(['manifest.webmanifest', 'icons/icon-192.png']);
  for (const m of html.matchAll(/["'](\.?\/?(?:js\/[\w.-]+\.js|config\.js|css\/app\.css)\?v=[0-9a-f]+)["']/g)) urls.add(m[1]);
  await Promise.all([...urls].map((u) => c.add(new URL(u, SHELL).href).catch(() => {})));
  // the Firebase library firebase.js loads from Google (its version is written in that file)
  const fb = [...urls].find((u) => u.includes('firebase.js'));
  const v = fb && (await (await c.match(new URL(fb, SHELL).href))?.text())?.match(/const V = '([\d.]+)'/)?.[1];
  if (v) await Promise.all(['app', 'auth', 'firestore'].map((n) => c.add(`https://www.gstatic.com/firebasejs/${v}/firebase-${n}.js`).catch(() => {})));
}
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE && k.startsWith('hearth-app-')) await caches.delete(k);
    await self.clients.claim();
  })());
});

const firebaseLib = (u) => u.origin === 'https://www.gstatic.com' && u.pathname.startsWith('/firebasejs/');
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.searchParams.has('fresh')) return; // the app checking the server for a new version
  const mine = u.origin === self.location.origin && u.href.startsWith(SHELL) && !u.pathname.includes('/api/');
  if (r.mode === 'navigate' && mine) return e.respondWith(page(r));
  if (mine) return e.respondWith(DEV ? networkFirst(r) : u.searchParams.has('v') ? stamped(r, u) : staleWhileRevalidate(r));
  if (firebaseLib(u)) return e.respondWith(cacheFirst(r)); // the URL names its version
});

async function put(r, res) { if (res && res.ok && (res.type === 'basic' || res.type === 'cors')) { const c = await caches.open(CACHE); await c.put(r, res.clone()); } return res; }
async function page(r) {
  const c = await caches.open(CACHE);
  // always ask the server (no-cache: GitHub Pages lets browsers keep the page 10 minutes, which held phones on an
  // old version); if it's slow, use the saved copy now but still save the fresh one for next time
  const net = fetch(r.url, { cache: 'no-cache', credentials: 'same-origin' }).then(async (res) => { if (res.ok) await c.put(SHELL, res.clone()); return res; });
  net.catch(() => {});
  try {
    return await Promise.race([net, new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), 4000))]);
  } catch {
    return (await c.match(SHELL)) || (await c.match(r)) || new Response('Hearth is offline and has no saved copy on this device yet.', { status: 503, headers: { 'Content-Type': 'text/plain' } });
  }
}
async function networkFirst(r) { try { return await put(r, await fetch(r)); } catch { return (await caches.match(r)) || Response.error(); } }
// a fetch that failed outright (a blip on a phone connection) is tried once more before the page gets an error
const fetchRetry = (r) => fetch(r).catch(() => new Promise((ok) => setTimeout(ok, 800)).then(() => fetch(r.url, { cache: 'no-store', credentials: 'same-origin' })));
async function cacheFirst(r) { return (await caches.match(r)) || put(r, await fetchRetry(r)); }
async function stamped(r, u) {
  const hit = await caches.match(r); if (hit) return hit;
  const res = await put(r, await fetchRetry(r));
  // drop older stamps of the same file
  const c = await caches.open(CACHE);
  for (const k of await c.keys()) { const ku = new URL(k.url); if (ku.pathname === u.pathname && ku.search !== u.search) c.delete(k); }
  return res;
}
async function staleWhileRevalidate(r) {
  const hit = await caches.match(r);
  const fresh = fetch(r).then((res) => put(r, res)).catch(() => null);
  return hit || (await fresh) || Response.error();
}
