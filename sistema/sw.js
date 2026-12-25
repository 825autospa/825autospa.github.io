// Copia del sistema en el celular, para que abra rápido y aunque falle el internet.
// - La página (index.html, checador.html): siempre intenta bajar la más nueva; si el internet tarda
//   más de 4 s o no hay, abre la última guardada. Así nunca se queda una versión vieja si hay señal.
// - Archivos con versión (app.js?v=51, etc.), la librería de Supabase y las letras: se guardan y se usan
//   directo; cuando sale una versión nueva cambia el ?v= y se baja sola.
// - Los datos (Supabase) nunca se guardan aquí: siempre van en vivo.
const PAGINAS = 'sis825-paginas-v1', ARCHIVOS = 'sis825-archivos-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('sis825-') && ![PAGINAS, ARCHIVOS].includes(k)) await caches.delete(k);
  await self.clients.claim();
})()));

const guardar = async (cache, req, res) => {
  if (!res || !(res.ok || res.type === 'opaque')) return;
  const c = await caches.open(cache);
  // De cada archivo se queda solo la última versión (borra app.js?v=50 al guardar app.js?v=51)
  const u = new URL(req.url);
  if (u.searchParams.has('v')) for (const k of await c.keys()) { const ku = new URL(k.url); if (ku.origin === u.origin && ku.pathname === u.pathname && ku.search !== u.search) await c.delete(k); }
  await c.put(req, res);
};

// Baja de internet y, por detrás, guarda una copia (la espera queda registrada desde el inicio)
const bajar = (e, req, cache, llave = req) => {
  const red = fetch(req);
  e.waitUntil(red.then(res => guardar(cache, llave, res.clone())).catch(() => {}));
  return red;
};

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);

  // Página: primero internet, con plan B
  if (req.mode === 'navigate' && u.origin === location.origin) {
    const llave = new Request(u.pathname), red = bajar(e, req, PAGINAS, llave);
    e.respondWith((async () => {
      const guardada = await caches.match(llave, { cacheName: PAGINAS });
      if (!guardada) return red;
      const lento = new Promise(r => setTimeout(() => r(guardada), 4000));
      try { return await Promise.race([red, lento]); } catch (err) { return guardada; }
    })());
    return;
  }

  // Archivos con versión, librería y letras: se usan directo de la copia
  const fija = (u.origin === location.origin && u.searchParams.has('v'))
    || u.hostname === 'cdn.jsdelivr.net' || u.hostname === 'fonts.gstatic.com';
  if (fija) {
    e.respondWith(caches.match(req, { cacheName: ARCHIVOS }).then(g => g || bajar(e, req, ARCHIVOS)));
    return;
  }

  // Hoja de letras de Google y logos: usa lo guardado y lo actualiza por detrás
  if (u.hostname === 'fonts.googleapis.com' || (u.origin === location.origin && /\/img\/marca\//.test(u.pathname))) {
    const red = bajar(e, req, ARCHIVOS);
    e.respondWith(caches.match(req, { cacheName: ARCHIVOS }).then(g => g || red));
  }
  // Todo lo demás (Supabase, etc.) pasa directo a internet
});
