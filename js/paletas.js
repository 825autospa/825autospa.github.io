// =========================================================
// Paletas de color estilo Apple (las usan la página y el sistema)
// c = color en modo claro · d = en modo oscuro · on = texto encima del color
// t = el color para letras sobre fondo blanco (más oscuro, para que se lea)
// =========================================================
window.Paleta825 = (() => {
  const P = {
    dorado:  { n: 'Dorado 825', c: '#F5B818', d: '#F5B818', on: '#111113', t: '#946b00' },
    naranja: { n: 'Naranja',    c: '#FF9500', d: '#FF9F0A', on: '#ffffff', t: '#c25e00' },
    rojo:    { n: 'Rojo',       c: '#FF3B30', d: '#FF453A', on: '#ffffff', t: '#d70015' },
    rosa:    { n: 'Rosa',       c: '#FF2D55', d: '#FF375F', on: '#ffffff', t: '#d30f45' },
    morado:  { n: 'Morado',     c: '#AF52DE', d: '#BF5AF2', on: '#ffffff', t: '#8944ab' },
    indigo:  { n: 'Índigo',     c: '#5856D6', d: '#5E5CE6', on: '#ffffff', t: '#3634a3' },
    azul:    { n: 'Azul',       c: '#007AFF', d: '#0A84FF', on: '#ffffff', t: '#0066cc' },
    cian:    { n: 'Cielo',      c: '#32ADE6', d: '#64D2FF', on: '#ffffff', od: '#06283a', t: '#0071a4' },
    menta:   { n: 'Menta',      c: '#00C7BE', d: '#63E6E2', on: '#05302d', t: '#0c817b' },
    verde:   { n: 'Verde',      c: '#34C759', d: '#30D158', on: '#ffffff', od: '#052e12', t: '#248a3d' },
    grafito: { n: 'Grafito',    c: '#1D1D1F', d: '#F5F5F7', on: '#ffffff', od: '#1d1d1f', t: '#1d1d1f' },
  };
  const get = k => P[k] || P.naranja;
  // Variables CSS del color elegido
  const vars = (k, dark) => {
    const p = get(k), c = dark ? p.d : p.c, on = dark ? (p.od || p.on) : p.on;
    return {
      '--accent': c, '--on-accent': on, '--accent-text': dark ? c : p.t,
      '--accent-hover': `color-mix(in srgb, ${c} 86%, ${dark ? '#fff' : '#000'})`,
      '--accent-tint': `color-mix(in srgb, ${c} ${dark ? 22 : 13}%, transparent)`,
      '--accent-grad': `linear-gradient(140deg, color-mix(in srgb, ${c} 70%, #fff) 0%, ${c} 55%, color-mix(in srgb, ${c} 80%, #000) 100%)`,
      '--accent-glow': `color-mix(in srgb, ${c} 40%, transparent)`,
    };
  };
  const aplicar = (el, k, dark, extra = {}) => Object.entries({ ...vars(k, dark), ...extra }).forEach(([n, v]) => el.style.setProperty(n, v));
  return { P, get, vars, aplicar };
})();
