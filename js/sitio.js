// =========================================================
// Apariencia de la página pública: estilo (Apple o Clásico 825),
// color y modo claro/oscuro. Freddy lo elige en el sistema > Mi página.
// Se carga en el <head> para pintar sin parpadeo con lo último guardado;
// js/pagina.js lo actualiza con lo que diga la base de datos.
// =========================================================
window.Sitio825 = (() => {
  const KEY = 'sitio825';
  const DEF = { estilo: 'apple', color: 'dorado', modo: 'oscuro' };
  const P = window.Paleta825;
  const PROPS = Object.keys(P.vars('dorado', true)).concat('--accent-soft');
  const limpiar = s => {
    s = { ...DEF, ...(s || {}) };
    if (s.estilo !== 'clasico') s.estilo = 'apple';
    if (s.modo !== 'claro') s.modo = 'oscuro';
    if (!P.P[s.color]) s.color = DEF.color;
    return s;
  };
  const aplicar = s => {
    s = limpiar(s);
    const r = document.documentElement, dark = s.modo === 'oscuro';
    r.dataset.estilo = s.estilo; r.dataset.modo = s.modo;
    if (s.estilo === 'clasico' && s.color === 'dorado' && dark) {
      // El diseño original, tal cual
      delete r.dataset.pal; PROPS.forEach(p => r.style.removeProperty(p));
    } else {
      const p = P.get(s.color);
      r.dataset.pal = s.color;
      P.aplicar(r, s.color, dark, { '--accent-soft': dark ? (s.color === 'dorado' ? '#ffd56e' : p.d) : p.t });
    }
    const fondo = !dark ? '#ffffff' : s.estilo === 'apple' ? '#000000' : '#09090a';
    document.querySelectorAll('meta[name="theme-color"]').forEach(m => m.setAttribute('content', fondo));
    document.querySelectorAll('meta[name="color-scheme"]').forEach(m => m.setAttribute('content', dark ? 'dark' : 'light'));
    return s;
  };
  let guardado = null;
  try { guardado = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { /* sin memoria */ }
  aplicar(guardado);
  return {
    DEF, aplicar,
    guardar(s) { const v = aplicar(s); try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) { /* sin memoria */ } return v; },
  };
})();
