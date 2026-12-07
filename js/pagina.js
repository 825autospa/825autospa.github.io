// =========================================================
// Contenido que Freddy edita desde el sistema (Mi página):
// horario, aviso destacado y publicaciones de la portada.
// Si no hay conexión, la página se queda con el texto que trae escrito.
// =========================================================
(() => {
  const C = window.APP_CONFIG || {};
  if (!C.SUPABASE_URL || !C.SUPABASE_ANON_KEY) return;
  const get = path => fetch(`${C.SUPABASE_URL}/rest/v1/${path}`, { headers: { apikey: C.SUPABASE_ANON_KEY } })
    .then(r => (r.ok ? r.json() : Promise.reject(new Error(r.status))));
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  const hm = t => { const [h, m] = String(t).split(':'); return `${Number(h)}:${m}`; };
  const num = t => { const [h, m] = String(t).split(':'); return Number(h) + Number(m) / 60; };

  // ----- Horario -----
  const horario = a => {
    const abiertos = new Set(a.dias_abierto || [0, 1, 2, 3, 4, 5, 6]);
    const cierre = d => (d === 0 ? a.cierre_domingo || a.hora_cierre : a.hora_cierre);
    // Texto del pie de página
    const sem = [1, 2, 3, 4, 5, 6].filter(d => abiertos.has(d));
    let semTxt = '';
    if (sem.length) {
      const seguidos = sem.every((d, i) => i === 0 || d === sem[i - 1] + 1);
      const quien = sem.length === 1 ? DIAS[sem[0]] : seguidos ? `${DIAS[sem[0]]} a ${DIAS[sem[sem.length - 1]].toLowerCase()}` : sem.map((d, i) => (i ? DIAS[d].toLowerCase() : DIAS[d])).join(', ').replace(/, ([^,]*)$/, ' y $1');
      semTxt = `${quien} de ${hm(a.hora_apertura)} a ${hm(a.hora_cierre)}.`;
    }
    const domTxt = abiertos.has(0) ? `Domingo de ${hm(a.hora_apertura)} a ${hm(cierre(0))}.` : 'Domingo cerrado.';
    document.querySelectorAll('[data-horario]').forEach(el => { el.innerHTML = [semTxt, domTxt].filter(Boolean).join('<br>'); });
    // Tabla de Ubicación
    document.querySelectorAll('#hoursTable tr[data-day]').forEach(tr => {
      const d = Number(tr.dataset.day), td = tr.querySelector('td');
      if (td) td.textContent = abiertos.has(d) ? `${hm(a.hora_apertura)} – ${hm(cierre(d))}` : 'Cerrado';
    });
    // "Abierto ahora"
    const H = {};
    for (let d = 0; d < 7; d++) H[d] = abiertos.has(d) ? [num(a.hora_apertura), num(cierre(d))] : null;
    if (window.aplicarHorario) window.aplicarHorario(H);
  };

  // ----- Aviso destacado -----
  const aviso = a => {
    if (!a.aviso_activo || !a.aviso) return;
    try { if (sessionStorage.getItem('aviso825') === a.aviso) return; } catch (e) { /* sin memoria */ }
    const bar = document.createElement('div');
    bar.className = 'aviso-bar'; bar.setAttribute('role', 'status');
    bar.innerHTML = `<span class="aviso-bar__dot" aria-hidden="true"></span><p>${esc(a.aviso)}</p><button type="button" aria-label="Cerrar aviso">×</button>`;
    const header = document.getElementById('header');
    const place = () => { bar.style.top = (header ? header.getBoundingClientRect().bottom : 0) + 10 + 'px'; };
    bar.querySelector('button').addEventListener('click', () => {
      try { sessionStorage.setItem('aviso825', a.aviso); } catch (e) { /* sin memoria */ }
      bar.remove(); removeEventListener('resize', place);
    });
    document.body.appendChild(bar); place(); addEventListener('resize', place);
    requestAnimationFrame(() => bar.classList.add('is-in'));
  };

  // ----- Apariencia (estilo, color y modo que eligió Freddy) -----
  const apariencia = a => {
    if (!window.Sitio825 || !('sitio_estilo' in a)) return;
    window.Sitio825.guardar({ estilo: a.sitio_estilo, color: a.sitio_color, modo: a.sitio_modo });
  };

  get('ajustes?id=eq.1&select=*').then(([a]) => { if (a) { apariencia(a); horario(a); aviso(a); } }).catch(() => {});

  // ----- Publicaciones (solo portada) -----
  const sec = document.getElementById('novedades'), grid = document.getElementById('novGrid');
  if (sec && grid) {
    get('publicaciones?select=*&order=fijado.desc,creado.desc&limit=12').then(list => {
      if (!list.length) return;
      grid.innerHTML = list.map(p => {
        const ext = /^https?:\/\//i.test(p.boton_url || '');
        if (p.boton_url && !ext && !/^[\w-]+\.html(#[\w-]*)?$/.test(p.boton_url)) p.boton_url = null;
        return `<article class="nov${p.imagen_url ? '' : ' nov--text'}">
          ${p.imagen_url ? `<div class="nov__media"><img src="${esc(p.imagen_url)}" alt="" loading="lazy"></div>` : ''}
          <div class="nov__body">
            ${p.etiqueta ? `<span class="nov__tag">${esc(p.etiqueta)}</span>` : ''}
            <h3>${esc(p.titulo)}</h3>
            ${p.texto ? `<p>${esc(p.texto).replace(/\n/g, '<br>')}</p>` : ''}
            ${p.boton_url ? `<a class="btn btn--sm" href="${esc(p.boton_url)}"${ext ? ' target="_blank" rel="noopener"' : ''}>${esc(p.boton_texto || 'Ver más')}</a>` : ''}
          </div></article>`;
      }).join('');
      grid.dataset.n = Math.min(list.length, 3);
      sec.hidden = false;
    }).catch(() => {});
  }
})();
