// Apariencia del sistema (color, modo, tamaño de letra y fondo) de cada usuario.
// Se aplica antes de pintar la página para que no parpadee.
(() => {
  const KEY = 'apariencia825';
  const DEF = { color: 'naranja', modo: 'claro', texto: 'normal', fondo: 'liso', sonido: 'si' };
  let prefs = { ...DEF };
  try {
    const viejo = localStorage.getItem('tema825');
    if (viejo) prefs.modo = viejo === 'dark' ? 'oscuro' : 'claro';
    Object.assign(prefs, JSON.parse(localStorage.getItem(KEY) || '{}'));
  } catch (e) { /* sin memoria */ }
  const mq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : { matches: false, addEventListener() {} };
  const aplicar = p => {
    prefs = { ...DEF, ...p };
    if (!window.Paleta825.P[prefs.color]) prefs.color = DEF.color;
    const r = document.documentElement, dark = prefs.modo === 'oscuro' || (prefs.modo === 'auto' && mq.matches);
    r.dataset.theme = dark ? 'dark' : 'light';
    r.dataset.texto = prefs.texto; r.dataset.fondo = prefs.fondo;
    window.Paleta825.aplicar(r, prefs.color, dark);
    document.querySelectorAll('meta[name="theme-color"]').forEach(m => m.setAttribute('content', dark ? '#000000' : '#f2f2f7'));
    document.querySelectorAll('meta[name="color-scheme"]').forEach(m => m.setAttribute('content', dark ? 'dark' : 'light'));
  };
  mq.addEventListener('change', () => { if (prefs.modo === 'auto') aplicar(prefs); });
  aplicar(prefs);
  window.Apariencia = {
    DEF,
    get: () => ({ ...prefs }),
    aplicar,
    guardar(p) { aplicar(p); try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (e) { /* sin memoria */ } },
  };
})();
