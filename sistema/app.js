// =========================================================
// 825 AutoSpa — Sistema interno (lavados, citas, empleados,
// horarios, reportes). Vanilla JS + Supabase.
// La seguridad real está en la base (Row Level Security);
// aquí solo se esconden las secciones que no te tocan.
// =========================================================
(() => {
  const C = window.APP_CONFIG || {};
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const show = id => ['auth', 'pending', 'app', 'offline'].forEach(x => { $('#' + x).hidden = x !== id; });

  if (!C.SUPABASE_URL || !C.SUPABASE_ANON_KEY || !window.supabase) { show('offline'); return; }
  const db = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY);

  // ---------- Utilidades ----------
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => n == null ? '—' : new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 }).format(n);
  const moneyShort = n => n >= 1000 ? '$' + (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : '$' + Math.round(n);
  const ymd = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: C.ZONA });
  const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return ymd(d); };
  // El día empieza a medianoche de México (UTC-6 todo el año), sin importar la zona del aparato
  const dayStart = s => new Date(s + 'T00:00:00-06:00').toISOString();
  const fmtDay = s => new Date(s + 'T12:00:00').toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' });
  const fmtTime = t => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')}${h < 12 ? ' am' : ' pm'}`; };
  const fmtStamp = iso => new Date(iso).toLocaleString('es-MX', { timeZone: C.ZONA, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const telMx = t => { const d = String(t || '').replace(/\D/g, ''); return d.length >= 10 ? '52' + d.slice(-10) : d; };
  // Supabase entrega máximo 1000 filas por consulta: aquí se piden por partes para que ningún total salga incompleto
  const todas = async (consulta, tope = 50000) => {
    const filas = [];
    for (let i = 0; i < tope; i += 1000) {
      const { data, error } = await consulta().range(i, i + 999);
      if (error) return { data: null, error };
      filas.push(...data);
      if (data.length < 1000) break;
    }
    return { data: filas, error: null };
  };
  const faltaFuncion = e => e?.code === 'PGRST202' || /could not find the function/i.test(e?.message || '');
  const TIPOS = { carro: 'Carro', camioneta: 'Camioneta', familiar: 'Familiar grande', moto: 'Moto', otro: 'Otro' };
  const PAGOS = { efectivo: 'Efectivo', tarjeta: 'Tarjeta', transferencia: 'Transferencia' };
  const ESTADOS = { pendiente: 'Pendiente', confirmada: 'Confirmada', atendida: 'Atendida', cancelada: 'Cancelada', no_vino: 'No vino' };
  const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  const DIAS_C = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const FRECUENCIAS = { 7: 'Cada semana', 14: 'Cada 2 semanas', 21: 'Cada 3 semanas', 30: 'Cada mes' };
  const SITE = new URL('../', location.href).href;   // página pública (para el enlace de agendar)
  // Ya le toca y todavía no se le avisa en este ciclo
  const tocaAvisar = r => r.proximo <= ymd() && !(r.ultimo_aviso && ymd(new Date(r.ultimo_aviso)) >= r.proximo);
  const starsHtml = n => `<span class="stars-sm" aria-label="${n} de 5">${'★'.repeat(n)}<span>${'★'.repeat(5 - n)}</span></span>`;

  const saludo = () => { const h = Number(new Date().toLocaleString('en-US', { timeZone: C.ZONA, hour: 'numeric', hour12: false })) % 24; return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches'; };
  // Números de las tarjetas que suben desde 0 (como en el diseño de referencia)
  const countUp = root => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    $$('.tile strong', root).forEach(el => {
      const m = el.textContent.match(/^([^\d-]*)(-?[\d,]+(?:\.\d+)?)(.*)$/); if (!m) return;
      const [, pre, numTxt, post] = m, target = Number(numTxt.replace(/,/g, '')); if (!target) return;
      const dec = (numTxt.split('.')[1] || '').length, t0 = performance.now(), dur = 900;
      const fmt = v => pre + v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + post;
      const step = now => { const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 4); el.textContent = fmt(target * e); if (k < 1) requestAnimationFrame(step); else el.textContent = fmt(target); };
      requestAnimationFrame(step);
    });
  };
  const S = { me: null, isAdmin: false, servicios: [], empleados: [], ajustes: null, view: 'hoy', arg: undefined };
  let main = $('#main');
  const servName = id => S.servicios.find(s => s.id === id)?.nombre || '—';
  const empName = id => S.empleados.find(e => e.id === id)?.nombre || '—';

  // Sonidos de la interfaz: cortos y bajitos; se apagan en Apariencia
  const sfx = (() => {
    let ctx = null;
    const on = () => (window.Apariencia?.get().sonido || 'si') !== 'no';
    const ac = () => {
      if (!ctx) { const A = window.AudioContext || window.webkitAudioContext; if (!A) return null; ctx = new A(); }
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    };
    // Una nota: frecuencia inicial y final, duración, volumen, forma de onda, retraso
    const nota = (f1, f2, dur, vol, tipo = 'sine', delay = 0) => {
      const a = ac(); if (!a) return;
      const t = a.currentTime + delay, o = a.createOscillator(), g = a.createGain();
      o.type = tipo; o.frequency.setValueAtTime(f1, t); if (f2 !== f1) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.012, dur / 3)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(a.destination); o.start(t); o.stop(t + dur + 0.02);
    };
    const play = fn => { if (!on()) return; try { fn(); } catch (e) { /* sin sonido */ } };
    return {
      tap: () => play(() => nota(1800, 1500, 0.035, 0.035)),
      nav: () => play(() => { nota(1250, 900, 0.05, 0.05); nota(2500, 2200, 0.03, 0.015, 'sine', 0.005); }),
      open: () => play(() => { nota(520, 780, 0.09, 0.04, 'triangle'); }),
      ok: () => play(() => { nota(880, 880, 0.12, 0.06); nota(1320, 1320, 0.18, 0.05, 'sine', 0.09); }),
      err: () => play(() => { nota(240, 200, 0.12, 0.07, 'triangle'); nota(200, 170, 0.14, 0.07, 'triangle', 0.13); }),
      on,
    };
  })();
  // Toque suave al presionar botones (la navegación tiene su propio sonido)
  document.addEventListener('pointerdown', e => {
    const b = e.target.closest('button, a.btn, label.btn'); if (!b || b.disabled) return;
    if (b.closest('.tabs, .gnav, .mas')) sfx.nav(); else sfx.tap();
  }, { capture: true, passive: true });

  let toastT;
  const toast = (msg, kind = '') => {
    const t = $('#toast'); t.textContent = msg; t.dataset.kind = kind; t.classList.add('is-on');
    kind === 'error' ? sfx.err() : sfx.ok();
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('is-on'), 3200);
  };
  const fail = err => {
    console.error(err);
    const m = err?.message || String(err);
    toast(/JWT|token/i.test(m) ? 'Tu sesión expiró. Vuelve a entrar.' : /violates row-level|permission/i.test(m) ? 'No tienes permiso para esto.' : 'Error: ' + m, 'error');
  };
  const chips = (name, options, value) => `<div class="chips" role="group" data-chips="${name}">${
    Object.entries(options).map(([k, v]) => `<button type="button" class="chip" data-value="${k}" aria-pressed="${k === value}">${esc(v)}</button>`).join('')
  }</div><input type="hidden" name="${name}" value="${esc(value)}">`;
  const wireChips = el => $$('[data-chips]', el).forEach(g => {
    const input = g.nextElementSibling;
    g.addEventListener('click', e => {
      const b = e.target.closest('.chip'); if (!b) return;
      $$('.chip', g).forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      input.value = b.dataset.value; input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  });
  const servOptions = (sel, onlyActive = true) => S.servicios.filter(s => !onlyActive || s.activo || s.id === sel)
    .map(s => `<option value="${s.id}" ${s.id === sel ? 'selected' : ''}>${esc(s.nombre)}</option>`).join('');
  const empOptions = (sel, withNone = false) => (withNone ? '<option value="">— Sin asignar —</option>' : '') +
    S.empleados.filter(e => e.activo || e.id === sel).map(e => `<option value="${e.id}" ${e.id === sel ? 'selected' : ''}>${esc(e.nombre)}</option>`).join('');

  // Hoja modal
  const sheet = (title, html) => {
    const el = document.createElement('div');
    el.className = 'sheet';
    el.innerHTML = `<div class="sheet__panel" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="sheet__head"><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="Cerrar"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>${html}</div>`;
    const close = () => {
      document.removeEventListener('keydown', onKey);
      if (el.classList.contains('is-closing')) return;
      el.classList.add('is-closing'); setTimeout(() => el.remove(), 200);
    };
    const onKey = e => { if (e.key === 'Escape') close(); };
    sfx.open();
    el.addEventListener('click', e => { if (e.target === el || e.target.closest('[data-close]')) close(); });
    document.addEventListener('keydown', onKey);
    // Un doble toque en Guardar no debe registrar dos veces
    let enviado = 0;
    el.addEventListener('submit', e => {
      if (Date.now() - enviado < 1200) { e.preventDefault(); e.stopImmediatePropagation(); return; }
      enviado = Date.now();
    }, true);
    document.body.appendChild(el);
    wireChips(el);
    setTimeout(() => $('input, select, textarea', el)?.focus(), 50);
    return { el, close };
  };
  // Botón de dos toques para acciones destructivas (sin diálogos del navegador)
  const confirmTwice = (btn, fn) => {
    if (btn.dataset.armed) { fn(); return; }
    btn.dataset.armed = '1'; const old = btn.textContent; btn.textContent = '¿Seguro? Toca otra vez';
    setTimeout(() => { delete btn.dataset.armed; btn.textContent = old; }, 3000);
  };
  const downloadCsv = (name, rows) => {
    const csv = '﻿' + rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  // =========================================================
  // Acceso
  // =========================================================
  const loginForm = $('#loginForm');
  const authMsg = $('.form-msg', loginForm);
  const setMode = mode => {
    loginForm.dataset.mode = mode;
    $$('[data-only]', loginForm).forEach(el => { el.hidden = !el.dataset.only.split(' ').includes(mode); });
    loginForm.password.required = mode !== 'reset';
    loginForm.password.autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
    const btn = $('[type=submit]', loginForm); btn.textContent = btn.dataset['label' + mode[0].toUpperCase() + mode.slice(1)];
    $$('.auth__links [data-mode]').forEach(b => { b.hidden = b.dataset.mode === mode; });
    authMsg.textContent = '';
  };
  $$('.auth__links [data-mode]').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
  setMode('login');

  loginForm.addEventListener('submit', async e => {
    e.preventDefault();
    const mode = loginForm.dataset.mode, email = loginForm.email.value.trim(), password = loginForm.password.value;
    const btn = $('[type=submit]', loginForm); btn.disabled = true;
    const say = (t, k = '') => { authMsg.textContent = t; authMsg.dataset.kind = k; };
    const back = location.origin + location.pathname;
    try {
      if (mode === 'login') {
        say('Entrando…');
        const { error } = await db.auth.signInWithPassword({ email, password });
        if (error) throw error;
        say('');
        if (!S.me) await boot();
      } else if (mode === 'signup') {
        if (password.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres.');
        const { error } = await db.auth.signUp({ email, password, options: { emailRedirectTo: back } });
        if (error) throw error;
        say('Listo. Revisa tu correo para confirmar la cuenta y luego entra.', 'ok');
      } else {
        const { error } = await db.auth.resetPasswordForEmail(email, { redirectTo: back });
        if (error) throw error;
        say('Te enviamos un enlace para cambiar tu contraseña.', 'ok');
      }
    } catch (err) {
      say(/Invalid login/i.test(err.message) ? 'Correo o contraseña incorrectos.' : /confirm/i.test(err.message) ? 'Primero confirma tu correo (revisa tu bandeja).' : err.message, 'error');
    } finally { btn.disabled = false; }
  });

  const newPassword = () => {
    const { el, close } = sheet('Nueva contraseña', `<form><label class="field"><span>Contraseña nueva</span><input name="p" type="password" minlength="8" required autocomplete="new-password"></label><button class="btn btn--block">Guardar</button></form>`);
    $('form', el).addEventListener('submit', async e => {
      e.preventDefault();
      const { error } = await db.auth.updateUser({ password: e.target.p.value });
      if (error) return fail(error);
      close(); toast('Contraseña actualizada');
    });
  };

  $$('[data-action=logout]').forEach(b => b.addEventListener('click', async () => {
    await db.auth.signOut(); S.me = null; pendPrev = null; main.innerHTML = ''; document.body.classList.remove('is-admin'); show('auth');
  }));

  let booting = false;
  async function boot() {
    if (booting) return; booting = true;
    try {
      const { data: { session } } = await db.auth.getSession();
      if (!session) { show('auth'); return; }
      const { data: me, error } = await db.rpc('mi_empleado');
      if (error) throw error;
      if (!me || !me.id) { $('.pending-email').textContent = session.user.email; show('pending'); return; }
      S.me = me; S.isAdmin = me.rol === 'admin';
      const meta = session.user.user_metadata || {};
      S.guias = new Set(Array.isArray(meta.guias) ? meta.guias : []); S.guiasOff = !!meta.guias_off;
      if (meta.apariencia && typeof meta.apariencia === 'object') window.Apariencia.guardar(meta.apariencia);
      document.body.classList.toggle('is-admin', S.isAdmin);
      $('.me-name').textContent = me.nombre;
      $('.topbar__avatar').textContent = me.nombre.trim()[0].toUpperCase();
      $('.me-role').textContent = S.isAdmin ? 'Administrador' : 'Empleado';
      await loadCatalogs();
      show('app');
      vigilarCitas(); clearInterval(S.vigia); S.vigia = setInterval(vigilarCitas, 45000);
      aplicarMenu();
      go(location.hash.length > 1 ? location.hash.slice(1) : menuPrefs().inicio);
    } catch (err) { fail(err); show('auth'); }
    finally { booting = false; }
  }
  // ---------- Guías paso a paso (salen solas una vez por sección; el botón "Cómo funciona" las repite) ----------
  const MENU = v => [`.topnav [data-view="${v}"]`, `.tabs [data-view="${v}"]`];
  const TOURS = {
    placas: [
      { el: '#enLocal', t: 'Autos en el local', d: 'Cada auto registrado aparece aquí hasta que se entrega. Al entregarlo, revisa con el cliente las fotos de cómo llegó.' },
      { el: '#plQ', t: 'Buscar por placa', d: 'Escribe una placa (o parte) y verás cada visita: fotos, daños, quién lo recibió, lo lavó y lo entregó.' },
    ],
    notas: [
      { el: '#notaF', t: 'Notas del equipo', d: 'Escribe pendientes, avisos o encargos. Por defecto las ve todo el equipo; marca “Solo para mí” si es personal.' },
      { el: '#notasQ', t: 'Buscar', d: 'Encuentra cualquier nota escribiendo una palabra.' },
      { el: ['#notasGrid', '#notaF'], t: 'Fijar y marcar hecha', d: 'Las fijadas salen arriba y también en el Resumen. Cuando algo ya se hizo, márcalo como hecho.' },
    ],
    hoy: [
      { t: '¡Bienvenido al sistema de 825 AutoSpa!', d: 'Te enseño en un minuto cómo se usa. Cada sección tiene su propia guía que sale solo la primera vez. Puedes saltarla cuando quieras.' },
      { el: ['.qa-btn', '.fab'], t: 'Acciones rápidas', d: 'Con “+” recibes o entregas un auto, apartas una cita, vendes o anotas un cliente desde cualquier pantalla.' },
      { el: ['.gnav', '.tabs'], t: 'El menú', d: 'Arriba eliges el área (día a día, clientes, equipo, negocio, configuración) y a la izquierda sus secciones. En el celular, lo demás está en “Más”.' },
      { el: '.dash__bal', t: 'Lo que llevas hoy', d: 'El dinero del día comparado con ayer y separado por forma de pago. Desde aquí también registras un lavado o vendes un producto.' },
      { el: '.dash__st', t: 'Tarjetas rápidas', d: 'Toca cualquier tarjeta para ir directo: autos lavados, productos vendidos, citas por atender y clientes a los que toca recordar.' },
      { el: '.dash__cit', t: 'Citas de hoy', d: 'Las citas del día con botones para avisar por WhatsApp, confirmar o marcar que ya se atendieron.' },
      { el: MENU('citas'), t: 'Citas desde la página', d: 'Cuando un cliente agenda en la página web, aquí aparece un número y suena un aviso. Tenlo abierto para no perderte ninguna.' },
      { el: '.tour-help', t: '¿Dudas?', d: 'Este botón repite la guía de la sección en la que estés.' },
    ],
    registrar: [
      { el: '#lavForm [name="placas"]', t: 'Las placas', d: 'Son opcionales, pero conviene anotarlas: así queda el historial del auto. Si ya vino antes, verás su historial y sus datos se llenan solos.' },
      { el: '#lavForm .llegada', t: 'Así llegó el auto', d: 'Toma fotos de los 4 lados y marca los golpes o rayones que ya traía. Sirven de prueba si hay un reclamo.' },
      { el: '#lavForm [data-chips="tipo_vehiculo"]', t: 'Tipo de vehículo', d: 'Elige el tipo de vehículo.' },
      { el: '#lavForm [name="servicio_id"]', t: 'Servicio y cobro', d: 'Elige el servicio; el precio se llena solo y lo puedes cambiar si cobraste otra cantidad.' },
      { el: '#lavForm [name="empleado_id"]', t: '¿Quién lo lavó?', d: 'Así cada quien ve lo que hizo en el día y salen los reportes por empleado.' },
      { el: '#lavForm [name="recordar"]', t: 'Recordatorio', d: 'Si anotas el teléfono, el sistema te avisa cuándo mandarle WhatsApp para su próximo lavado.' },
      { el: '#lavForm [type="submit"]', t: 'Guardar', d: 'Al guardar se suma a los ingresos del día y a la caja.' },
    ],
    citas: [
      { el: '#penList', t: 'Por confirmar', d: 'Las citas nuevas que agendaron en la página. Toca "Confirmar" y se abre WhatsApp con el mensaje listo para el cliente.' },
      { el: '.datebar', t: 'Elige el día', d: 'Muévete entre días con las flechas o el calendario. "Hoy" te regresa al día de hoy.' },
      { el: ['#citasList', '.datebar + .card'], t: 'Agenda del día', d: 'Cuando llegue el cliente toca "Atender" para registrar el lavado. Si no llegó, márcalo como "No vino".' },
      { el: '#nuevaCita', t: 'Cita por teléfono', d: 'Si alguien te pide una cita por llamada o en persona, anótala aquí.' },
    ],
    ventas: [
      { el: '#vf', t: 'Vender productos', d: 'Aromatizantes, microfibras y lo que vendas aparte del lavado. Elige el producto y la cantidad.' },
      { el: '#vt', t: 'Total', d: 'Se calcula solo. Al guardar se descuenta del inventario y se suma a la caja.' },
    ],
    clientes: [
      { el: '.tiles', t: 'Tus clientes', d: 'Cuántos clientes tienes anotados, a cuántos toca recordar y la calificación que te dejan.' },
      { el: '.main .card', t: 'Toca recordar', d: '"Enviar recordatorio" abre WhatsApp con el mensaje listo; solo dale enviar. Así regresan a lavar su auto.' },
      { el: '#nuevoRec', t: 'Anotar cliente', d: 'También se anotan solos cuando escanean el QR de la lona o cuando registras un lavado con teléfono.' },
    ],
    historial: [
      { el: '#hf', t: 'Buscar lavados', d: 'Filtra por fechas, empleado o servicio. Toca una placa para ver todo el historial de ese auto.' },
      { el: '#csv', t: 'Descargar', d: 'Baja la lista en un archivo que se abre en Excel.' },
    ],
    inventario: [
      { el: '.main .seg', t: 'Productos e insumos', d: 'Productos: lo que vendes. Insumos: lo que gastas al lavar (shampoo, cera, espuma).' },
      { el: '#nuevo', t: 'Agregar', d: 'Da de alta un producto o insumo con su precio y la cantidad mínima.' },
      { el: '.main .list', t: 'Existencias', d: 'Cuando algo baja del mínimo se marca para que lo vuelvas a comprar.' },
    ],
    caja: [
      { el: '.datebar', t: 'Caja del día', d: 'Elige el día que quieres revisar.' },
      { el: '.main .tiles', t: 'Lo que entró', d: 'Lavados, ventas y gastos del día, separados por forma de pago.' },
      { el: '#nuevoGasto', t: 'Gastos', d: 'Anota lo que se pagó con dinero de la caja: jabón, garrafones, comida, etc.' },
      { el: '#corte', t: 'Corte de caja', d: 'Al cerrar, cuenta el efectivo y escríbelo. El sistema te dice cuánto debería haber y si sobra o falta.' },
    ],
    reportes: [
      { el: '.main .seg', t: 'Periodo', d: 'Elige la semana, el mes o las fechas que quieras revisar.' },
      { el: '.main .tiles', t: 'Resumen', d: 'Ingresos, autos lavados, ventas, gastos y lo que queda libre.' },
      { el: '#chart', t: 'Gráfica', d: 'Cómo se movieron los ingresos día por día. Puedes verla como tabla.' },
      { el: '#rcsv', t: 'Descargar', d: 'Baja el reporte para abrirlo en Excel.' },
    ],
    empleados: [
      { el: '#nuevoEmp', t: 'Empleados', d: 'Da de alta a tu equipo. Cada uno entra con su propio correo y solo ve lo que le toca.' },
    ],
    horarios: [
      { el: '.main .view-head', t: 'Horarios', d: 'Los turnos de cada día. Toca un día para cambiarlo.' },
    ],
    asistencia: [
      { el: '#asisHoy', t: 'Quién llegó', d: 'Entrada, salida, horas trabajadas y si llegó a tiempo según su horario.' },
      { el: '.main .seg', t: 'Resumen', d: 'Días, horas, retardos y faltas de cada empleado por semana o mes. Sirve para pagar la nómina.' },
      { el: '#cfgChec', t: 'Cómo checan', d: 'Guarda la ubicación del autolavado, pon un PIN de 4 números a cada empleado y activa la tablet del local como checador.' },
    ],
    regresar: [
      { el: '.main .tiles', t: 'Que regresen', d: 'El sistema busca solo a los clientes que no han vuelto, usando el teléfono que anotas al registrar cada lavado, las citas y el QR.' },
      { el: '#msgCard', t: 'El mensaje', d: 'Elige “Te extrañamos”, “Promoción” o “Saludo” y cámbialo a tu gusto. El nombre, el auto y los días se llenan solos.' },
      { el: '.main .seg', t: '¿Hace cuánto?', d: 'Elige cuántos días sin venir: 30, 45, 60 o 90.' },
      { el: ['#regList', '.main .card:last-child'], t: 'Invitar', d: 'Toca “Invitar por WhatsApp”, dale enviar, y regresa: el siguiente cliente ya queda listo. Arriba ves cuántos regresaron.' },
    ],
    pagina: [
      { el: '#pubs', t: 'Publicaciones', d: 'Pon promociones, avisos o novedades con foto. Salen en la página principal en cuanto las publicas.' },
      { el: '#nuevaPub', t: 'Publicar', d: 'Escribe un título, un texto y, si quieres, sube una foto y agrega un botón para agendar o escribir por WhatsApp.' },
      { el: '#avisoF', t: 'Aviso destacado', d: 'Una franja corta arriba de todas las páginas, por ejemplo si un día cierras más temprano.' },
      { el: '#horF', t: 'Horario', d: 'Cámbialo aquí y se actualiza solo en toda la página y en las horas para agendar.' },
    ],
    ajustes: [
      { el: '#af', t: 'Citas en línea', d: 'Los días y horas en que los clientes pueden agendar desde la página, y cuántos autos atiendes a la vez.' },
      { el: '#nuevoServ', t: 'Servicios y precios', d: 'Lo que cambies aquí se actualiza también en la página de agendar.' },
    ],
  };
  // Lo visto se guarda en el aparato y en la cuenta (así no se repite en otro celular o si se borra el navegador)
  const local = k => { try { return localStorage.getItem(k) === '1'; } catch (e) { return false; } };
  const tourVisto = v => S.guiasOff || local('guia825:off') || S.guias?.has(v) || local('guia825:' + v);
  const guardarGuias = data => { try { db.auth.updateUser({ data }).catch(() => {}); } catch (e) { /* sin conexión */ } };
  const tourMarcar = v => {
    try { localStorage.setItem('guia825:' + v, '1'); } catch (e) { /* sin memoria */ }
    if (!S.guias) S.guias = new Set();
    if (!S.guias.has(v)) { S.guias.add(v); guardarGuias({ guias: [...S.guias] }); }
  };
  const apagarGuias = () => {
    S.guiasOff = true;
    try { localStorage.setItem('guia825:off', '1'); } catch (e) { /* sin memoria */ }
    guardarGuias({ guias_off: true });
  };
  const visible = el => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const buscar = sel => {
    for (const s of [].concat(sel)) {
      let el = document.querySelector(s);
      if (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) el = el.closest('.field') || el;
      if (visible(el)) return el;
    }
    return null;
  };
  function guia(view, manual) {
    const all = TOURS[view]; if (!all || document.querySelector('.tour')) return;
    const steps = all.filter(s => !s.el || buscar(s.el));
    if (!steps.length) { if (manual) toast('Esta sección no tiene guía'); return; }
    let i = 0;
    const ov = document.createElement('div');
    ov.className = 'tour'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Cómo funciona');
    ov.innerHTML = `<div class="tour__spot"></div><div class="tour__card"><p class="tour__step"></p><h3 class="tour__t"></h3><p class="tour__d"></p>
      <div class="tour__nav"><button type="button" class="tour__skip">Saltar</button><span class="tour__sp"></span>
      <button type="button" class="btn btn--sm btn--glass tour__prev">Atrás</button><button type="button" class="btn btn--sm tour__next">Siguiente</button></div>
      <button type="button" class="tour__off">No volver a mostrar guías</button></div>`;
    document.body.appendChild(ov);
    const spot = $('.tour__spot', ov), card = $('.tour__card', ov);
    const place = () => {
      const s = steps[i], el = s.el && buscar(s.el);
      card.style.removeProperty('top'); card.style.removeProperty('left');
      if (!el) { ov.classList.add('tour--center'); return; }
      ov.classList.remove('tour--center');
      const r = el.getBoundingClientRect(), pad = 6, W = innerWidth, H = innerHeight;
      Object.assign(spot.style, { top: r.top - pad + 'px', left: r.left - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' });
      const cw = card.offsetWidth, ch = card.offsetHeight, m = 12;
      let top = r.bottom + pad + m;
      if (top + ch > H - m) top = r.top - pad - m - ch;
      if (top < m) top = Math.max(m, Math.min(H - ch - m, r.top + 20));
      let left = Math.min(Math.max(m, r.left + r.width / 2 - cw / 2), W - cw - m);
      card.style.top = top + 'px'; card.style.left = left + 'px';
    };
    const show = () => {
      const s = steps[i], el = s.el && buscar(s.el);
      $('.tour__step', ov).textContent = `Paso ${i + 1} de ${steps.length}`;
      $('.tour__t', ov).textContent = s.t; $('.tour__d', ov).textContent = s.d;
      $('.tour__prev', ov).hidden = i === 0;
      $('.tour__next', ov).textContent = i === steps.length - 1 ? 'Entendido' : 'Siguiente';
      if (el) {
        const tb = el.closest('.tabs');
        if (tb && tb.scrollWidth > tb.clientWidth) tb.scrollLeft = el.offsetLeft - tb.clientWidth / 2 + el.offsetWidth / 2;
        const r = el.getBoundingClientRect();
        if (!el.closest('.tabs, .topbar') && (r.top < 80 || r.bottom > innerHeight - 100)) el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      }
      place(); $('.tour__next', ov).focus({ preventScroll: true });
    };
    const close = () => { tourMarcar(view); ov.remove(); removeEventListener('resize', place); removeEventListener('scroll', place, true); document.removeEventListener('keydown', key); };
    const next = () => { if (i < steps.length - 1) { i++; show(); } else close(); };
    const prev = () => { if (i > 0) { i--; show(); } };
    const key = e => { if (e.key === 'Escape') close(); else if (e.key === 'ArrowRight') next(); else if (e.key === 'ArrowLeft') prev(); };
    $('.tour__next', ov).addEventListener('click', next);
    $('.tour__prev', ov).addEventListener('click', prev);
    $('.tour__skip', ov).addEventListener('click', close);
    $('.tour__off', ov).addEventListener('click', () => { apagarGuias(); close(); toast('Listo, ya no saldrán solas. El botón “Cómo funciona” las muestra cuando quieras.'); });
    tourMarcar(view);
    addEventListener('resize', place); addEventListener('scroll', place, true); document.addEventListener('keydown', key);
    show();
  }
  const guiaAuto = view => { if (!tourVisto(view) && !document.querySelector('.sheet')) setTimeout(() => guia(view), 350); };
  $$('[data-action="guia"]').forEach(b => b.addEventListener('click', () => guia(S.view, true)));

  // ---------- Aviso de citas nuevas de la página ----------
  let pendPrev = null;
  const beep = () => { try {
    const a = new (window.AudioContext || window.webkitAudioContext)(), t = a.currentTime;
    [880, 1320].forEach((f, i) => { const o = a.createOscillator(), g = a.createGain(); o.frequency.value = f; o.connect(g); g.connect(a.destination);
      g.gain.setValueAtTime(0.0001, t + i * .18); g.gain.exponentialRampToValueAtTime(0.2, t + i * .18 + .02); g.gain.exponentialRampToValueAtTime(0.0001, t + i * .18 + .16);
      o.start(t + i * .18); o.stop(t + i * .18 + .17); });
  } catch (e) { /* sin sonido */ } };
  async function vigilarCitas() {
    if (!S.me) return;   // también avisa con la pestaña en segundo plano
    const { data, error } = await db.from('citas').select('id,cliente_nombre,fecha,hora').eq('estado', 'pendiente').gte('fecha', ymd()).limit(200);
    if (error) return;
    const n = data.length;
    $$('[data-view="citas"]').forEach(b => { b.dataset.badge = n ? String(n) : ''; });
    document.title = (n ? `(${n}) ` : '') + 'Sistema | 825AutoSpa';
    const nueva = pendPrev && data.find(c => !pendPrev.has(c.id));
    pendPrev = new Set(data.map(c => c.id));
    if (nueva) {
      toast(`📅 Nueva cita: ${nueva.cliente_nombre} · ${fmtDay(nueva.fecha)} ${fmtTime(nueva.hora)}`); beep();
      if (['hoy', 'citas'].includes(S.view) && !document.querySelector('.sheet, .tour')) go(S.view, S.arg);
    }
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) vigilarCitas(); });

  async function loadCatalogs() {
    const [s, e, a] = await Promise.all([
      db.from('servicios').select('*').order('orden'),
      db.from('empleados').select('*').order('nombre'),
      db.from('ajustes').select('*').eq('id', 1).maybeSingle(),
    ]);
    if (s.error) throw s.error; if (e.error) throw e.error;
    S.servicios = s.data; S.empleados = e.data; if (a.data) S.ajustes = a.data;
  }
  // Horario para los mensajes de WhatsApp: siempre el que está guardado en Ajustes / Mi página
  const textoHorario = () => {
    const a = S.ajustes; if (!a) return '';
    const h = t => { const [x, m] = t.split(':'); return `${Number(x)}:${m}`; };
    const sem = [1, 2, 3, 4, 5, 6].filter(d => a.dias_abierto.includes(d)), seguidos = sem.every((d, i) => !i || d === sem[i - 1] + 1);
    const quien = sem.length > 1 && seguidos ? `${DIAS[sem[0]]} a ${DIAS[sem[sem.length - 1]].toLowerCase()}` : sem.map(d => DIAS[d]).join(', ');
    return ' ' + [sem.length && `${quien} ${h(a.hora_apertura)} a ${h(a.hora_cierre)}`, a.dias_abierto.includes(0) && `Domingo ${h(a.hora_apertura)} a ${h(a.cierre_domingo)}`].filter(Boolean).join('. ') + '.';
  };
  // Copia del sistema en el celular (abre rápido y sin internet); ver sw.js
  if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));

  // Ojo: dentro de este aviso no se puede llamar a Supabase directo (se traba la sesión);
  // por eso se manda con setTimeout, para que corra cuando el aviso ya terminó.
  db.auth.onAuthStateChange((ev) => {
    setTimeout(() => {
      if (ev === 'PASSWORD_RECOVERY') { boot().then(newPassword); return; }
      if (ev === 'SIGNED_IN' && !S.me) boot();
      if (ev === 'SIGNED_OUT') { S.me = null; show('auth'); }
    }, 0);
  });

  // =========================================================
  // Navegación
  // =========================================================
  const VIEWS = {};
  const VIEJA = new Error('Vista anterior');
  const ADMIN_ONLY = ['reportes', 'empleados', 'ajustes', 'caja', 'pagina'];
  function go(view, arg) {
    if (!VIEWS[view] || (ADMIN_ONLY.includes(view) && !S.isAdmin)) view = 'hoy';
    S.view = view; S.arg = arg;
    if (location.hash !== '#' + view) history.replaceState(null, '', '#' + view);
    $$('.tabs [data-view], .topnav [data-view]').forEach(b => b.classList.toggle('is-active', b.dataset.view === view));
    marcarArea(view);
    // Contenedor nuevo en cada vista: así no se acumulan los eventos de vistas anteriores
    // Si la vista anterior todavía estaba cargando, se detiene al querer pintar (no se encima en la nueva)
    Object.defineProperty(main, 'innerHTML', { set() { throw VIEJA; } });
    const fresh = main.cloneNode(false); main.replaceWith(fresh); main = fresh;
    main.innerHTML = '<div class="skel" aria-label="Cargando…" role="status"><i></i><i></i><i></i><i></i></div>';
    window.scrollTo(0, 0);
    VIEWS[view](arg, fresh).then(() => {
      if (fresh !== main) return;
      countUp(main);
      if (S.despues) { const d = S.despues; S.despues = null; $(d, main)?.click(); } else guiaAuto(view);
    }).catch(err => {
      if (fresh !== main || err === VIEJA) return;
      fail(err); S.despues = null;
      fresh.innerHTML = '<section class="card"><p class="empty">No se pudo cargar esta sección.</p><button type="button" class="btn btn--block">Reintentar</button></section>';
      $('button', fresh).addEventListener('click', () => go(view, arg));
    });
  }
  $$('.tabs [data-view], .topnav [data-view]').forEach(b => b.addEventListener('click', () => go(b.dataset.view)));
  // Áreas arriba (como el diseño de referencia): cada una abre su primera sección
  const grupos = $$('.tabs .tabs__group');
  $('.gnav').innerHTML = grupos.map((g, i) => `<button type="button" data-area="${i}"${g.hasAttribute('data-admin') ? ' data-admin' : ''}>${esc($('.tabs__title', g).textContent)}</button>`).join('');
  $$('.gnav [data-area]').forEach(b => b.addEventListener('click', () => {
    const v = $$('[data-view]', grupos[Number(b.dataset.area)]).find(x => (!x.hasAttribute('data-admin') || S.isAdmin) && !x.classList.contains('is-oculta'));
    if (v) go(v.dataset.view);
  }));
  const gthumb = document.createElement('span');
  gthumb.className = 'gnav__thumb'; gthumb.setAttribute('aria-hidden', 'true');
  $('.gnav').prepend(gthumb); $('.gnav').classList.add('has-thumb');
  const moverGnav = instant => {
    const b = $('.gnav .is-active');
    if (!b || !b.offsetWidth) { gthumb.style.opacity = '0'; return; }
    gthumb.classList.toggle('is-instant', !!instant || gthumb.style.opacity !== '1');
    gthumb.style.opacity = '1'; gthumb.style.width = b.offsetWidth + 'px'; gthumb.style.transform = `translateX(${b.offsetLeft - 5}px)`;
  };
  let gnavT; addEventListener('resize', () => { clearTimeout(gnavT); gnavT = setTimeout(() => moverGnav(true), 120); });
  function marcarArea(view) {
    const g = $(`.tabs [data-view="${view}"]`)?.closest('.tabs__group');
    const cambio = g && !g.classList.contains('is-current');
    grupos.forEach((x, i) => { x.classList.toggle('is-current', x === g); $(`.gnav [data-area="${i}"]`)?.classList.toggle('is-active', x === g); });
    if (cambio) $('.tabs').classList.remove('is-swap'), void $('.tabs').offsetWidth, $('.tabs').classList.add('is-swap');
    moverGnav(false);
  }
  $('[data-bell]').addEventListener('click', () => go('citas'));

  // ---------- Menú personalizado (cada quien: qué ver, orden, barra del celular e inicio) ----------
  const CORTO = { hoy: 'Hoy', registrar: 'Registrar', citas: 'Citas', placas: 'Placas', ventas: 'Vender', notas: 'Notas', clientes: 'Clientes', regresar: 'Regresen',
    asistencia: 'Asistencia', horarios: 'Horarios', empleados: 'Equipo', caja: 'Caja', inventario: 'Inventario', historial: 'Historial', reportes: 'Reportes', pagina: 'Mi página', ajustes: 'Ajustes' };
  const BARRA_DEF = ['hoy', 'registrar', 'citas', 'clientes'];
  const MAX_BARRA = 4;
  $$('.tabs [data-view]').forEach(b => { if (!$('.tab__s', b)) b.insertAdjacentHTML('beforeend', `<span class="tab__s">${CORTO[b.dataset.view] || $('.tab__l', b).textContent}</span>`); });
  const ORIGINAL = grupos.map(g => $$('[data-view]', g).map(b => b.dataset.view));
  const permitido = v => !ADMIN_ONLY.includes(v) || S.isAdmin;
  const nombreDe = v => $(`.tabs [data-view="${v}"] .tab__l`)?.textContent || v;
  function menuPrefs() {
    const m = window.Apariencia.get().menu || {};
    return {
      inicio: VIEWS[m.inicio] && permitido(m.inicio) ? m.inicio : 'hoy',
      ocultas: Array.isArray(m.ocultas) ? m.ocultas.filter(v => v !== 'hoy') : [],
      orden: m.orden && typeof m.orden === 'object' ? m.orden : {},
      barra: Array.isArray(m.barra) && m.barra.length ? m.barra.slice(0, MAX_BARRA) : BARRA_DEF,
    };
  }
  function aplicarMenu() {
    const m = menuPrefs();
    grupos.forEach((g, i) => {
      const orden = Array.isArray(m.orden[i]) ? m.orden[i] : [];
      const pos = v => { const k = orden.indexOf(v); return k < 0 ? 100 + ORIGINAL[i].indexOf(v) : k; };
      const bs = $$('[data-view]', g).sort((a, b) => pos(a.dataset.view) - pos(b.dataset.view));
      bs.forEach(b => { g.appendChild(b); b.classList.toggle('is-oculta', m.ocultas.includes(b.dataset.view)); });
      const vacia = !bs.some(b => !b.classList.contains('is-oculta') && permitido(b.dataset.view));
      g.classList.toggle('is-vacia', vacia);
      const gb = $(`.gnav [data-area="${i}"]`); if (gb) gb.hidden = vacia;
    });
    // Barra del celular: las elegidas, en su orden
    const barra = m.barra.filter(v => permitido(v) && !m.ocultas.includes(v));
    if (!barra.length) barra.push('hoy');
    $$('.tabs [data-view]').forEach(b => {
      const k = barra.indexOf(b.dataset.view);
      b.toggleAttribute('data-main', k >= 0); b.style.order = k >= 0 ? String(k) : '';
    });
    if (S.view) marcarArea(S.view);
  }
  const guardarMenu = menu => { guardarApariencia({ ...window.Apariencia.get(), menu }); aplicarMenu(); };

  const editarMenu = () => {
    const { el } = sheet('Personalizar menú', '<div class="menued"></div>');
    const box = $('.menued', el);
    const pintar = () => {
      const m = menuPrefs();
      const vistas = grupos.map((g, i) => $$('[data-view]', g).map(b => b.dataset.view).filter(permitido));
      box.innerHTML = `
        <label class="field"><span>Al entrar, empezar en</span><select name="inicio">${vistas.flat().filter(v => !m.ocultas.includes(v)).map(v => `<option value="${v}" ${v === m.inicio ? 'selected' : ''}>${esc(nombreDe(v))}</option>`).join('')}</select></label>
        <p class="muted menued__help">Apaga las secciones que no usas, cambia su orden con las flechas y marca con <b>★</b> hasta ${MAX_BARRA} para la barra de abajo del celular.</p>
        ${vistas.map((vs, i) => vs.length ? `<p class="apar__t">${esc($('.tabs__title', grupos[i]).textContent)}</p>
          <ul class="menued__list" data-g="${i}">${vs.map((v, k) => { const oculta = m.ocultas.includes(v), estrella = m.barra.includes(v);
            return `<li class="menued__item ${oculta ? 'is-off' : ''}" data-v="${v}">
              <span class="menued__ic" aria-hidden="true">${$(`.tabs [data-view="${v}"] svg`).outerHTML}</span>
              <span class="menued__name">${esc(nombreDe(v))}</span>
              <button type="button" class="menued__star" data-act="star" aria-pressed="${estrella}" aria-label="${estrella ? 'Quitar de' : 'Poner en'} la barra del celular: ${esc(nombreDe(v))}" ${oculta ? 'disabled' : ''}>★</button>
              <button type="button" class="menued__mv" data-act="up" aria-label="Subir ${esc(nombreDe(v))}" ${k === 0 ? 'disabled' : ''}>↑</button>
              <button type="button" class="menued__mv" data-act="down" aria-label="Bajar ${esc(nombreDe(v))}" ${k === vs.length - 1 ? 'disabled' : ''}>↓</button>
              <label class="switch" title="${v === 'hoy' ? 'El Resumen siempre se muestra' : 'Mostrar en el menú'}"><input type="checkbox" data-act="ver" ${oculta ? '' : 'checked'} ${v === 'hoy' ? 'disabled' : ''} aria-label="Mostrar ${esc(nombreDe(v))}"><i></i></label>
            </li>`; }).join('')}</ul>` : '').join('')}
        <button type="button" class="btn btn--glass btn--block" data-reset style="margin-top:16px">Volver al menú original</button>`;
    };
    box.addEventListener('change', e => {
      const m = menuPrefs();
      if (e.target.name === 'inicio') { guardarMenu({ ...m, inicio: e.target.value }); toast(`Al entrar empezarás en ${nombreDe(e.target.value)}`); return; }
      if (e.target.dataset.act === 'ver') {
        const v = e.target.closest('[data-v]').dataset.v;
        const ocultas = e.target.checked ? m.ocultas.filter(x => x !== v) : [...m.ocultas, v];
        const barra = m.barra.filter(x => !ocultas.includes(x));
        guardarMenu({ ...m, ocultas, barra: barra.length ? barra : ['hoy'], inicio: ocultas.includes(m.inicio) ? 'hoy' : m.inicio });
        pintar();
      }
    });
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-act]'); if (!b || b.dataset.act === 'ver') { if (e.target.closest('[data-reset]')) { guardarMenu({}); pintar(); toast('Menú como al principio'); } return; }
      const m = menuPrefs(), li = b.closest('[data-v]'), v = li.dataset.v;
      if (b.dataset.act === 'star') {
        let barra = [...m.barra];
        if (barra.includes(v)) { if (barra.length === 1) return toast('La barra necesita al menos una sección', 'error'); barra = barra.filter(x => x !== v); }
        else { if (barra.length >= MAX_BARRA) return toast(`Máximo ${MAX_BARRA} en la barra: quita una estrella primero`, 'error'); barra.push(v); }
        guardarMenu({ ...m, barra });
      } else {
        const i = Number(li.closest('[data-g]').dataset.g);
        const lista = $$('[data-view]', grupos[i]).map(x => x.dataset.view);
        const k = lista.indexOf(v), j = b.dataset.act === 'up' ? k - 1 : k + 1;
        if (j < 0 || j >= lista.length) return;
        [lista[k], lista[j]] = [lista[j], lista[k]];
        guardarMenu({ ...m, orden: { ...m.orden, [i]: lista } });
      }
      pintar();
      $(`[data-v="${v}"] [data-act="${b.dataset.act}"]`, box)?.focus();
    });
    pintar();
  };
  document.addEventListener('click', e => { if (e.target.closest('[data-action="menu"]')) { $('.sheet')?.remove(); editarMenu(); } });

  // ---------- Acciones rápidas ("+ Nuevo") ----------
  const accionesRapidas = () => {
    const acc = [
      ['recibir', '🚗', 'Recibir auto', 'Placas, fotos y cobro'],
      ['entregar', '✅', 'Entregar auto', 'Revisa cómo llegó'],
      ['cita', '📅', 'Nueva cita', 'Apartar un horario'],
      ['vender', '🛍️', 'Vender producto', 'Aromatizantes y más'],
      ['cliente', '👤', 'Anotar cliente', 'Para recordarle su lavado'],
      ['nota', '📝', 'Nueva nota', 'Un pendiente o aviso para el equipo'],
      ...(S.isAdmin ? [['gasto', '💸', 'Anotar gasto', 'Lo que salió de la caja'], ['atrasado', '📒', 'Día atrasado', 'Pasar lo de la libreta']] : []),
    ];
    const { el, close } = sheet('¿Qué quieres hacer?', `<div class="qa">${acc.map(([k, ic, t, d]) => `<button type="button" class="qa__btn" data-qa="${k}"><i aria-hidden="true">${ic}</i><b>${t}</b><small>${d}</small></button>`).join('')}</div><div class="qa__local" hidden></div>`);
    const ir = (view, despues) => { close(); S.despues = despues || null; go(view); };
    el.addEventListener('click', async e => {
      const b = e.target.closest('[data-qa]'); if (!b) return;
      const k = b.dataset.qa;
      if (k === 'recibir') return ir('registrar');
      if (k === 'cita') return ir('citas', '#nuevaCita');
      if (k === 'vender') return ir('ventas');
      if (k === 'cliente') return ir('clientes', '#nuevoRec');
      if (k === 'nota') return ir('notas', '#notaFoco');
      if (k === 'gasto') return ir('caja', '#nuevoGasto');
      if (k === 'atrasado') { close(); return capturarDia(); }
      // Entregar: si hay uno, directo; si hay varios, se elige la placa
      b.disabled = true;
      const { data, error } = await db.rpc('autos_en_local');
      b.disabled = false;
      if (error) return fail(faltaPlacasSql(error) ? new Error(SQL_PLACAS) : error);
      const listo = () => { if (['hoy', 'placas'].includes(S.view)) go(S.view, S.arg); };
      if (!data.length) return toast('No hay autos esperando en el local');
      if (data.length === 1) { close(); return entregar(data[0], listo); }
      const box = $('.qa__local', el); box.hidden = false;
      box.innerHTML = `<p class="apar__t">¿Cuál se entrega?</p><div class="qa__autos">${data.map(l => `<button type="button" class="qa__auto" data-id="${l.id}"><span class="placa">${esc(l.placas || '—')}</span><small>${esc(l.vehiculo || TIPOS[l.tipo_vehiculo] || '')} · llegó ${horaCorta(l.fecha)}</small></button>`).join('')}</div>`;
      box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      box.onclick = ev => { const a = ev.target.closest('[data-id]'); if (!a) return; close(); entregar(data.find(x => x.id === Number(a.dataset.id)), listo); };
    });
  };
  $$('[data-action="rapido"]').forEach(b => b.addEventListener('click', accionesRapidas));
  $('[data-action="buscar"]').addEventListener('click', () => { S.enfocarBusqueda = true; go('placas'); });
  $$('[data-go-view]').forEach(b => b.addEventListener('click', () => go(b.dataset.goView)));
  // En computadora el riel solo muestra íconos: el nombre sale al pasar el mouse
  $$('.tabs [data-view]').forEach(b => { b.title = $('.tab__l', b)?.textContent.trim() || ''; });
  // Apariencia: color, modo, tamaño de letra y fondo (se guarda en el aparato y en la cuenta)
  let aparT;
  const guardarApariencia = p => {
    window.Apariencia.guardar(p);
    clearTimeout(aparT);
    aparT = setTimeout(() => { if (S.me) { try { db.auth.updateUser({ data: { apariencia: window.Apariencia.get() } }).catch(() => {}); } catch (e) { /* sin conexión */ } } }, 800);
  };
  $$('[data-action="apariencia"]').forEach(b => b.addEventListener('click', () => {
    const PAL = window.Paleta825.P;
    const segs = (k, ops) => `<div class="seg" role="group" data-k="${k}">${Object.entries(ops).map(([v, t]) => `<button type="button" data-v="${v}">${t}</button>`).join('')}</div>`;
    const { el } = sheet('Apariencia', `<div class="apar">
      <p class="apar__t">Color</p>
      <div class="swatches">${Object.entries(PAL).map(([k, p]) => `<button type="button" class="sw" data-c="${k}" aria-label="${p.n}" title="${p.n}"></button>`).join('')}</div>
      <p class="sw__name"></p>
      <p class="apar__t">Modo</p>${segs('modo', { claro: 'Claro', oscuro: 'Oscuro', auto: 'Automático' })}
      <p class="apar__t">Tamaño del texto</p>${segs('texto', { chico: 'Chico', normal: 'Normal', grande: 'Grande' })}
      <p class="apar__t">Fondo</p>${segs('fondo', { liso: 'Liso', color: 'Con color', vidrio: 'Vidrio' })}
      <p class="apar__t">Sonidos</p>${segs('sonido', { si: 'Activados', no: 'Silencio' })}
      <p class="apar__t">Menú</p>
      <button type="button" class="btn btn--glass btn--block" data-action="menu">☰ Personalizar menú: secciones, orden e inicio</button>
      <div class="apar__prev"><button type="button" class="btn btn--sm">Así se ven</button><button type="button" class="btn btn--sm btn--glass">los botones</button></div>
      <button type="button" class="btn btn--glass btn--block" data-reset style="margin-top:12px">Volver a como venía</button>
      <p class="muted" style="font-size:.78rem;margin:10px 0 0">Se guarda en tu cuenta: cada quien tiene la suya.</p></div>`);
    const pintar = () => {
      const p = window.Apariencia.get(), dark = document.documentElement.dataset.theme === 'dark';
      $$('.sw', el).forEach(b => { const c = PAL[b.dataset.c]; b.style.setProperty('--c', dark ? c.d : c.c); b.style.setProperty('--on', dark ? (c.od || c.on) : c.on); b.setAttribute('aria-pressed', String(b.dataset.c === p.color)); });
      $('.sw__name', el).textContent = PAL[p.color].n;
      $$('[data-k]', el).forEach(g => $$('button', g).forEach(b => b.setAttribute('aria-pressed', String(p[g.dataset.k] === b.dataset.v))));
    };
    el.addEventListener('click', e => {
      const sw = e.target.closest('.sw'), sb = e.target.closest('[data-k] button');
      if (sw) guardarApariencia({ ...window.Apariencia.get(), color: sw.dataset.c });
      else if (sb) guardarApariencia({ ...window.Apariencia.get(), [sb.closest('[data-k]').dataset.k]: sb.dataset.v });
      else if (e.target.closest('[data-reset]')) guardarApariencia({ ...window.Apariencia.DEF });
      else return;
      pintar();
    });
    pintar();
  }));
  // Celular: "Más" abre todas las secciones agrupadas
  $$('[data-action="mas"]').forEach(b => b.addEventListener('click', () => {
    const grupos = $$('.tabs .tabs__group').filter(g => getComputedStyle(g).display !== 'none' || !g.hasAttribute('data-admin') || S.isAdmin);
    const { el, close } = sheet('Secciones', `<div class="mas">${grupos.map(g => {
      const bs = $$('[data-view]', g).filter(x => (!x.hasAttribute('data-admin') || S.isAdmin) && !x.classList.contains('is-oculta'));
      return bs.length ? `<p class="tabs__title">${esc($('.tabs__title', g).textContent)}</p><div class="mas__grid">${bs.map(x => `<button type="button" class="mas__btn ${x.dataset.view === S.view ? 'is-active' : ''}" data-v="${x.dataset.view}">${$('svg', x).outerHTML}<span>${esc($('.tab__l', x).textContent)}</span></button>`).join('')}</div>` : '';
    }).join('')}</div>`);
    el.addEventListener('click', e => { const x = e.target.closest('[data-v]'); if (x) { close(); go(x.dataset.v); } });
  }));
  addEventListener('hashchange', () => { if (S.me && location.hash.slice(1) !== S.view) go(location.hash.slice(1)); });

  // =========================================================
  // Citas (bloque reutilizable)
  // =========================================================
  const citaItem = c => {
    const acts = [];
    if (c.estado === 'pendiente') acts.push(['confirmar', 'Confirmar']);
    if (['pendiente', 'confirmada'].includes(c.estado)) acts.push(['atender', 'Atender'], ['no_vino', 'No vino'], ['cancelar', 'Cancelar']);
    if (['cancelada', 'no_vino'].includes(c.estado) && c.fecha >= ymd()) acts.push(['reactivar', 'Reactivar']);
    return `<li class="item" data-cita="${c.id}">
      <span class="item__time">${c._conFecha ? `<small class="muted" style="display:block;font-size:.72rem;font-weight:600">${fmtDay(c.fecha)}</small>` : ''}${fmtTime(c.hora)}</span>
      <div class="item__main"><strong>${esc(c.cliente_nombre)}</strong>
        <small>${esc(c.servicios?.nombre || servName(c.servicio_id))} · ${esc(TIPOS[c.tipo_vehiculo] || '')}${c.vehiculo ? ' · ' + esc(c.vehiculo) : ''}</small>
        ${c.notas ? `<small>“${esc(c.notas)}”</small>` : ''}</div>
      <div class="item__side"><span class="badge badge--${c.estado}">${ESTADOS[c.estado]}</span>${c.origen === 'web' ? '<br><span class="badge badge--web">Web</span>' : ''}</div>
      <div class="item__actions">
        <a class="btn btn--sm btn--glass" href="https://wa.me/${telMx(c.cliente_telefono)}" target="_blank" rel="noopener">WhatsApp</a>
        <a class="btn btn--sm btn--glass" href="tel:${esc(c.cliente_telefono)}">Llamar</a>
        ${acts.map(([a, l]) => `<button type="button" class="btn btn--sm ${a === 'cancelar' || a === 'no_vino' ? 'btn--danger' : ''}" data-act="${a}">${l}</button>`).join('')}
      </div></li>`;
  };
  const wireCitas = (listEl, list, refresh) => listEl.addEventListener('click', async e => {
    const btn = e.target.closest('[data-act]'); if (!btn) return;
    const id = Number(btn.closest('[data-cita]').dataset.cita);
    const c = list.find(x => x.id === id); if (!c) return;
    const act = btn.dataset.act;
    if (act === 'atender') { go('registrar', { cita: c }); return; }
    const estado = { confirmar: 'confirmada', no_vino: 'no_vino', cancelar: 'cancelada', reactivar: 'confirmada' }[act];
    const run = async () => {
      const { error } = await db.from('citas').update({ estado }).eq('id', id);
      if (error) return fail(error);
      if (act === 'confirmar') {
        const txt = `Hola ${c.cliente_nombre}, te confirmamos tu cita en 825 AutoSpa el ${fmtDay(c.fecha)} a las ${fmtTime(c.hora)}. Te esperamos en Av. Cholula #19, Sanctorum.`;
        window.open(`https://wa.me/${telMx(c.cliente_telefono)}?text=${encodeURIComponent(txt)}`, '_blank', 'noopener');
      }
      toast(ESTADOS[estado]); refresh();
    };
    ['confirmar', 'reactivar'].includes(act) ? run() : confirmTwice(btn, run);
  });

  // =========================================================
  // HOY
  // =========================================================
  VIEWS.hoy = async (_arg, main) => {
    const hoy = ymd(), ayer = addDays(hoy, -1), d7 = addDays(hoy, -6);
    const [y, m] = hoy.split('-').map(Number);
    const mesIni = `${y}-${String(m).padStart(2, '0')}-01`, mesAntIni = ymd(new Date(y, m - 2, 1, 12));
    const desde = mesAntIni < d7 ? mesAntIni : d7;
    const [ci, la, ho, rec, ve, ga] = await Promise.all([
      db.from('citas').select('*, servicios(nombre)').eq('fecha', hoy).order('hora'),
      todas(() => db.from('lavados').select('id,fecha,monto,forma_pago,servicio_id,tipo_vehiculo,placas,vehiculo,empleado_id').gte('fecha', dayStart(desde)).order('fecha', { ascending: false }).order('id')),
      db.from('horarios').select('*').eq('empleado_id', S.me.id).eq('dia_semana', new Date(hoy + 'T12:00:00').getDay()).maybeSingle(),
      db.from('recordatorios').select('proximo,ultimo_aviso').eq('activo', true).lte('proximo', hoy),
      todas(() => db.from('ventas').select('*, productos(nombre)').gte('fecha', dayStart(desde)).order('fecha', { ascending: false }).order('id')),
      S.isAdmin ? todas(() => db.from('gastos').select('id,fecha,monto').gte('fecha', dayStart(d7)).order('id')) : Promise.resolve({ data: [] }),
    ]);
    for (const r of [ci, la, ve, ga]) if (r.error) throw r.error;   // mejor avisar que mostrar un total incompleto
    const citas = ci.data, L = la.data, V = ve.data || [], G = ga.data || [];
    const dia = iso => ymd(new Date(iso));
    const sum = (rows, k) => rows.reduce((s, r) => s + Number(r[k]), 0);
    const of = (rows, d) => rows.filter(r => dia(r.fecha) === d);
    const lavHoy = of(L, hoy), lavAyer = of(L, ayer), venHoy = of(V, hoy), venAyer = of(V, ayer);
    const ingHoy = sum(lavHoy, 'monto') + sum(venHoy, 'total'), ingAyer = sum(lavAyer, 'monto') + sum(venAyer, 'total');
    const enMes = (rows, k, a, b) => rows.filter(r => { const d = dia(r.fecha); return d >= a && (!b || d < b); }).reduce((s, r) => s + Number(r[k]), 0);
    const mes = enMes(L, 'monto', mesIni) + enMes(V, 'total', mesIni);
    const mesAnt = enMes(L, 'monto', mesAntIni, mesIni) + enMes(V, 'total', mesAntIni, mesIni);
    const activas = citas.filter(c => ['pendiente', 'confirmada'].includes(c.estado));
    const porAvisar = (rec.data || []).filter(tocaAvisar).length;
    const turno = ho.data ? `${fmtTime(ho.data.hora_inicio)} – ${fmtTime(ho.data.hora_fin)}` : 'Descanso';
    const yo = S.isAdmin ? '' : 'Tus ';

    // Insignia verde / roja contra ayer
    const delta = (a, b) => {
      if (!b) return a ? '<span class="delta delta--up">Nuevo</span>' : '<span class="delta">0%</span>';
      const p = (a - b) / b * 100;
      return `<span class="delta ${p >= 0 ? 'delta--up' : 'delta--down'}">${p >= 0 ? '↑' : '↓'} ${Math.abs(p).toFixed(1)}%</span>`;
    };
    const porPago = Object.keys(PAGOS).map(k => ({ k, v: sum(lavHoy.filter(l => l.forma_pago === k), 'monto') + sum(venHoy.filter(x => x.forma_pago === k), 'total') }));
    const ICON_PAGO = { efectivo: '💵', tarjeta: '💳', transferencia: '🏦' };

    // Gráfica de 7 días: dos series (naranja y oscura), como "Profit and Loss"
    const dias = []; for (let d = d7; d <= hoy; d = addDays(d, 1)) dias.push(d);
    const serieA = dias.map(d => sum(of(L, d), 'monto') + sum(of(V, d), 'total'));
    const serieB = S.isAdmin ? dias.map(d => sum(of(G, d), 'monto')) : dias.map(d => sum(of(V, d), 'total'));
    const [nomA, nomB] = S.isAdmin ? ['Ingresos', 'Gastos'] : ['Cobrado', 'Productos'];
    const chart = (() => {
      const W = 320, H = 150, pb = 20, max = Math.max(1, ...serieA, ...serieB), slot = W / dias.length, bw = Math.min(14, slot / 3);
      const y = v => (H - pb) - v / max * (H - pb - 8);
      let s = `<svg viewBox="0 0 ${W} ${H}" class="duo" role="img" aria-label="${nomA} y ${nomB} de los últimos 7 días">`;
      for (let i = 0; i <= 3; i++) { const yy = 8 + i * (H - pb - 8) / 3; s += `<line x1="0" x2="${W}" y1="${yy}" y2="${yy}" class="duo__grid"/>`; }
      dias.forEach((d, i) => {
        const x = i * slot + slot / 2;
        const bar = (v, dx, cls) => { const t = y(v), h = (H - pb) - t; return h > 0.5 ? `<rect class="${cls}" x="${x + dx}" y="${t}" width="${bw}" height="${h}" rx="4"><title>${new Date(d + 'T12:00:00').toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric' })}: ${money(v)}</title></rect>` : ''; };
        s += bar(serieA[i], -bw - 1, 'duo__a') + bar(serieB[i], 1, 'duo__b');
        s += `<text x="${x}" y="${H - 5}" text-anchor="middle" class="duo__lbl">${DIAS_C[new Date(d + 'T12:00:00').getDay()]}</text>`;
      });
      return s + '</svg>';
    })();

    // Actividad reciente: lavados y ventas de hoy en una sola tabla
    const act = [
      ...lavHoy.map(l => ({ t: l.fecha, tipo: 'lavado', nombre: servName(l.servicio_id), sub: [TIPOS[l.tipo_vehiculo], l.placas, l.vehiculo].filter(Boolean).join(' · '), monto: l.monto, pago: l.forma_pago, quien: empName(l.empleado_id) })),
      ...venHoy.map(v => ({ t: v.fecha, tipo: 'venta', nombre: `${v.cantidad} × ${v.productos?.nombre || 'Producto'}`, sub: 'Venta de producto', monto: v.total, pago: v.forma_pago, quien: empName(v.empleado_id) })),
    ].sort((a, b) => b.t.localeCompare(a.t));
    const hora = iso => new Date(iso).toLocaleTimeString('es-MX', { timeZone: C.ZONA, hour: 'numeric', minute: '2-digit' });

    main.innerHTML = `
      <div class="view-head"><div><h1>${saludo()}, ${esc(S.me.nombre.split(' ')[0])}</h1><p class="muted">Así va el día en el autolavado · ${fmtDay(hoy)}</p></div></div>
      ${S.isAdmin ? '' : '<div id="miChecador"></div>'}
      <div class="dash">
        <section class="card dash__bal">
          <div class="card__top"><small class="muted">${yo ? 'Lo que has cobrado hoy' : 'Ingresos de hoy'}</small><span class="chip-sm">MXN</span></div>
          <p class="big">${money(ingHoy)}</p>
          <p class="sub">${delta(ingHoy, ingAyer)} <span class="muted">contra ayer (${money(ingAyer)})</span></p>
          <div class="grid2 dash__btns"><button class="btn" type="button" data-go="registrar">+ Registrar lavado</button><button class="btn btn--glass" type="button" data-go="ventas">Vender producto</button></div>
          <div class="card__top" style="margin-top:18px"><small class="muted">Por forma de pago</small></div>
          <div class="minis">${porPago.map(p => `<div class="mini"><span class="mini__ic" aria-hidden="true">${ICON_PAGO[p.k]}</span><small>${PAGOS[p.k]}</small><strong>${money(p.v)}</strong></div>`).join('')}</div>
        </section>

        <div class="tiles stats dash__st">
          <button type="button" class="tile tile--link" data-go="historial"><small>${yo}Autos lavados</small><strong>${lavHoy.length}</strong><span class="sub">${delta(lavHoy.length, lavAyer.length)} <span>vs ayer</span></span></button>
          <button type="button" class="tile tile--link" data-go="ventas"><small>Productos vendidos</small><strong>${money(sum(venHoy, 'total'))}</strong><span class="sub">${delta(sum(venHoy, 'total'), sum(venAyer, 'total'))} <span class="muted">vs ayer</span></span></button>
          <button type="button" class="tile tile--link" data-go="citas"><small>Citas por atender</small><strong>${activas.length}</strong><span class="sub"><span class="delta">${activas[0] ? 'Próxima ' + fmtTime(activas[0].hora) : 'Sin pendientes'}</span></span></button>
          <button type="button" class="tile tile--link" data-go="clientes"><small>Por recordar</small><strong>${porAvisar}</strong><span class="sub"><span class="delta ${porAvisar ? 'delta--warn' : ''}">${porAvisar ? 'Mandar WhatsApp' : 'Al día'}</span></span></button>
        </div>

        <section class="card dash__ch">
          <h2 style="margin-bottom:2px">${S.isAdmin ? 'Ingresos y gastos' : 'Tu semana'}</h2>
          <p class="muted" style="margin:0 0 12px;font-size:.82rem">Últimos 7 días</p>
          <div class="inner">
            <div class="card__top"><strong style="font-size:.85rem">${nomA} y ${nomB.toLowerCase()}</strong>
              <span class="legend"><i class="lg lg--a"></i>${nomA} <i class="lg lg--b"></i>${nomB}</span></div>
            ${chart}
          </div>
        </section>

        <div class="dash__side">
          <section class="card">
            <div class="card__top"><h2 style="margin:0">Meta del mes</h2><span class="chip-sm">${new Date(hoy + 'T12:00:00').toLocaleDateString('es-MX', { month: 'long' })}</span></div>
            <p class="muted" style="margin:6px 0 10px;font-size:.82rem">Llevas ${money(mes)} de ${money(mesAnt)} (lo del mes pasado)</p>
            <div class="meter" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${mesAnt ? Math.min(100, Math.round(mes / mesAnt * 100)) : 0}"><i style="width:${mesAnt ? Math.min(100, mes / mesAnt * 100).toFixed(1) : (mes ? 100 : 0)}%"></i></div>
            <div class="card__top" style="margin-top:8px"><small class="muted">${mesAnt ? Math.round(mes / mesAnt * 100) + '% alcanzado' : 'Primer mes con datos'}</small><small class="muted">${money(Math.max(0, mesAnt - mes))} restantes</small></div>
          </section>
          <section class="card card--slim">
            <div class="card__top"><small class="muted">Tu turno de hoy</small><span class="chip-sm">${DIAS[new Date(hoy + 'T12:00:00').getDay()]}</span></div>
            <p class="big" style="font-size:1.3rem;margin:4px 0 0">${turno}</p>
          </section>
        </div>

        <section class="card dash__act">
          <div class="card__top" style="margin-bottom:12px"><h2 style="margin:0">Actividad reciente</h2>
            <div class="act-tools"><label class="search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input type="search" placeholder="Buscar" aria-label="Buscar en la actividad" id="actQ"></label>
            <div class="seg" role="group" aria-label="Filtro"><button type="button" data-f="" aria-pressed="true">Todo</button><button type="button" data-f="lavado" aria-pressed="false">Lavados</button><button type="button" data-f="venta" aria-pressed="false">Ventas</button></div></div></div>
          ${act.length ? `<div class="table-wrap"><table class="act"><thead><tr><th>Hora</th><th>Actividad</th><th class="num">Monto</th><th>Estado</th><th>Pago</th><th>Lo hizo</th></tr></thead><tbody>
            ${act.map(a => `<tr data-tipo="${a.tipo}" data-q="${esc((a.nombre + ' ' + a.sub + ' ' + a.quien).toLowerCase())}"><td class="muted">${hora(a.t)}</td>
              <td><span class="act__name"><i class="act__ic act__ic--${a.tipo}" aria-hidden="true">${a.tipo === 'lavado' ? '🚗' : '🛍️'}</i><span><strong>${esc(a.nombre)}</strong><small>${esc(a.sub)}</small></span></span></td>
              <td class="num"><strong>${money(a.monto)}</strong></td><td><span class="badge badge--atendida">Completado</span></td><td>${PAGOS[a.pago]}</td><td class="muted">${esc(a.quien)}</td></tr>`).join('')}
          </tbody></table></div>` : '<p class="empty">Aún no hay movimientos hoy.</p>'}
        </section>

        <section class="card dash__cit"><div class="card__top" style="margin-bottom:12px"><h2 style="margin:0">Citas de hoy</h2><button class="btn btn--sm btn--glass" type="button" data-go="citas">Ver agenda</button></div>
          ${citas.length ? `<ul class="list" id="hoyCitas">${citas.map(citaItem).join('')}</ul>` : '<p class="empty">No hay citas hoy.</p>'}</section>
      </div>`;

    $$('[data-go]', main).forEach(b => b.addEventListener('click', () => go(b.dataset.go)));
    miChecador($('#miChecador'));
    const lc = $('#hoyCitas'); if (lc) wireCitas(lc, citas, () => go('hoy'));
    // Buscar y filtrar la actividad
    let fTipo = '';
    const filtrar = () => { const q = ($('#actQ').value || '').toLowerCase().trim();
      $$('table.act tbody tr', main).forEach(tr => { tr.hidden = (fTipo && tr.dataset.tipo !== fTipo) || (q && !tr.dataset.q.includes(q)); }); };
    $('#actQ').addEventListener('input', filtrar);
    $$('[data-f]', main).forEach(b => b.addEventListener('click', () => { fTipo = b.dataset.f; $$('[data-f]', main).forEach(x => x.setAttribute('aria-pressed', String(x === b))); filtrar(); }));
    $$('[data-view="clientes"]').forEach(b => { b.dataset.badge = porAvisar ? String(porAvisar) : ''; });
    db.from('notas').select('*').eq('fijada', true).eq('hecha', false).order('creado', { ascending: false }).limit(3).then(({ data }) => {
      if (S.view !== 'hoy' || !data?.length || $('.notas-hoy', main)) return;
      $('.dash', main).insertAdjacentHTML('beforebegin', `<button type="button" class="card notas-hoy"><span class="notas-hoy__t">📌 Notas fijadas</span>
        ${data.map(n => `<span class="notas-hoy__n">${esc(n.texto.length > 140 ? n.texto.slice(0, 140) + '…' : n.texto)}</span>`).join('')}</button>`);
      $('.notas-hoy', main).addEventListener('click', () => go('notas'));
    }, () => {});
    db.rpc('autos_en_local').then(({ data }) => {
      if (S.view !== 'hoy' || !data?.length || $('.enlocal', main)) return;
      $('.view-head', main).insertAdjacentHTML('afterend', `<button type="button" class="enlocal"><span class="placa">${esc(data[data.length - 1].placas || '—')}</span>
        <span><b>${data.length} ${data.length === 1 ? 'auto' : 'autos'} en el local</b><small>Toca para ver y entregar</small></span><span aria-hidden="true">›</span></button>`);
      $('.enlocal', main).addEventListener('click', () => go('placas'));
    }).catch(() => {});
  };

  // =========================================================
  // PLACAS: fotos del auto al llegar, entrada / entrega y buscador
  // =========================================================
  const normPlaca = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const placaOk = p => /^[A-Z0-9]{4,10}$/.test(p);
  const faltaPlacasSql = e => /fotos|danos|entregad|autos_en_local|entregar_lavado|bucket|not found|schema cache|does not exist/i.test(e?.message || '');
  // Historial de una placa con las visitas de todo el equipo (el dinero de otros solo lo ve el administrador)
  const buscarPlacas = async (placa, exacta) => {
    const r = await db.rpc('buscar_placas', { p_placa: placa, p_exacta: exacta });
    if (!r.error || !faltaFuncion(r.error)) return r;
    const q = db.from('lavados').select('*');   // mientras no se corra supabase/coherencia.sql
    return (exacta ? q.eq('placas', placa) : q.ilike('placas', `%${placa}%`)).order('fecha', { ascending: false }).limit(300);
  };
  const SQL_PLACAS = 'Falta correr supabase/placas.sql en Supabase';
  const DANOS = ['Sin daños', 'Rayones', 'Golpe', 'Vidrio estrellado', 'Rin raspado', 'Faro roto', 'Pintura dañada'];
  const MAX_FOTOS = 6;
  const quienEntrego = uid => S.empleados.find(e => e.user_id === uid)?.nombre || '—';
  const horaCorta = iso => new Date(iso).toLocaleTimeString('es-MX', { timeZone: C.ZONA, hour: 'numeric', minute: '2-digit' });
  const subirFotoAuto = async (file, placa) => {
    const blob = await achicarFoto(file);
    const path = `${ymd()}/${placa || 'auto'}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`;
    const { error } = await db.storage.from('autos').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
    if (error) throw error;
    return path;
  };
  // Las fotos son privadas: se piden ligas que duran una hora
  const ligasFotos = async paths => {
    const todas = [...new Set(paths.filter(Boolean))], map = {};
    for (let i = 0; i < todas.length; i += 100) {
      const { data } = await db.storage.from('autos').createSignedUrls(todas.slice(i, i + 100), 3600);
      (data || []).forEach(d => { if (d.signedUrl) map[d.path] = d.signedUrl; });
    }
    return map;
  };
  const miniaturas = (paths, map) => {
    const urls = (paths || []).map(p => map[p]).filter(Boolean);
    return urls.length ? `<div class="fotos">${urls.map((u, i) => `<button type="button" class="foto" data-fotos="${esc(JSON.stringify(urls))}" data-i="${i}" aria-label="Ver foto ${i + 1}"><img src="${esc(u)}" alt="" loading="lazy"></button>`).join('')}</div>` : '';
  };
  // Toca una miniatura: se abren las fotos en grande
  document.addEventListener('click', e => {
    const b = e.target.closest('.foto[data-fotos]'); if (!b) return;
    const urls = JSON.parse(b.dataset.fotos), i = Number(b.dataset.i);
    const { el } = sheet(`Foto ${i + 1} de ${urls.length}`, `<div class="fotos-big">${urls.map((u, k) => `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="Foto ${k + 1}"></a>`).join('')}</div>`);
    requestAnimationFrame(() => $$('.fotos-big img', el)[i]?.scrollIntoView({ block: 'start' }));
  });
  const textoDanos = l => l.danos ? `<p class="auto__danos">${l.danos === 'Sin daños' ? '✅' : '⚠️'} ${esc(l.danos)}</p>` : '';

  // Entregar: se revisa con el cliente cómo llegó el auto
  const entregar = async (l, despues) => {
    const map = await ligasFotos(l.fotos || []);
    const { el, close } = sheet(`Entregar ${l.placas || 'auto'}`, `
      <p class="muted" style="margin-top:0">Llegó a las ${horaCorta(l.fecha)}${l.vehiculo ? ' · ' + esc(l.vehiculo) : ''}${l.cliente_nombre ? ' · ' + esc(l.cliente_nombre) : ''}.
        Revisa con el cliente que el auto salga igual que como llegó.</p>
      ${textoDanos(l) || '<p class="muted">No se anotaron golpes ni rayones al llegar.</p>'}
      ${miniaturas(l.fotos, map) || '<p class="muted">No se tomaron fotos al llegar.</p>'}
      <button class="btn btn--block" type="button" data-ok style="margin-top:16px">Entregado al cliente</button>`);
    $('[data-ok]', el).addEventListener('click', async ev => {
      ev.target.disabled = true;
      const { data, error } = await db.rpc('entregar_lavado', { p_id: l.id });
      if (error) { ev.target.disabled = false; return fail(faltaPlacasSql(error) ? new Error(SQL_PLACAS) : error); }
      close(); toast(`${l.placas || 'Auto'} entregado a las ${horaCorta(data || new Date().toISOString())}`); despues?.();
    });
  };

  VIEWS.placas = async (q = '', main) => {
    q = normPlaca(q);
    const loc = await db.rpc('autos_en_local');
    if (loc.error && !faltaPlacasSql(loc.error)) throw loc.error;
    const sinSql = !!loc.error, autos = loc.data || [];
    let res = [];
    if (q) {
      const r = await buscarPlacas(q, false);
      if (r.error) throw r.error; res = r.data;
    }
    const map = await ligasFotos([...autos, ...res].flatMap(l => l.fotos || []));
    // Agrupa por placa (la búsqueda puede traer varias que se parecen)
    const grupos = {};
    res.filter(l => l.placas).forEach(l => { (grupos[l.placas] = grupos[l.placas] || []).push(l); });
    const exacta = Object.keys(grupos).sort((a, b) => (b === q) - (a === q) || grupos[b].length - grupos[a].length);
    main.innerHTML = `
      <div class="view-head"><div><h1>Placas</h1><p class="muted">Autos en el local, entregas y el historial de cada auto.</p></div>
        <button class="btn btn--sm" type="button" data-go="registrar">+ Recibir auto</button></div>
      ${sinSql ? `<section class="card card--alerta"><h2>Falta un paso para activar las fotos y entregas</h2>
        <p class="muted" style="margin-top:0">Hay que correr una sola vez <b>supabase/placas.sql</b> en Supabase (SQL Editor &gt; Run). El buscador ya funciona.</p></section>` : ''}

      <section class="card" id="enLocal"><div class="card__top" style="margin-bottom:10px"><h2 style="margin:0">En el local ahora</h2><span class="chip-sm">${autos.length} ${autos.length === 1 ? 'auto' : 'autos'}</span></div>
        ${autos.length ? `<ul class="list">${autos.map(l => `<li class="item auto" data-id="${l.id}">
          <span class="placa">${esc(l.placas || '—')}</span>
          <div class="item__main"><strong>${esc(l.vehiculo || TIPOS[l.tipo_vehiculo] || 'Auto')} · ${esc(servName(l.servicio_id))}</strong>
            <small>Llegó ${horaCorta(l.fecha)}${ymd(new Date(l.fecha)) !== ymd() ? ' (' + fmtDay(ymd(new Date(l.fecha))) + ')' : ''} · lo lava ${esc(empName(l.empleado_id))} · ${(l.fotos || []).length} ${(l.fotos || []).length === 1 ? 'foto' : 'fotos'}</small></div>
          <button class="btn btn--sm" type="button" data-entregar>Entregar</button>
          <div class="auto__extra">${textoDanos(l)}${miniaturas(l.fotos, map)}</div></li>`).join('')}</ul>`
          : `<p class="empty">${sinSql ? 'Disponible al correr el paso de arriba.' : 'No hay autos esperando. Cuando registres un lavado, el auto aparece aquí hasta que se entregue.'}</p>`}
      </section>

      <section class="card"><h2>Buscar por placa</h2>
        <form id="plQ" class="placa-buscar" role="search"><input name="q" value="${esc(q)}" placeholder="Ej.: ABC123D o parte de la placa" autocapitalize="characters" autocomplete="off" aria-label="Placa">
          <button class="btn" type="submit">Buscar</button></form>
        <div id="plRes">${!q ? '<p class="muted" style="margin:12px 0 0">Escribe la placa completa o una parte. Verás cada visita: fotos, daños, quién lo recibió, lo lavó y lo entregó, y cuánto pagó.</p>'
          : !res.length ? `<p class="empty">No hay lavados con placas parecidas a “${esc(q)}”.</p>`
          : exacta.map(p => { const v = grupos[p], u = v[0], total = v.some(l => l.monto == null) ? '' : ' · ' + money(v.reduce((s, l) => s + Number(l.monto), 0));
            return `<div class="placa-res">
              <div class="placa-res__head"><span class="placa placa--big">${esc(p)}</span>
                <div><strong>${esc(u.vehiculo || TIPOS[u.tipo_vehiculo] || '')}</strong>
                  <small class="muted">${v.length} ${v.length === 1 ? 'visita' : 'visitas'}${total}${u.cliente_nombre ? ' · ' + esc(u.cliente_nombre) : ''}${u.cliente_telefono ? ' · ' + esc(u.cliente_telefono) : ''}</small></div></div>
              <ol class="visitas">${v.map(l => `<li>
                <div class="visita__top"><strong>${fmtStamp(l.fecha)}</strong><span>${l.monto == null ? '' : `${money(l.monto)} · ${PAGOS[l.forma_pago]}`}</span></div>
                <p>${esc(servName(l.servicio_id))} · lo lavó ${esc(empName(l.empleado_id))}${l.registrado_por ? ' · lo recibió ' + esc(quienEntrego(l.registrado_por)) : ''}</p>
                <p class="muted">${l.entregado ? `Entrada ${horaCorta(l.fecha)} → entregado ${horaCorta(l.entregado)}${l.entregado_por ? ' por ' + esc(quienEntrego(l.entregado_por)) : ''}` : 'entregado' in l ? '<b class="txt-acc">Sigue en el local</b>' : ''}</p>
                ${textoDanos(l)}${l.notas ? `<p class="muted">📝 ${esc(l.notas)}</p>` : ''}${miniaturas(l.fotos, map)}</li>`).join('')}</ol></div>`; }).join('')}</div>
      </section>`;

    $$('[data-go]', main).forEach(b => b.addEventListener('click', () => go(b.dataset.go)));
    $('#plQ').addEventListener('submit', e => { e.preventDefault(); go('placas', e.target.q.value); });
    $$('[data-entregar]', main).forEach(b => b.addEventListener('click', () => {
      const l = autos.find(a => a.id === Number(b.closest('[data-id]').dataset.id));
      entregar(l, () => go('placas', q));
    }));
    if (!q && (S.enfocarBusqueda || (!sinSql && !autos.length))) { $('#plQ input').focus(); $('#plQ').scrollIntoView({ block: 'center' }); }
    S.enfocarBusqueda = false;
  };

  // =========================================================
  // NOTAS del equipo (compartidas o solo para mí)
  // =========================================================
  const NOTA_COLORES = { '': 'Normal', amarillo: 'Amarillo', verde: 'Verde', azul: 'Azul', rosa: 'Rosa' };
  const faltaNotasSql = e => /notas|schema cache|does not exist|relation/i.test(e?.message || '');
  VIEWS.notas = async (q = '', main) => {
    const r = await todas(() => db.from('notas').select('*').order('fijada', { ascending: false }).order('creado', { ascending: false }).order('id'));
    const sinSql = !!r.error && faltaNotasSql(r.error);
    if (r.error && !sinSql) throw r.error;
    const notas = r.data || [], filtro = q.trim().toLowerCase();
    const vis = notas.filter(n => !filtro || n.texto.toLowerCase().includes(filtro));
    const pend = vis.filter(n => !n.hecha), hechas = vis.filter(n => n.hecha);
    const autor = uid => uid === S.me.user_id ? 'Tú' : S.empleados.find(e => e.user_id === uid)?.nombre || '—';
    const mia = n => n.autor === S.me.user_id || S.isAdmin;
    const card = n => `<article class="nota nota--${n.color || 'normal'}${n.hecha ? ' is-hecha' : ''}" data-n="${n.id}">
      ${n.fijada || n.privada ? `<div class="nota__top">${n.fijada ? '<span class="chip-sm">📌 Fijada</span>' : ''}${n.privada ? '<span class="chip-sm">🔒 Solo tú</span>' : ''}</div>` : ''}
      <p class="nota__txt">${esc(n.texto)}</p>
      <small class="muted">${esc(autor(n.autor))} · ${fmtStamp(n.editado || n.creado)}${n.editado ? ' (editada)' : ''}</small>
      <div class="nota__acts">
        <button type="button" class="btn btn--sm ${n.hecha ? 'btn--glass' : ''}" data-a="hecha">${n.hecha ? '↩ Pendiente' : '✓ Hecha'}</button>
        <button type="button" class="btn btn--sm btn--glass" data-a="fijar">${n.fijada ? 'Desfijar' : 'Fijar'}</button>
        ${mia(n) ? '<button type="button" class="btn btn--sm btn--glass" data-a="editar">Editar</button><button type="button" class="btn btn--sm btn--danger" data-a="borrar">Borrar</button>' : ''}
      </div></article>`;
    main.innerHTML = `
      <div class="view-head"><div><h1>Notas</h1><p class="muted">Pendientes, avisos y encargos del equipo.</p></div>
        <button class="btn btn--sm" type="button" id="notaFoco">+ Nueva nota</button></div>
      ${sinSql ? `<section class="card card--alerta"><h2>Falta un paso para activar las notas</h2>
        <p class="muted" style="margin-top:0">Hay que correr una sola vez <b>supabase/notas.sql</b> en Supabase (SQL Editor &gt; Run).</p></section>` : ''}
      <form class="card" id="notaF" autocomplete="off">
        <label class="field"><span>Nueva nota</span><textarea name="texto" rows="3" maxlength="2000" required placeholder="Ej.: Comprar shampoo el viernes · El cliente del Jetta gris regresa a las 5" ${sinSql ? 'disabled' : ''}></textarea></label>
        <label class="field"><span>Color</span></label>${chips('color', NOTA_COLORES, '')}
        <div class="nota-f__pie"><label class="check"><input type="checkbox" name="privada"> <span>Solo para mí</span></label>
          <label class="check"><input type="checkbox" name="fijada"> <span>Fijar arriba</span></label>
          <button class="btn" type="submit" ${sinSql ? 'disabled' : ''}>Guardar nota</button></div>
      </form>
      ${notas.length ? `<label class="search notas-q"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
        <input type="search" id="notasQ" value="${esc(q)}" placeholder="Buscar en las notas" aria-label="Buscar en las notas"></label>` : ''}
      ${pend.length ? `<div class="notas-grid" id="notasGrid">${pend.map(card).join('')}</div>`
        : `<p class="empty">${filtro ? `No hay notas con “${esc(q)}”.` : sinSql ? '' : 'No hay pendientes. Escribe la primera nota arriba.'}</p>`}
      ${hechas.length ? `<details class="regs notas-hechas"><summary>Ver ${hechas.length} ${hechas.length === 1 ? 'hecha' : 'hechas'}</summary><div class="notas-grid">${hechas.map(card).join('')}</div></details>` : ''}`;

    const f = $('#notaF', main);
    wireChips(f);
    $('#notaFoco', main).addEventListener('click', () => { f.texto.focus(); f.scrollIntoView({ block: 'center', behavior: 'smooth' }); });
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const texto = f.texto.value.trim(); if (!texto) return f.texto.focus();
      const btn = $('[type=submit]', f); btn.disabled = true;
      const { error } = await db.from('notas').insert({ texto, color: f.color.value, privada: f.privada.checked, fijada: f.fijada.checked });
      btn.disabled = false;
      if (error) return fail(faltaNotasSql(error) ? new Error('Falta correr supabase/notas.sql en Supabase') : error);
      toast('Nota guardada'); go('notas');
    });
    let qt;
    $('#notasQ', main)?.addEventListener('input', e => { clearTimeout(qt); const v = e.target.value; qt = setTimeout(() => { go('notas', v); requestAnimationFrame(() => { const i = $('#notasQ'); if (i) { i.focus(); i.setSelectionRange(v.length, v.length); } }); }, 350); });
    main.addEventListener('click', async e => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      const n = notas.find(x => x.id === Number(b.closest('[data-n]').dataset.n)); if (!n) return;
      const upd = async (v, msg) => { const { error } = await db.from('notas').update(v).eq('id', n.id); if (error) return fail(error); toast(msg); go('notas', q); };
      if (b.dataset.a === 'hecha') return upd({ hecha: !n.hecha }, n.hecha ? 'Otra vez pendiente' : '✓ Hecha');
      if (b.dataset.a === 'fijar') return upd({ fijada: !n.fijada }, n.fijada ? 'Nota desfijada' : '📌 Fijada arriba');
      if (b.dataset.a === 'borrar') return confirmTwice(b, async () => { const { error } = await db.from('notas').delete().eq('id', n.id); if (error) return fail(error); toast('Nota borrada'); go('notas', q); });
      const { el, close } = sheet('Editar nota', `<form>
        <label class="field"><span>Nota</span><textarea name="texto" rows="5" maxlength="2000" required>${esc(n.texto)}</textarea></label>
        <label class="field"><span>Color</span></label>${chips('color', NOTA_COLORES, n.color || '')}
        <label class="check" style="margin-bottom:14px"><input type="checkbox" name="privada" ${n.privada ? 'checked' : ''} ${n.autor === S.me.user_id ? '' : 'disabled'}> <span>Solo para mí</span></label>
        <button class="btn btn--block">Guardar</button></form>`);
      $('form', el).addEventListener('submit', async ev => {
        ev.preventDefault(); const g = ev.target, texto = g.texto.value.trim(); if (!texto) return;
        const v = { texto, color: g.color.value }; if (n.autor === S.me.user_id) v.privada = g.privada.checked;
        const { error } = await db.from('notas').update(v).eq('id', n.id); if (error) return fail(error);
        close(); toast('Nota guardada'); go('notas', q);
      });
    });
  };

  // =========================================================
  // REGISTRAR LAVADO
  // =========================================================
  VIEWS.registrar = async (arg = {}, main) => {
    const c = arg.cita;
    const guess = c?.servicio_id || S.servicios.find(s => s.activo)?.id;
    main.innerHTML = `
      <div class="view-head"><h1>Registrar lavado</h1>${S.isAdmin && !c ? '<button type="button" class="btn btn--sm btn--glass" id="capDia">📒 Día atrasado</button>' : ''}</div>
      ${c ? `<p class="card" style="padding:12px 14px">Cita de <strong>${esc(c.cliente_nombre)}</strong> · ${fmtTime(c.hora)}</p>` : ''}
      <form class="card" id="lavForm" autocomplete="off">
        <div class="grid2">
          <label class="field field--placa"><span>Placas <b class="req">opcional</b></span><input name="placas" maxlength="14" autocapitalize="characters" placeholder="ABC123D" aria-describedby="placaHist"></label>
          <label class="field"><span>Vehículo</span><input name="vehiculo" maxlength="80" placeholder="Marca, modelo, color" value="${esc(c?.vehiculo || '')}"></label>
        </div>
        <div class="placa-hist" id="placaHist" hidden></div>
        <fieldset class="llegada"><legend>Así llegó el auto</legend>
          <p class="muted">Toma fotos de los 4 lados y de cualquier golpe o rayón. Sirven de prueba si después hay un reclamo.</p>
          <div class="fotos fotos--edit" id="fotosPrev"></div>
          <label class="btn btn--glass btn--block foto-add"><input type="file" accept="image/*" capture="environment" multiple id="fotoIn" class="sr-only">📷 Tomar fotos <small id="fotoCuenta">(0 de ${MAX_FOTOS})</small></label>
          <div class="chips" id="danosChips" role="group" aria-label="Daños que ya traía">${DANOS.map(d => `<button type="button" class="chip" data-d="${d}" aria-pressed="false">${d}</button>`).join('')}</div>
          <label class="field"><span>Detalle de golpes o rayones</span><input name="danos_txt" maxlength="300" placeholder="Ej.: rayón en puerta trasera derecha"></label>
        </fieldset>
        <label class="field"><span>Tipo de vehículo</span></label>${chips('tipo_vehiculo', TIPOS, c?.tipo_vehiculo || 'carro')}
        <label class="field"><span>Servicio</span><select name="servicio_id" required>${servOptions(guess)}</select></label>
        <div class="grid2">
          <label class="field"><span>Cobrado ($)</span><input name="monto" type="number" inputmode="decimal" min="0" step="1" required></label>
          <label class="field"><span>Lo lavó</span><select name="empleado_id">${empOptions(c?.empleado_id || S.me.id)}</select></label>
        </div>
        <label class="field"><span>Forma de pago</span></label>${chips('forma_pago', PAGOS, 'efectivo')}
        <div class="grid2">
          <label class="field"><span>Cliente</span><input name="cliente_nombre" maxlength="80" value="${esc(c?.cliente_nombre || '')}"></label>
          <label class="field"><span>Teléfono</span><input name="cliente_telefono" type="tel" inputmode="tel" maxlength="20" value="${esc(c?.cliente_telefono || '')}"></label>
        </div>
        <label class="field"><span>Notas</span><textarea name="notas" maxlength="500" rows="2">${esc(c?.notas || '')}</textarea></label>
        <label class="field"><span>Recordarle su próximo lavado por WhatsApp</span><select name="recordar">
          <option value="">No (o ya está anotado)</option>${Object.entries(FRECUENCIAS).map(([d, t]) => `<option value="${d}">${t}</option>`).join('')}</select></label>
        <button class="btn btn--block" type="submit">Guardar lavado</button>
      </form>`;
    const f = $('#lavForm');
    wireChips(f);
    $('#capDia', main)?.addEventListener('click', () => capturarDia());
    let touched = false;
    const fillPrice = () => { if (touched) return; const s = S.servicios.find(x => x.id === Number(f.servicio_id.value)); f.monto.value = s?.precio_base ?? ''; };
    f.monto.addEventListener('input', () => { touched = true; });
    f.servicio_id.addEventListener('change', fillPrice); fillPrice();

    // Placas: en mayúsculas y, si ya vino antes, se muestra su historial y se llenan sus datos
    let histT;
    f.placas.addEventListener('input', () => {
      const pos = f.placas.selectionStart; f.placas.value = f.placas.value.toUpperCase(); f.placas.setSelectionRange(pos, pos);
      clearTimeout(histT); histT = setTimeout(async () => {
        const p = normPlaca(f.placas.value), box = $('#placaHist');
        if (!placaOk(p)) { box.hidden = true; return; }
        const { data } = await buscarPlacas(p, true);
        if (normPlaca(f.placas.value) !== p) return;
        if (!data?.length) { box.hidden = false; box.innerHTML = '🆕 Primera vez que viene este auto.'; return; }
        const u = data[0], conDanos = data.find(l => l.danos && l.danos !== 'Sin daños');
        box.hidden = false;
        box.innerHTML = `🔁 Ya vino <b>${data.length} ${data.length === 1 ? 'vez' : 'veces'}</b> · la última el ${fmtStamp(u.fecha)}${u.vehiculo ? ' · ' + esc(u.vehiculo) : ''}${u.cliente_nombre ? ' · ' + esc(u.cliente_nombre) : ''}
          ${conDanos ? `<br>⚠️ Daños anotados antes (${fmtDay(ymd(new Date(conDanos.fecha)))}): ${esc(conDanos.danos)}` : ''}
          <br><button type="button" class="linklike" data-ver-placa="${esc(p)}">Ver su historial completo</button>`;
        if (!f.vehiculo.value && u.vehiculo) f.vehiculo.value = u.vehiculo;
        if (!f.cliente_nombre.value && u.cliente_nombre) f.cliente_nombre.value = u.cliente_nombre;
        if (!f.cliente_telefono.value && u.cliente_telefono) f.cliente_telefono.value = u.cliente_telefono;
        if (!c && u.tipo_vehiculo) $(`[data-chips="tipo_vehiculo"] [data-value="${u.tipo_vehiculo}"]`, f)?.click();
      }, 450);
    });
    $('#placaHist').addEventListener('click', e => { const b = e.target.closest('[data-ver-placa]'); if (b) go('placas', b.dataset.verPlaca); });

    // Fotos de cómo llegó el auto
    const fotos = [];
    const pintarFotos = () => {
      $('#fotosPrev').innerHTML = fotos.map((x, i) => `<div class="foto"><img src="${x.url}" alt="Foto ${i + 1}"><button type="button" class="foto__x" data-quitar="${i}" aria-label="Quitar foto ${i + 1}">×</button></div>`).join('');
      $('#fotoCuenta').textContent = `(${fotos.length} de ${MAX_FOTOS})`;
      $('.foto-add', f).classList.toggle('is-full', fotos.length >= MAX_FOTOS);
    };
    $('#fotoIn').addEventListener('change', e => {
      const nuevas = [...e.target.files].filter(x => x.type.startsWith('image/'));
      if (fotos.length + nuevas.length > MAX_FOTOS) toast(`Máximo ${MAX_FOTOS} fotos por auto`, 'error');
      nuevas.slice(0, MAX_FOTOS - fotos.length).forEach(file => fotos.push({ file, url: URL.createObjectURL(file) }));
      e.target.value = ''; pintarFotos();
    });
    $('#fotosPrev').addEventListener('click', e => {
      const b = e.target.closest('[data-quitar]'); if (!b) return;
      const [x] = fotos.splice(Number(b.dataset.quitar), 1); URL.revokeObjectURL(x.url); pintarFotos();
    });
    // Daños: "Sin daños" quita los demás y al revés
    $('#danosChips').addEventListener('click', e => {
      const b = e.target.closest('.chip'); if (!b) return;
      const on = b.getAttribute('aria-pressed') !== 'true';
      b.setAttribute('aria-pressed', String(on));
      if (on) $$('#danosChips .chip').forEach(x => { if (x !== b && (b.dataset.d === 'Sin daños' || x.dataset.d === 'Sin daños')) x.setAttribute('aria-pressed', 'false'); });
    });

    f.addEventListener('submit', async e => {
      e.preventDefault();
      const btn = $('[type=submit]', f);
      const placa = normPlaca(f.placas.value);
      if (placa && !placaOk(placa)) { toast('Revisa las placas: de 4 a 10 letras o números (o déjalas vacías)', 'error'); f.placas.focus(); return; }
      if (!fotos.length && !btn.dataset.armed) {
        btn.dataset.armed = '1'; const old = btn.textContent; btn.textContent = '¿Guardar sin fotos? Toca otra vez';
        setTimeout(() => { delete btn.dataset.armed; btn.textContent = old; }, 4000);
        return;
      }
      const sel = $$('#danosChips .chip').filter(x => x.getAttribute('aria-pressed') === 'true').map(x => x.dataset.d);
      const det = f.danos_txt.value.trim();
      const danos = [sel.join(', '), det].filter(Boolean).join(' — ').slice(0, 500);
      btn.disabled = true; const txtBtn = 'Guardar lavado';
      const tel = f.cliente_telefono.value.replace(/\D/g, '');
      const row = {
        tipo_vehiculo: f.tipo_vehiculo.value, servicio_id: Number(f.servicio_id.value), monto: Number(f.monto.value),
        forma_pago: f.forma_pago.value, empleado_id: f.empleado_id.value || null,
        placas: placa || null, vehiculo: f.vehiculo.value.trim() || null,
        cliente_nombre: f.cliente_nombre.value.trim() || null, cliente_telefono: tel.length >= 7 ? tel.slice(-10) : null,
        notas: f.notas.value.trim() || null, cita_id: c?.id || null,
      };
      const subidas = [];
      try {
        for (let i = 0; i < fotos.length; i++) { btn.textContent = `Subiendo fotos ${i + 1} de ${fotos.length}…`; subidas.push(await subirFotoAuto(fotos[i].file, placa)); }
      } catch (err) {
        if (subidas.length) db.storage.from('autos').remove(subidas).catch(() => {});
        btn.disabled = false; btn.textContent = txtBtn;
        return fail(faltaPlacasSql(err) ? new Error(SQL_PLACAS) : err);
      }
      if (subidas.length) row.fotos = subidas;
      if (danos) row.danos = danos;
      btn.textContent = 'Guardando…';
      const { error } = await db.from('lavados').insert(row);
      btn.disabled = false; btn.textContent = txtBtn;
      if (error) {
        if (subidas.length) db.storage.from('autos').remove(subidas).catch(() => {});
        return fail(faltaPlacasSql(error) ? new Error(SQL_PLACAS) : error);
      }
      fotos.forEach(x => URL.revokeObjectURL(x.url));
      if (c) {   // la base ya la cierra sola; esto cubre si falta correr supabase/coherencia.sql
        const r = await db.from('citas').update({ estado: 'atendida' }).eq('id', c.id);
        if (r.error) fail(r.error);
      }
      if (f.recordar.value) {
        if (tel.length < 10) toast('Lavado guardado, pero sin teléfono a 10 dígitos no se puede anotar el recordatorio', 'error');
        else {
          const r = await db.from('recordatorios').insert({ origen: 'interno', cliente_nombre: row.cliente_nombre || 'Cliente', cliente_telefono: tel.slice(-10), vehiculo: row.vehiculo, cada_dias: Number(f.recordar.value) });
          if (r.error) fail(r.error);
        }
      }
      toast(`Lavado guardado${placa ? ' · ' + placa : ''} · ${money(row.monto)}`);
      c ? go('hoy') : go('registrar');
    });
  };

  // =========================================================
  // CITAS
  // =========================================================
  VIEWS.citas = async (fecha = ymd(), main) => {
    const [dia, pen, vie] = await Promise.all([
      db.from('citas').select('*, servicios(nombre)').eq('fecha', fecha).order('hora'),
      db.from('citas').select('*, servicios(nombre)').eq('estado', 'pendiente').gte('fecha', ymd()).order('fecha').order('hora').limit(100),
      db.from('citas').select('*, servicios(nombre)').in('estado', ['pendiente', 'confirmada']).lt('fecha', ymd()).order('fecha', { ascending: false }).limit(50),
    ]);
    for (const r of [dia, pen, vie]) if (r.error) throw r.error;
    const viejas = vie.data.map(c => ({ ...c, _conFecha: true }));
    const data = dia.data, pendientes = pen.data.map(c => ({ ...c, _conFecha: true }));
    main.innerHTML = `
      <div class="view-head"><h1>Citas</h1><button class="btn btn--sm" type="button" id="nuevaCita">+ Nueva cita</button></div>
      ${pendientes.length ? `<section class="card card--alerta"><div class="card__top" style="margin-bottom:12px"><h2 style="margin:0">Por confirmar</h2><span class="badge badge--pendiente">${pendientes.length} ${pendientes.length === 1 ? 'nueva' : 'nuevas'}</span></div>
        <p class="muted" style="margin:-4px 0 12px;font-size:.84rem">Citas que agendaron en la página. Al confirmar se abre WhatsApp con el mensaje listo para el cliente.</p>
        <ul class="list" id="penList">${pendientes.map(citaItem).join('')}</ul></section>` : ''}
      <div class="datebar">
        <button class="icon-btn" type="button" data-shift="-1" aria-label="Día anterior"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button>
        <input type="date" value="${fecha}" aria-label="Fecha">
        <button class="icon-btn" type="button" data-shift="1" aria-label="Día siguiente"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button>
        <button class="btn btn--sm btn--glass" type="button" data-shift="0">Hoy</button>
      </div>
      <section class="card"><h2>${fmtDay(fecha)} · ${data.filter(c => !['cancelada'].includes(c.estado)).length} citas</h2>
        ${data.length ? `<ul class="list" id="citasList">${data.map(citaItem).join('')}</ul>` : '<p class="empty">Sin citas este día.</p>'}</section>
      ${viejas.length ? `<section class="card"><h2>Quedaron sin cerrar</h2><p class="muted" style="margin-top:0">Citas de días pasados. Marca si vino o no, para que los reportes salgan bien.</p>
        <ul class="list" id="viejasList">${viejas.map(citaItem).join('')}</ul></section>` : ''}`;
    $$('[data-shift]', main).forEach(b => b.addEventListener('click', () => go('citas', b.dataset.shift === '0' ? ymd() : addDays(fecha, Number(b.dataset.shift)))));
    $('.datebar input', main).addEventListener('change', e => e.target.value && go('citas', e.target.value));
    const l = $('#citasList'); if (l) wireCitas(l, data, () => go('citas', fecha));
    const pl = $('#penList'); if (pl) wireCitas(pl, pendientes, () => go('citas', fecha));
    const vl = $('#viejasList'); if (vl) wireCitas(vl, viejas, () => go('citas', fecha));
    $('#nuevaCita').addEventListener('click', () => nuevaCita(fecha < ymd() ? ymd() : fecha));
  };
  const nuevaCita = fecha => {
    const { el, close } = sheet('Nueva cita', `<form>
      <div class="grid2"><label class="field"><span>Cliente</span><input name="cliente_nombre" required minlength="2" maxlength="80"></label>
      <label class="field"><span>WhatsApp</span><input name="cliente_telefono" type="tel" required inputmode="tel" maxlength="20"></label></div>
      ${chips('tipo_vehiculo', TIPOS, 'carro')}
      <label class="field"><span>Servicio</span><select name="servicio_id">${servOptions()}</select></label>
      <div class="grid2"><label class="field"><span>Fecha</span><input name="fecha" type="date" required min="${ymd()}" value="${fecha}"></label>
      <label class="field"><span>Hora</span><input name="hora" type="time" required step="900" value="10:00"></label></div>
      <div class="grid2"><label class="field"><span>Vehículo</span><input name="vehiculo" maxlength="80"></label>
      <label class="field"><span>Asignar a</span><select name="empleado_id">${empOptions('', true)}</select></label></div>
      <label class="field"><span>Notas</span><textarea name="notas" rows="2" maxlength="500"></textarea></label>
      <button class="btn btn--block">Guardar cita</button></form>`);
    $('form', el).addEventListener('change', e => { if (['fecha', 'hora'].includes(e.target.name)) delete e.currentTarget.dataset.ok; });
    $('form', el).addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target;
      const tel = f.cliente_telefono.value.replace(/\D/g, '').slice(-10);
      if (tel.length < 10) { toast('El teléfono debe tener 10 dígitos', 'error'); return; }
      // Mismo cupo y horario que ve el cliente en la página; el personal puede insistir
      if (!f.dataset.ok) {
        const { data: hs } = await db.rpc('horarios_disponibles', { p_fecha: f.fecha.value });
        const slot = hs?.find(x => x.hora.slice(0, 2) === f.hora.value.slice(0, 2));
        const aviso = !hs ? '' : !slot ? 'Esa hora ya pasó o está fuera del horario de citas' : slot.libres < 1 ? 'Esa hora ya está llena' : '';
        if (aviso) { f.dataset.ok = '1'; toast(`${aviso}. Toca Guardar otra vez si la quieres apartar de todos modos.`, 'error'); return; }
      }
      const { error } = await db.from('citas').insert({
        origen: 'interno', estado: 'confirmada', cliente_nombre: f.cliente_nombre.value.trim(), cliente_telefono: tel,
        tipo_vehiculo: f.tipo_vehiculo.value, servicio_id: Number(f.servicio_id.value), fecha: f.fecha.value, hora: f.hora.value,
        vehiculo: f.vehiculo.value.trim() || null, empleado_id: f.empleado_id.value || null, notas: f.notas.value.trim() || null,
      });
      if (error) return fail(error);
      close(); toast('Cita guardada'); go('citas', f.fecha.value);
    });
  };

  // =========================================================
  // CLIENTES: recordatorios de lavado y comentarios (QR del local)
  // =========================================================
  VIEWS.clientes = async (_arg, main) => {
    const hoy = ymd();
    const [r, cm] = await Promise.all([
      todas(() => db.from('recordatorios').select('*').eq('activo', true).order('proximo').order('id')),
      db.from('comentarios').select('*').order('creado', { ascending: false }).limit(200),
    ]);
    if (r.error) throw r.error; if (cm.error) throw cm.error;
    const recs = r.data, coms = cm.data;
    const toca = recs.filter(tocaAvisar);
    const avisados = recs.filter(x => x.proximo <= hoy && !tocaAvisar(x));
    const pronto = recs.filter(x => x.proximo > hoy && x.proximo <= addDays(hoy, 7));
    const despues = recs.filter(x => x.proximo > addDays(hoy, 7));
    const calif = coms.filter(x => x.calificacion);
    const prom = calif.length ? (calif.reduce((s, x) => s + x.calificacion, 0) / calif.length).toFixed(1) : '—';
    const sinLeer = coms.filter(x => !x.leido).length;

    const recItem = x => `<li class="item" data-r="${x.id}">
      <span class="item__time">${fmtDay(x.proximo)}</span>
      <div class="item__main"><strong>${esc(x.cliente_nombre)}</strong>
        <small>${x.vehiculo ? esc(x.vehiculo) + ' · ' : ''}${FRECUENCIAS[x.cada_dias] || 'Cada ' + x.cada_dias + ' días'} · último lavado ${fmtDay(x.ultimo_lavado)}</small>
        ${x.ultimo_aviso ? `<small>Avisado ${fmtStamp(x.ultimo_aviso)}</small>` : ''}</div>
      <div class="item__side">${tocaAvisar(x) ? '<span class="badge badge--toca">Toca</span>' : x.proximo <= hoy ? '<span class="badge badge--avisado">Avisado</span>' : ''}${x.origen === 'qr' ? '<br><span class="badge badge--web">QR</span>' : ''}</div>
      <div class="item__actions">
        <button type="button" class="btn btn--sm ${tocaAvisar(x) ? 'btn--wa' : 'btn--glass'}" data-ract="avisar">${x.ultimo_aviso && !tocaAvisar(x) ? 'Avisar otra vez' : 'Enviar recordatorio'}</button>
        <a class="btn btn--sm btn--glass" href="tel:${esc(x.cliente_telefono)}">Llamar</a>
        <button type="button" class="btn btn--sm btn--glass" data-ract="vino">Ya vino hoy</button>
        <button type="button" class="btn btn--sm btn--danger" data-ract="baja">Dejar de avisar</button>
      </div></li>`;
    const lista = (arr, vacio) => arr.length ? `<ul class="list">${arr.map(recItem).join('')}</ul>` : `<p class="empty">${vacio}</p>`;

    main.innerHTML = `
      <div class="view-head"><h1>Clientes</h1><button class="btn btn--sm" type="button" id="nuevoRec">+ Anotar cliente</button></div>
      <div class="tiles">
        <div class="tile"><small>Por recordar hoy</small><strong>${toca.length}</strong></div>
        <div class="tile"><small>Próximos 7 días</small><strong>${pronto.length}</strong></div>
        <div class="tile"><small>Clientes anotados</small><strong>${recs.length}</strong></div>
        <div class="tile"><small>Calificación</small><strong>${prom}</strong><em>${calif.length} opiniones</em></div>
      </div>
      <section class="card"><h2>Toca recordar</h2>
        <p class="muted" style="margin-top:0">“Enviar recordatorio” abre WhatsApp con el mensaje listo; solo dale enviar.</p>
        ${lista(toca, 'Nadie por recordar hoy.')}</section>
      ${avisados.length ? `<section class="card"><h2>Avisados, esperando que vengan</h2>${lista(avisados, '')}</section>` : ''}
      <section class="card"><h2>Próximos 7 días</h2>${lista(pronto, 'Nadie en los próximos días.')}
        ${despues.length ? `<details class="regs"><summary>Ver ${despues.length} más adelante</summary>${lista(despues, '')}</details>` : ''}</section>
      <section class="card"><h2>Comentarios${sinLeer ? ` · ${sinLeer} nuevos` : ''}</h2>
        ${coms.length ? `<ul class="list">${coms.map(x => `<li class="item" data-c="${x.id}">
          <span class="item__time">${x.calificacion ? starsHtml(x.calificacion) : '—'}</span>
          <div class="item__main"><strong>${esc(x.cliente_nombre || 'Anónimo')}</strong>
            ${x.comentario ? `<small class="wrap">“${esc(x.comentario)}”</small>` : ''}<small>${fmtStamp(x.creado)}</small></div>
          <div class="item__side">${x.leido ? '' : '<span class="badge badge--nuevo">Nuevo</span>'}</div>
          <div class="item__actions">
            ${x.cliente_telefono ? `<a class="btn btn--sm btn--glass" href="https://wa.me/${telMx(x.cliente_telefono)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
            ${x.leido ? '' : '<button type="button" class="btn btn--sm btn--glass" data-cact="leido">Marcar leído</button>'}
            ${S.isAdmin ? '<button type="button" class="btn btn--sm btn--danger" data-cact="borrar">Borrar</button>' : ''}
          </div></li>`).join('')}</ul>` : '<p class="empty">Aún no hay comentarios. Llegan desde el QR del local.</p>'}</section>
      <p class="muted" style="overflow-wrap:anywhere">Página del QR: <a href="${SITE}cliente.html" target="_blank" rel="noopener">${SITE}cliente.html</a> · <a href="${SITE}lona.html" target="_blank" rel="noopener">Diseño para imprimir (lona)</a></p>`;

    main.addEventListener('click', async e => {
      const b = e.target.closest('[data-ract], [data-cact]'); if (!b) return;
      if (b.dataset.ract) {
        const x = recs.find(y => y.id === Number(b.closest('[data-r]').dataset.r)); if (!x) return;
        const upd = async (v, msg) => { const { error } = await db.from('recordatorios').update(v).eq('id', x.id); if (error) return fail(error); toast(msg); go('clientes'); };
        if (b.dataset.ract === 'avisar') {
          const txt = `Hola ${x.cliente_nombre.split(' ')[0]}, te saludamos de 825 AutoSpa 🚗. Ya toca el lavado de tu ${x.vehiculo || 'auto'} (el último fue el ${fmtDay(x.ultimo_lavado)}). ¿Te apartamos un lugar? Agenda aquí: ${SITE}agendar.html o respóndenos este mensaje.${textoHorario()}`;
          window.open(`https://wa.me/${telMx(x.cliente_telefono)}?text=${encodeURIComponent(txt)}`, '_blank', 'noopener');
          upd({ ultimo_aviso: new Date().toISOString() }, 'Marcado como avisado');
        } else if (b.dataset.ract === 'vino') upd({ ultimo_lavado: hoy, ultimo_aviso: null }, 'Listo: vuelve a contar desde hoy');
        else confirmTwice(b, () => upd({ activo: false }, 'Ya no se le recordará'));
        return;
      }
      const id = Number(b.closest('[data-c]').dataset.c);
      if (b.dataset.cact === 'leido') { const { error } = await db.from('comentarios').update({ leido: true }).eq('id', id); if (error) return fail(error); go('clientes'); }
      else confirmTwice(b, async () => { const { error } = await db.from('comentarios').delete().eq('id', id); if (error) return fail(error); toast('Comentario borrado'); go('clientes'); });
    });

    $('#nuevoRec').addEventListener('click', () => {
      const { el, close } = sheet('Anotar cliente', `<form>
        <div class="grid2"><label class="field"><span>Nombre</span><input name="nombre" required minlength="2" maxlength="80"></label>
        <label class="field"><span>WhatsApp</span><input name="tel" type="tel" required inputmode="tel" maxlength="20"></label></div>
        <label class="field"><span>Vehículo</span><input name="vehiculo" maxlength="80" placeholder="Marca, modelo, color"></label>
        <label class="field"><span>Cada cuánto</span></label>${chips('cada_dias', FRECUENCIAS, '14')}
        <label class="field"><span>Último lavado</span><input name="ultimo" type="date" required value="${hoy}" max="${hoy}"></label>
        <button class="btn btn--block">Guardar</button></form>`);
      $('form', el).addEventListener('submit', async e => {
        e.preventDefault(); const f = e.target;
        const tel = f.tel.value.replace(/\D/g, '');
        if (tel.length < 10) { toast('El teléfono debe tener 10 dígitos', 'error'); return; }
        const { error } = await db.from('recordatorios').insert({ origen: 'interno', cliente_nombre: f.nombre.value.trim(), cliente_telefono: tel.slice(-10),
          vehiculo: f.vehiculo.value.trim() || null, cada_dias: Number(f.cada_dias.value), ultimo_lavado: f.ultimo.value });
        if (error) return fail(error);
        close(); toast('Cliente anotado'); go('clientes');
      });
    });
  };

  // =========================================================
  // HISTORIAL
  // =========================================================
  VIEWS.historial = async (q = {}, main) => {
    const hasta = q.hasta || ymd(), desde = q.desde || addDays(hasta, -6);
    const { data, error } = await todas(() => {
      let query = db.from('lavados').select('*').gte('fecha', dayStart(desde)).lt('fecha', dayStart(addDays(hasta, 1)));
      if (q.empleado) query = query.eq('empleado_id', q.empleado);
      if (q.servicio) query = query.eq('servicio_id', q.servicio);
      return query.order('fecha', { ascending: false }).order('id');
    });
    if (error) throw error;
    const total = data.reduce((s, l) => s + Number(l.monto), 0);
    main.innerHTML = `
      <div class="view-head"><h1>Historial</h1>${S.isAdmin ? '<button class="btn btn--sm btn--glass" type="button" id="csv">Descargar CSV</button>' : ''}</div>
      <form class="filters" id="hf">
        <label class="field"><span>Desde</span><input type="date" name="desde" value="${desde}"></label>
        <label class="field"><span>Hasta</span><input type="date" name="hasta" value="${hasta}"></label>
        ${S.isAdmin ? `<label class="field"><span>Empleado</span><select name="empleado"><option value="">Todos</option>${S.empleados.map(e => `<option value="${e.id}" ${e.id === q.empleado ? 'selected' : ''}>${esc(e.nombre)}</option>`).join('')}</select></label>` : ''}
        <label class="field"><span>Servicio</span><select name="servicio"><option value="">Todos</option>${S.servicios.map(s => `<option value="${s.id}" ${s.id === Number(q.servicio) ? 'selected' : ''}>${esc(s.nombre)}</option>`).join('')}</select></label>
      </form>
      <section class="card"><h2>${data.length} lavados · ${money(total)}</h2>
      ${data.length ? `<div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Servicio</th><th>Vehículo</th><th>Lavó</th><th>Pago</th><th class="num">Monto</th>${S.isAdmin ? '<th></th>' : ''}</tr></thead><tbody>
        ${data.map(l => `<tr data-id="${l.id}"><td>${fmtStamp(l.fecha)}</td><td>${esc(servName(l.servicio_id))}</td>
          <td>${esc(TIPOS[l.tipo_vehiculo])}${l.placas ? ` · <button type="button" class="linklike" data-placa="${esc(l.placas)}">${esc(l.placas)}</button>` : ''}${l.vehiculo ? ' · ' + esc(l.vehiculo) : ''}${(l.fotos || []).length ? ' · 📷' + l.fotos.length : ''}${l.danos && l.danos !== 'Sin daños' ? ' · ⚠️' : ''}</td>
          <td>${esc(empName(l.empleado_id))}</td><td>${PAGOS[l.forma_pago]}</td><td class="num">${money(l.monto)}</td>
          ${S.isAdmin ? '<td><button class="btn btn--sm btn--danger" type="button" data-del>Borrar</button></td>' : ''}</tr>`).join('')}
      </tbody></table></div>` : '<p class="empty">Sin lavados en este periodo.</p>'}</section>`;
    $('#hf').addEventListener('change', e => { const f = e.currentTarget; go('historial', { desde: f.desde.value, hasta: f.hasta.value, empleado: f.empleado?.value, servicio: f.servicio.value }); });
    main.addEventListener('click', e => {
      const pl = e.target.closest('[data-placa]'); if (pl) { go('placas', pl.dataset.placa); return; }
      const b = e.target.closest('[data-del]'); if (!b) return;
      const id = Number(b.closest('tr').dataset.id);
      confirmTwice(b, async () => { const { error } = await db.from('lavados').delete().eq('id', id); if (error) return fail(error);
        const fotos = data.find(l => l.id === id)?.fotos || [];   // sus fotos ya no sirven: se borran también
        if (fotos.length) db.storage.from('autos').remove(fotos).catch(() => {});
        toast('Lavado borrado'); go('historial', q); });
    });
    $('#csv')?.addEventListener('click', () => downloadCsv(`lavados_${desde}_a_${hasta}.csv`, [
      ['Entrada', 'Entregado', 'Servicio', 'Tipo', 'Placas', 'Vehículo', 'Cliente', 'Teléfono', 'Lavó', 'Forma de pago', 'Monto', 'Daños al llegar', 'Fotos', 'Notas'],
      ...data.map(l => [fmtStamp(l.fecha), l.entregado ? fmtStamp(l.entregado) : '', servName(l.servicio_id), TIPOS[l.tipo_vehiculo], l.placas, l.vehiculo, l.cliente_nombre, l.cliente_telefono, empName(l.empleado_id), PAGOS[l.forma_pago], l.monto, l.danos, (l.fotos || []).length, l.notas]),
    ]));
  };

  // =========================================================
  // VENTAS de productos
  // =========================================================
  const loadProductos = async () => { const { data, error } = await db.from('productos').select('*').order('nombre'); if (error) throw error; return data; };
  VIEWS.ventas = async (_arg, main) => {
    const hoy = ymd();
    const [prods, vs] = await Promise.all([
      loadProductos(),
      db.from('ventas').select('*, productos(nombre)').gte('fecha', dayStart(hoy)).lt('fecha', dayStart(addDays(hoy, 1))).order('fecha', { ascending: false }),
    ]);
    if (vs.error) throw vs.error;
    const activos = prods.filter(p => p.activo), ventas = vs.data;
    const total = ventas.reduce((s, v) => s + Number(v.total), 0);
    main.innerHTML = `
      <div class="view-head"><h1>Vender producto</h1></div>
      ${activos.length ? `<form class="card" id="vf">
        <label class="field"><span>Producto</span><select name="producto_id" required>${activos.map(p => `<option value="${p.id}">${esc(p.nombre)} · ${money(p.precio)} · quedan ${p.stock}</option>`).join('')}</select></label>
        <div class="grid2">
          <label class="field"><span>Cantidad</span><input name="cantidad" type="number" inputmode="numeric" min="1" max="999" value="1" required></label>
          <label class="field"><span>Precio c/u ($)</span><input name="precio" type="number" inputmode="decimal" min="0" step="1" required></label>
        </div>
        <label class="field"><span>Forma de pago</span></label>${chips('forma_pago', PAGOS, 'efectivo')}
        <label class="field"><span>Lo vendió</span><select name="empleado_id">${empOptions(S.me.id)}</select></label>
        <p class="tile" style="margin:0 0 14px"><small>Total</small><strong id="vt">$0</strong></p>
        <button class="btn btn--block" type="submit">Guardar venta</button>
      </form>` : `<section class="card"><p class="empty">No hay productos dados de alta.${S.isAdmin ? ' Agrégalos en Inventario.' : ''}</p></section>`}
      <section class="card"><h2>${S.isAdmin ? 'Ventas de hoy' : 'Tus ventas de hoy'} · ${money(total)}</h2>
        ${ventas.length ? `<ul class="list">${ventas.map(v => `<li class="item" data-v="${v.id}">
          <span class="item__time">${new Date(v.fecha).toLocaleTimeString('es-MX', { timeZone: C.ZONA, hour: 'numeric', minute: '2-digit' })}</span>
          <div class="item__main"><strong>${v.cantidad} × ${esc(v.productos?.nombre || '—')}</strong><small>${PAGOS[v.forma_pago]} · ${esc(empName(v.empleado_id))}</small></div>
          <div class="item__side">${money(v.total)}</div>
          ${S.isAdmin ? '<div class="item__actions"><button type="button" class="btn btn--sm btn--danger" data-del>Borrar</button></div>' : ''}</li>`).join('')}</ul>` : '<p class="empty">Sin ventas hoy.</p>'}</section>`;
    const f = $('#vf');
    if (f) {
      wireChips(f);
      const sel = () => activos.find(p => p.id === Number(f.producto_id.value));
      const calc = () => { $('#vt').textContent = money((Number(f.cantidad.value) || 0) * (Number(f.precio.value) || 0)); };
      const pick = () => { delete f.dataset.ok; f.precio.value = sel()?.precio ?? ''; calc(); };
      f.producto_id.addEventListener('change', pick); f.cantidad.addEventListener('input', () => { delete f.dataset.ok; calc(); }); f.precio.addEventListener('input', calc); pick();
      f.addEventListener('submit', async e => {
        e.preventDefault();
        const p = sel(), cant = Number(f.cantidad.value);
        if (p && cant > p.stock && !f.dataset.ok) { f.dataset.ok = '1'; toast(`Solo quedan ${p.stock} en inventario. Toca guardar otra vez si de verdad hay.`, 'error'); return; }
        const btn = $('[type=submit]', f); btn.disabled = true;
        const { error } = await db.from('ventas').insert({ producto_id: p.id, cantidad: cant, precio_unit: Number(f.precio.value), forma_pago: f.forma_pago.value, empleado_id: f.empleado_id.value || null });
        btn.disabled = false;
        if (error) return fail(error);
        toast(`Venta guardada · ${money(cant * Number(f.precio.value))}`); go('ventas');
      });
    }
    main.addEventListener('click', e => {
      const b = e.target.closest('[data-del]'); if (!b) return;
      const id = Number(b.closest('[data-v]').dataset.v);
      confirmTwice(b, async () => { const { error } = await db.from('ventas').delete().eq('id', id); if (error) return fail(error); toast('Venta borrada; el producto regresó al inventario'); go('ventas'); });
    });
  };

  // =========================================================
  // INVENTARIO: productos a la venta e insumos
  // =========================================================
  const num = n => Number(n).toLocaleString('es-MX', { maximumFractionDigits: 2 });
  VIEWS.inventario = async (tab = 'productos', main) => {
    const [prods, ins, mov] = await Promise.all([
      loadProductos(),
      db.from('insumos').select('*').order('nombre'),
      db.from('insumos_mov').select('*, insumos(nombre,unidad)').order('fecha', { ascending: false }).limit(30),
    ]);
    if (ins.error) throw ins.error; if (mov.error) throw mov.error;
    const bajo = x => x.activo && Number(x.stock) <= Number(x.stock_minimo);
    const nBajo = prods.filter(bajo).length + ins.data.filter(bajo).length;
    const stockBadge = x => bajo(x) ? ' <span class="badge badge--bajo">Bajo</span>' : '';
    main.innerHTML = `
      <div class="view-head"><h1>Inventario</h1>${S.isAdmin ? `<button class="btn btn--sm" type="button" id="nuevo">+ ${tab === 'productos' ? 'Producto' : 'Insumo'}</button>` : ''}</div>
      <div class="seg" role="group" style="margin-bottom:12px"><button type="button" data-tab="productos" aria-pressed="${tab === 'productos'}">Productos a la venta</button><button type="button" data-tab="insumos" aria-pressed="${tab === 'insumos'}">Insumos</button></div>
      ${nBajo ? `<p class="card" style="padding:12px 14px">⚠️ ${nBajo} ${nBajo === 1 ? 'artículo está' : 'artículos están'} por acabarse.</p>` : ''}
      ${tab === 'productos' ? `<section class="card">${prods.length ? `<div class="table-wrap"><table><thead><tr><th>Producto</th><th class="num">Precio</th>${S.isAdmin ? '<th class="num">Costo</th>' : ''}<th class="num">Quedan</th>${S.isAdmin ? '<th></th>' : ''}</tr></thead><tbody>
        ${prods.map(p => `<tr data-p="${p.id}" ${p.activo ? '' : 'style="opacity:.5"'}><td style="white-space:normal">${esc(p.nombre)}${stockBadge(p)}</td><td class="num">${money(p.precio)}</td>
          ${S.isAdmin ? `<td class="num">${money(p.costo)}</td>` : ''}<td class="num">${p.stock}</td>
          ${S.isAdmin ? '<td><button class="btn btn--sm btn--glass" type="button" data-edit>Editar</button></td>' : ''}</tr>`).join('')}</tbody></table></div>`
        : '<p class="empty">Aún no hay productos.</p>'}</section>`
      : `<section class="card">${ins.data.length ? `<ul class="list">${ins.data.filter(i => i.activo || S.isAdmin).map(i => `<li class="item" data-i="${i.id}" ${i.activo ? '' : 'style="opacity:.5"'}>
          <span class="item__time">${num(i.stock)}</span>
          <div class="item__main"><strong>${esc(i.nombre)}${stockBadge(i)}</strong><small>${esc(i.unidad)} · mínimo ${num(i.stock_minimo)}${S.isAdmin && i.costo_unit != null ? ' · ' + money(i.costo_unit) + ' c/u' : ''}</small></div>
          <div class="item__side"></div>
          <div class="item__actions"><button type="button" class="btn btn--sm btn--glass" data-mov="salida">− Usé</button>
            ${S.isAdmin ? '<button type="button" class="btn btn--sm btn--glass" data-mov="entrada">+ Compré</button><button type="button" class="btn btn--sm btn--glass" data-edit>Editar</button>' : ''}</div></li>`).join('')}</ul>`
        : '<p class="empty">Aún no hay insumos.</p>'}</section>
        <section class="card"><h2>Últimos movimientos</h2>${mov.data.length ? `<ul class="list">${mov.data.map(m => `<li class="item">
          <span class="item__time">${m.tipo === 'entrada' ? '+' : '−'}${num(m.cantidad)}</span>
          <div class="item__main"><strong>${esc(m.insumos?.nombre || '—')}</strong><small>${fmtStamp(m.fecha)}${m.notas ? ' · ' + esc(m.notas) : ''}</small></div>
          <div class="item__side">${m.costo_total != null ? money(m.costo_total) : ''}</div></li>`).join('')}</ul>` : '<p class="empty">Sin movimientos.</p>'}</section>`}`;

    $$('[data-tab]', main).forEach(b => b.addEventListener('click', () => go('inventario', b.dataset.tab)));
    const field = (label, name, val = '', attrs = '') => `<label class="field"><span>${label}</span><input name="${name}" value="${esc(val ?? '')}" ${attrs}></label>`;

    // Alta / edición (admin)
    const editar = (kind, x = {}) => {
      const isP = kind === 'productos';
      const { el, close } = sheet(x.id ? 'Editar ' + (isP ? 'producto' : 'insumo') : 'Nuevo ' + (isP ? 'producto' : 'insumo'), `<form>
        ${field('Nombre', 'nombre', x.nombre, 'required minlength="2" maxlength="80"')}
        ${isP ? `<div class="grid2">${field('Precio de venta ($)', 'precio', x.precio, 'type="number" min="0" step="1" required')}${field('Costo ($)', 'costo', x.costo, 'type="number" min="0" step="0.5"')}</div>`
              : `<div class="grid2">${field('Unidad', 'unidad', x.unidad || 'litro', 'required maxlength="20" list="unidades"')}${field('Costo por unidad ($)', 'costo_unit', x.costo_unit, 'type="number" min="0" step="0.5"')}</div>
                 <datalist id="unidades"><option value="litro"><option value="galón"><option value="pieza"><option value="kg"><option value="botella"></datalist>`}
        <div class="grid2">${field(x.id ? 'Hay ahora (ajuste)' : 'Cuántos hay', 'stock', x.stock ?? 0, `type="number" ${isP ? 'step="1"' : 'step="0.01"'} required`)}${field('Avisar cuando queden', 'stock_minimo', x.stock_minimo ?? 0, 'type="number" min="0" step="1" required')}</div>
        ${x.id ? `<label class="check" style="margin-bottom:14px"><input type="checkbox" name="activo" ${x.activo ? 'checked' : ''}> <span>Activo</span></label>` : ''}
        <button class="btn btn--block">Guardar</button></form>`);
      $('form', el).addEventListener('submit', async e => {
        e.preventDefault(); const f = e.target; const n = v => v === '' ? null : Number(v);
        const row = isP ? { nombre: f.nombre.value.trim(), precio: Number(f.precio.value), costo: n(f.costo.value), stock: Math.round(Number(f.stock.value)), stock_minimo: Number(f.stock_minimo.value) }
                        : { nombre: f.nombre.value.trim(), unidad: f.unidad.value.trim(), costo_unit: n(f.costo_unit.value), stock: Number(f.stock.value), stock_minimo: Number(f.stock_minimo.value) };
        if (x.id) row.activo = f.activo.checked;
        // Si no se tocó la existencia, no se manda: pudo venderse o usarse algo mientras estaba abierto
        if (x.id && Number(f.stock.value) === Number(x.stock)) delete row.stock;
        const q = x.id ? db.from(kind).update(row).eq('id', x.id) : db.from(kind).insert(row);
        const { error } = await q; if (error) return fail(error);
        close(); toast('Guardado'); go('inventario', kind);
      });
    };
    $('#nuevo')?.addEventListener('click', () => editar(tab));

    // Uso o compra de insumos
    const movimiento = (i, tipo) => {
      const { el, close } = sheet(`${tipo === 'entrada' ? 'Compré' : 'Usé'}: ${i.nombre}`, `<form>
        ${field(`Cantidad (${esc(i.unidad)})`, 'cantidad', '', 'type="number" min="0.01" step="0.01" required inputmode="decimal"')}
        ${tipo === 'entrada' ? `${field('Cuánto costó en total ($)', 'costo', '', 'type="number" min="0" step="0.5" inputmode="decimal"')}
          <label class="check" style="margin-bottom:14px"><input type="checkbox" name="gasto" checked> <span>Anotarlo también como gasto de hoy (en efectivo)</span></label>` : ''}
        ${field('Nota (opcional)', 'notas', '', 'maxlength="200"')}
        <button class="btn btn--block">Guardar</button></form>`);
      $('form', el).addEventListener('submit', async e => {
        e.preventDefault(); const f = e.target;
        const cant = Number(f.cantidad.value), costo = f.costo && f.costo.value !== '' ? Number(f.costo.value) : null;
        const { error } = await db.from('insumos_mov').insert({ insumo_id: i.id, tipo, cantidad: cant, costo_total: costo, notas: f.notas.value.trim() || null });
        if (error) return fail(error);
        if (tipo === 'entrada' && costo) {
          const u = await db.from('insumos').update({ costo_unit: Math.round(costo / cant * 100) / 100 }).eq('id', i.id); if (u.error) fail(u.error);
          if (f.gasto.checked) { const g = await db.from('gastos').insert({ concepto: `Compra: ${i.nombre} (${num(cant)} ${i.unidad})`, categoria: 'insumos', monto: costo }); if (g.error) { close(); go('inventario', 'insumos'); return toast('La compra se guardó, pero el gasto no. Anótalo en Caja.', 'error'); } }
        }
        close(); toast('Guardado'); go('inventario', 'insumos');
      });
    };
    main.addEventListener('click', e => {
      const b = e.target.closest('[data-edit], [data-mov]'); if (!b) return;
      const pr = b.closest('[data-p]'), ir = b.closest('[data-i]');
      if (pr) return editar('productos', prods.find(p => p.id === Number(pr.dataset.p)));
      const i = ins.data.find(x => x.id === Number(ir.dataset.i));
      b.dataset.edit !== undefined ? editar('insumos', i) : movimiento(i, b.dataset.mov);
    });
  };

  // =========================================================
  // CAJA (admin): entradas del día, gastos y corte de caja
  // =========================================================
  const CATEGORIAS = { insumos: 'Insumos', sueldos: 'Sueldos', servicios: 'Luz, agua, gas', renta: 'Renta', otro: 'Otro' };
  // ---------- Capturar un día atrasado (lo de la libreta) ----------
  // Para cuando un día no dio tiempo de registrar: se pasan los lavados con SU fecha,
  // así la caja, los reportes y la comparación entre días quedan bien (no se juntan con el día en que se capturan).
  const capturarDia = (fechaIni, despues) => {
    if (!S.isAdmin) return toast('Solo el administrador puede capturar días anteriores', 'error');
    const servs = S.servicios.filter(x => x.activo);
    const min = addDays(ymd(), -90);
    const { el, close } = sheet('Capturar día atrasado', `<form id="atrF" autocomplete="off">
      <p class="muted" style="margin-top:0">Pasa aquí lo que anotaron en la libreta. Se guarda con la fecha de ese día, no con la de hoy.</p>
      <label class="field"><span>¿De qué día?</span><input name="dia" type="date" required min="${min}" max="${ymd()}" value="${fechaIni || addDays(ymd(), -1)}"></label>
      <p class="atr-ya muted" id="atrYa" aria-live="polite"></p>
      <p class="apar__t" style="margin:6px 0">¿Cuántos de cada uno?</p>
      <ul class="atr-lista">${servs.map(x => `<li class="atr-fila" data-s="${x.id}">
        <span class="atr-nom">${esc(x.nombre)}</span>
        <label class="atr-precio"><span class="sr-only">Precio de ${esc(x.nombre)}</span>$<input type="number" inputmode="decimal" min="0" max="100000" step="1" value="${Number(x.precio_base) || 0}" data-precio></label>
        <span class="atr-step"><button type="button" class="icon-btn" data-menos aria-label="Uno menos de ${esc(x.nombre)}">−</button><input type="number" inputmode="numeric" min="0" max="200" value="0" data-n aria-label="Cuántos ${esc(x.nombre)}"><button type="button" class="icon-btn" data-mas aria-label="Uno más de ${esc(x.nombre)}">+</button></span>
      </li>`).join('')}</ul>
      <label class="field"><span>Forma de pago</span></label>${chips('forma_pago', PAGOS, 'efectivo')}
      <label class="field"><span>Lo lavó</span><select name="empleado_id">${empOptions(null, true)}</select></label>
      <label class="field"><span>Total que dice la libreta ($) <b class="req">opcional, para comparar</b></span><input name="libreta" type="number" inputmode="decimal" min="0" step="1" placeholder="Ej. 3000"></label>
      <div class="tiles"><div class="tile"><small>Autos</small><strong id="atrN">0</strong></div><div class="tile"><small>Total</small><strong id="atrT">$0</strong><em id="atrDif"></em></div></div>
      <p class="muted" style="font-size:.85rem">¿Unos pagaron con tarjeta y otros en efectivo? Guarda primero los de efectivo y luego captura los demás con la otra forma de pago.</p>
      <button class="btn btn--block" type="submit">Guardar</button></form>`);
    const f = $('#atrF', el);
    const filas = () => $$('.atr-fila', f).map(li => ({ sid: Number(li.dataset.s), n: Math.max(0, Math.floor(Number($('[data-n]', li).value) || 0)), precio: Number($('[data-precio]', li).value) || 0 }));
    const calc = () => {
      const fs = filas(), n = fs.reduce((a, x) => a + x.n, 0), t = fs.reduce((a, x) => a + x.n * x.precio, 0), lib = Number(f.libreta.value);
      $('#atrN', el).textContent = n; $('#atrT', el).textContent = money(t);
      const d = lib ? lib - t : 0;
      $('#atrDif', el).textContent = !f.libreta.value ? '' : Math.abs(d) < 0.5 ? '✅ Cuadra con la libreta' : d > 0 ? `Faltan ${money(d)} para la libreta` : `Te pasaste ${money(-d)} de la libreta`;
      $('[type=submit]', f).textContent = n ? `Guardar ${n} ${n === 1 ? 'lavado' : 'lavados'} del ${fmtDay(f.dia.value)}` : 'Guardar';
      return { fs, n, t };
    };
    f.addEventListener('click', e => {
      const b = e.target.closest('[data-mas],[data-menos]'); if (!b) return;
      const inp = $('[data-n]', b.closest('.atr-fila'));
      inp.value = Math.max(0, Math.min(200, (Number(inp.value) || 0) + (b.hasAttribute('data-mas') ? 1 : -1))); calc();
    });
    f.addEventListener('input', calc);
    // Lo que ya hay registrado ese día, para no meterlo dos veces
    let yaT = 0;
    const verYa = async () => {
      const d = f.dia.value; calc(); if (!d) return;
      const box = $('#atrYa', el); box.textContent = 'Revisando ese día…';
      const { data, error } = await todas(() => db.from('lavados').select('id,monto').gte('fecha', dayStart(d)).lt('fecha', dayStart(addDays(d, 1))).order('id'));
      if (f.dia.value !== d) return;
      if (error) { box.textContent = ''; return; }
      yaT = data.length;
      box.innerHTML = data.length ? `⚠️ El ${fmtDay(d)} ya tiene <b>${data.length} ${data.length === 1 ? 'lavado' : 'lavados'}</b> por <b>${money(data.reduce((a, x) => a + Number(x.monto), 0))}</b>. Captura solo lo que falta.` : `El ${fmtDay(d)} no tiene lavados registrados.`;
    };
    f.dia.addEventListener('change', verYa); verYa();
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const d = f.dia.value, { fs, n, t } = calc(), btn = $('[type=submit]', f);
      if (!d || d > ymd() || d < min) return toast('Elige un día de los últimos 3 meses', 'error');
      if (!n) return toast('Pon cuántos lavados hubo de cada servicio', 'error');
      if (yaT && !btn.dataset.armed) {   // ese día ya tenía registros: confirma para no duplicar
        btn.dataset.armed = '1'; btn.textContent = 'Ese día ya tenía lavados. ¿Agregar estos? Toca otra vez';
        setTimeout(() => { delete btn.dataset.armed; calc(); }, 4000);
        return;
      }
      // A mediodía de ese día, hora de Puebla; ya entregados (no aparecen como "en el local")
      const cuando = `${d}T12:00:00-06:00`;
      const rows = fs.flatMap(x => Array.from({ length: x.n }, () => ({
        fecha: cuando, entregado: cuando, servicio_id: x.sid, monto: x.precio, forma_pago: f.forma_pago.value,
        empleado_id: f.empleado_id.value || null, tipo_vehiculo: 'carro', notas: 'Capturado de la libreta',
      })));
      btn.disabled = true; btn.textContent = 'Guardando…';
      let { error } = await db.from('lavados').insert(rows);
      if (error && /entregado/.test(error.message || '')) ({ error } = await db.from('lavados').insert(rows.map(({ entregado, ...r }) => r)));   // falta placas.sql
      btn.disabled = false;
      if (error) { calc(); return fail(error); }
      close();
      toast(`✅ ${n} ${n === 1 ? 'lavado' : 'lavados'} del ${fmtDay(d)} por ${money(t)}`);
      despues ? despues(d) : go('caja', d);
    });
  };

  VIEWS.caja = async (fecha = ymd(), main) => {
    const d0 = dayStart(fecha), d1 = dayStart(addDays(fecha, 1));
    const movs = () => [
      todas(() => db.from('lavados').select('id,monto,forma_pago').gte('fecha', d0).lt('fecha', d1).order('id')),
      todas(() => db.from('ventas').select('id,total,forma_pago').gte('fecha', d0).lt('fecha', d1).order('id')),
      db.from('gastos').select('*').gte('fecha', d0).lt('fecha', d1).order('fecha'),
    ];
    const huella = (l, v, g) => JSON.stringify([l, v, g].map(r => r.data.map(x => [x.id, x.monto ?? x.total, x.forma_pago])));
    const [la, ve, ga, co, hist] = await Promise.all([
      ...movs(),
      db.from('cortes').select('*').eq('fecha', fecha).maybeSingle(),
      db.from('cortes').select('fecha,fondo_inicial,efectivo_contado,diferencia,lavados_total,ventas_total,gastos_total').order('fecha', { ascending: false }).limit(15),
    ]);
    for (const r of [la, ve, ga, co, hist]) if (r.error) throw r.error;
    const sumBy = (rows, key, pago) => rows.filter(r => !pago || r.forma_pago === pago).reduce((s, r) => s + Number(r[key]), 0);
    const L = la.data, V = ve.data, G = ga.data, corte = co.data;
    const tot = { lav: sumBy(L, 'monto'), ven: sumBy(V, 'total'), gas: sumBy(G, 'monto') };
    const porPago = Object.keys(PAGOS).map(k => ({ k, lav: sumBy(L, 'monto', k), ven: sumBy(V, 'total', k), gas: sumBy(G, 'monto', k) }));
    const efe = porPago[0];   // efectivo
    const ayer = hist.data.find(h => h.fecha < fecha);
    // ¿Se registró o borró algo después de cerrar? El corte guardado ya no cuadra con el día
    const igual = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;
    const movido = corte && !(igual(corte.lavados_total, tot.lav) && igual(corte.ventas_total, tot.ven) && igual(corte.gastos_total, tot.gas)
      && igual(corte.efectivo_esperado, Number(corte.fondo_inicial) + efe.lav + efe.ven - efe.gas));
    main.innerHTML = `
      <div class="view-head"><h1>Caja</h1></div>
      <div class="datebar">
        <button class="icon-btn" type="button" data-shift="-1" aria-label="Día anterior"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button>
        <input type="date" value="${fecha}" max="${ymd()}" aria-label="Fecha">
        <button class="icon-btn" type="button" data-shift="1" aria-label="Día siguiente" ${fecha >= ymd() ? 'disabled' : ''}><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button>
        <button class="btn btn--sm btn--glass" type="button" data-shift="0">Hoy</button>
      </div>
      ${fecha < ymd() ? `<p class="card atr-aviso"><span>${L.length ? '¿Faltó anotar algo de este día?' : 'Este día no tiene lavados registrados.'}</span> <button type="button" class="btn btn--sm" id="capDia">📒 Capturar lavados de este día</button></p>` : ''}
      <div class="tiles">
        <div class="tile"><small>Lavados</small><strong>${money(tot.lav)}</strong><em>${L.length} autos</em></div>
        <div class="tile"><small>Productos</small><strong>${money(tot.ven)}</strong><em>${V.length} ventas</em></div>
        <div class="tile"><small>Gastos</small><strong>${money(tot.gas)}</strong></div>
        <div class="tile"><small>Queda del día</small><strong>${money(tot.lav + tot.ven - tot.gas)}</strong></div>
      </div>
      <section class="card"><h2>Por forma de pago</h2><div class="table-wrap"><table><thead><tr><th></th><th class="num">Lavados</th><th class="num">Productos</th><th class="num">Gastos</th><th class="num">Neto</th></tr></thead><tbody>
        ${porPago.map(p => `<tr><td>${PAGOS[p.k]}</td><td class="num">${money(p.lav)}</td><td class="num">${money(p.ven)}</td><td class="num">${money(p.gas)}</td><td class="num"><strong>${money(p.lav + p.ven - p.gas)}</strong></td></tr>`).join('')}
      </tbody></table></div></section>

      <section class="card"><div class="view-head" style="margin-bottom:8px"><h2 style="margin:0">Gastos</h2><button class="btn btn--sm" type="button" id="nuevoGasto">+ Gasto</button></div>
        ${G.length ? `<ul class="list">${G.map(g => `<li class="item" data-g="${g.id}">
          <span class="item__time">${new Date(g.fecha).toLocaleTimeString('es-MX', { timeZone: C.ZONA, hour: 'numeric', minute: '2-digit' })}</span>
          <div class="item__main"><strong>${esc(g.concepto)}</strong><small>${CATEGORIAS[g.categoria]} · ${PAGOS[g.forma_pago]}</small></div>
          <div class="item__side">${money(g.monto)}</div>
          <div class="item__actions"><button type="button" class="btn btn--sm btn--danger" data-del>Borrar</button></div></li>`).join('')}</ul>` : '<p class="empty">Sin gastos este día.</p>'}</section>

      <section class="card" id="corte"><h2>Corte de caja</h2>
        ${corte ? `
          ${movido ? `<p class="card card--alerta" id="movido" style="padding:12px 14px">⚠️ Hubo movimientos después de cerrar. Con lo registrado ahora debería haber <b>${money(Number(corte.fondo_inicial) + efe.lav + efe.ven - efe.gas)}</b> en efectivo. Toca “Rehacer corte” para que cuadre.</p>` : ''}
          <div class="tiles" style="margin-bottom:10px">
            <div class="tile"><small>Debía haber</small><strong>${money(corte.efectivo_esperado)}</strong></div>
            <div class="tile"><small>Se contó</small><strong>${money(corte.efectivo_contado)}</strong></div>
            <div class="tile"><small>Diferencia</small><strong class="${Number(corte.diferencia) < 0 ? 'neg' : Number(corte.diferencia) > 0 ? 'pos' : ''}">${Number(corte.diferencia) > 0 ? '+' : ''}${money(corte.diferencia)}</strong><em>${Number(corte.diferencia) === 0 ? 'Cuadra exacto' : Number(corte.diferencia) < 0 ? 'Falta dinero' : 'Sobra dinero'}</em></div>
          </div>
          <p class="muted">Fondo inicial ${money(corte.fondo_inicial)} · cerrado ${fmtStamp(corte.creado)}${corte.notas ? ' · “' + esc(corte.notas) + '”' : ''}</p>
          <button class="btn btn--sm btn--danger" type="button" id="reabrir">Rehacer corte</button>`
        : `<form id="cf">
          <p class="muted" style="margin-top:0">Efectivo que entró: ${money(efe.lav + efe.ven)} · gastos en efectivo: ${money(efe.gas)}</p>
          <div class="grid2">
            <label class="field"><span>Fondo inicial ($)</span><input name="fondo" type="number" min="0" step="1" inputmode="decimal" value="${ayer ? Number(ayer.fondo_inicial) : 0}" required></label>
            <label class="field"><span>Efectivo contado ($)</span><input name="contado" type="number" min="0" step="0.5" inputmode="decimal" required placeholder="Lo que hay en la caja"></label>
          </div>
          <div class="tiles"><div class="tile"><small>Debe haber</small><strong id="esp">—</strong></div><div class="tile"><small>Diferencia</small><strong id="dif">—</strong></div></div>
          <label class="field"><span>Notas</span><input name="notas" maxlength="500" placeholder="Ej. faltan $20 de cambio"></label>
          <button class="btn btn--block" type="submit">Cerrar caja de ${fmtDay(fecha)}</button></form>`}
      </section>

      <section class="card"><h2>Cortes recientes</h2>${hist.data.length ? `<div class="table-wrap"><table><thead><tr><th>Día</th><th class="num">Entradas</th><th class="num">Gastos</th><th class="num">Contado</th><th class="num">Diferencia</th></tr></thead><tbody>
        ${hist.data.map(h => `<tr data-day="${h.fecha}" style="cursor:pointer"><td>${fmtDay(h.fecha)}</td><td class="num">${money(Number(h.lavados_total) + Number(h.ventas_total))}</td><td class="num">${money(h.gastos_total)}</td><td class="num">${money(h.efectivo_contado)}</td>
          <td class="num ${Number(h.diferencia) < 0 ? 'neg' : Number(h.diferencia) > 0 ? 'pos' : ''}">${Number(h.diferencia) > 0 ? '+' : ''}${money(h.diferencia)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Aún no hay cortes.</p>'}</section>`;

    $$('[data-shift]', main).forEach(b => b.addEventListener('click', () => go('caja', b.dataset.shift === '0' ? ymd() : addDays(fecha, Number(b.dataset.shift)))));
    $('.datebar input', main).addEventListener('change', e => e.target.value && go('caja', e.target.value));
    $$('tr[data-day]', main).forEach(tr => tr.addEventListener('click', () => go('caja', tr.dataset.day)));
    $('#capDia', main)?.addEventListener('click', () => capturarDia(fecha));

    const cf = $('#cf');
    if (cf) {
      const esperado = () => (Number(cf.fondo.value) || 0) + efe.lav + efe.ven - efe.gas;
      const calc = () => {
        $('#esp').textContent = money(esperado());
        if (cf.contado.value === '') { $('#dif').textContent = '—'; $('#dif').className = ''; return; }
        const d = Number(cf.contado.value) - esperado();
        $('#dif').textContent = (d > 0 ? '+' : '') + money(d); $('#dif').className = d < 0 ? 'neg' : d > 0 ? 'pos' : '';
      };
      cf.addEventListener('input', calc); calc();
      cf.addEventListener('submit', async e => {
        e.preventDefault();
        // Si alguien registró algo mientras contabas, primero se actualizan los números
        const btn = $('[type=submit]', cf); btn.disabled = true;
        const [l2, v2, g2] = await Promise.all(movs());
        const mal = l2.error || v2.error || g2.error;
        if (mal) { btn.disabled = false; return fail(mal); }
        if (huella(l2, v2, g2) !== huella(la, ve, ga)) { toast('Entraron movimientos nuevos mientras contabas. Revisa los números y cierra otra vez.', 'error'); return go('caja', fecha); }
        const { error } = await db.from('cortes').insert({
          fecha, fondo_inicial: Number(cf.fondo.value) || 0, lavados_total: tot.lav, ventas_total: tot.ven, gastos_total: tot.gas,
          tarjeta: porPago[1].lav + porPago[1].ven, transferencia: porPago[2].lav + porPago[2].ven,
          efectivo_esperado: esperado(), efectivo_contado: Number(cf.contado.value), notas: cf.notas.value.trim() || null,
        });
        btn.disabled = false;
        if (error) { if (error.code === '23505') { toast('Este día ya tenía corte', 'error'); return go('caja', fecha); } return fail(error); }
        toast('Caja cerrada'); go('caja', fecha);
      });
    }
    $('#reabrir')?.addEventListener('click', e => confirmTwice(e.currentTarget, async () => {
      const { error } = await db.from('cortes').delete().eq('id', corte.id); if (error) return fail(error); toast('Corte borrado: vuelve a hacerlo'); go('caja', fecha);
    }));
    main.addEventListener('click', e => {
      const b = e.target.closest('[data-del]'); if (!b) return;
      const id = Number(b.closest('[data-g]').dataset.g);
      confirmTwice(b, async () => { const { error } = await db.from('gastos').delete().eq('id', id); if (error) return fail(error); toast('Gasto borrado'); go('caja', fecha); });
    });
    $('#nuevoGasto').addEventListener('click', () => {
      const { el, close } = sheet('Nuevo gasto', `<form>
        <label class="field"><span>Concepto</span><input name="concepto" required minlength="2" maxlength="120" placeholder="Ej. Garrafón de jabón, sueldo de Juan"></label>
        <div class="grid2"><label class="field"><span>Monto ($)</span><input name="monto" type="number" min="1" step="0.5" required inputmode="decimal"></label>
        <label class="field"><span>Categoría</span><select name="categoria">${Object.entries(CATEGORIAS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label></div>
        <label class="field"><span>Pagado con</span></label>${chips('forma_pago', PAGOS, 'efectivo')}
        <button class="btn btn--block">Guardar gasto</button></form>`);
      $('form', el).addEventListener('submit', async e => {
        e.preventDefault(); const f = e.target;
        const fechaGasto = fecha === ymd() ? new Date().toISOString() : new Date(fecha + 'T12:00:00-06:00').toISOString();
        const { error } = await db.from('gastos').insert({ concepto: f.concepto.value.trim(), monto: Number(f.monto.value), categoria: f.categoria.value, forma_pago: f.forma_pago.value, fecha: fechaGasto });
        if (error) return fail(error);
        close(); toast('Gasto guardado'); go('caja', fecha);
      });
    });
  };

  // =========================================================
  // REPORTES (admin)
  // =========================================================
  const rango = (preset, d1, d2) => {
    const hoy = ymd(), [y, m] = hoy.split('-').map(Number);
    if (preset === 'hoy') return [hoy, hoy];
    if (preset === '7') return [addDays(hoy, -6), hoy];
    if (preset === '30') return [addDays(hoy, -29), hoy];
    if (preset === 'mes') return [`${y}-${String(m).padStart(2, '0')}-01`, hoy];
    if (preset === 'mesant') { const a = new Date(y, m - 2, 1, 12), b = new Date(y, m - 1, 0, 12); return [ymd(a), ymd(b)]; }
    return [d1 || addDays(hoy, -6), d2 || hoy];
  };
  VIEWS.reportes = async (q = { preset: '7' }, main) => {
    const [desde, hasta] = rango(q.preset, q.desde, q.hasta);
    const [la, ci, ve, ga] = await Promise.all([
      todas(() => db.from('lavados').select('id,fecha,monto,forma_pago,servicio_id,empleado_id,tipo_vehiculo').gte('fecha', dayStart(desde)).lt('fecha', dayStart(addDays(hasta, 1))).order('id')),
      todas(() => db.from('citas').select('id,origen,estado').gte('fecha', desde).lte('fecha', hasta).order('id')),
      todas(() => db.from('ventas').select('id,fecha,total,forma_pago').gte('fecha', dayStart(desde)).lt('fecha', dayStart(addDays(hasta, 1))).order('id')),
      todas(() => db.from('gastos').select('id,monto').gte('fecha', dayStart(desde)).lt('fecha', dayStart(addDays(hasta, 1))).order('id')),
    ]);
    for (const r of [la, ci, ve, ga]) if (r.error) throw r.error;
    const vendido = (ve.data || []).reduce((s, v) => s + Number(v.total), 0), gastado = (ga.data || []).reduce((s, g) => s + Number(g.monto), 0);
    const L = la.data, total = L.reduce((s, l) => s + Number(l.monto), 0);
    const group = key => {
      const m = new Map();
      L.forEach(l => { const k = key(l); const g = m.get(k) || { n: 0, sum: 0 }; g.n++; g.sum += Number(l.monto); m.set(k, g); });
      return [...m.entries()].sort((a, b) => b[1].sum - a[1].sum);
    };
    // Serie por día (o por mes si el rango es largo)
    const days = []; for (let d = desde; d <= hasta; d = addDays(d, 1)) days.push(d);
    const monthly = days.length > 62;
    const bucket = iso => { const d = ymd(new Date(iso)); return monthly ? d.slice(0, 7) : d; };
    const keys = monthly ? [...new Set(days.map(d => d.slice(0, 7)))] : days;
    const perKey = new Map(keys.map(k => [k, { n: 0, lav: 0, ven: 0, sum: 0 }]));
    L.forEach(l => { const g = perKey.get(bucket(l.fecha)); if (g) { g.n++; g.lav += Number(l.monto); g.sum += Number(l.monto); } });
    ve.data.forEach(v => { const g = perKey.get(bucket(v.fecha)); if (g) { g.ven += Number(v.total); g.sum += Number(v.total); } });   // mismos ingresos que Resumen y Caja
    const points = keys.map(k => ({ k, ...perKey.get(k),
      label: monthly ? new Date(k + '-15T12:00:00').toLocaleDateString('es-MX', { month: 'short', year: '2-digit' }) : new Date(k + 'T12:00:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }) }));
    const web = ci.data.filter(c => c.origen === 'web').length, noVino = ci.data.filter(c => c.estado === 'no_vino').length;
    const breakdown = (title, rows, name, col = 'Autos') => {
      const total = rows.reduce((s, [, g]) => s + g.sum, 0);
      const max = Math.max(1, ...rows.map(([, g]) => g.sum));
      return `<section class="card"><h2>${title}</h2>${rows.length ? `<div class="table-wrap"><table><thead><tr><th></th><th class="num">${col}</th><th class="num">Ingresos</th><th class="num">%</th><th></th></tr></thead><tbody>
        ${rows.map(([k, g]) => `<tr><td>${esc(name(k))}</td><td class="num">${g.n}</td><td class="num">${money(g.sum)}</td><td class="num">${total ? Math.round(g.sum / total * 100) : 0}%</td>
        <td class="bar-cell"><i style="width:${(g.sum / max * 100).toFixed(1)}%"></i></td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Sin datos.</p>'}</section>`;
    };
    const porPago = Object.keys(PAGOS).map(k => {
      const a = L.filter(l => l.forma_pago === k), b = ve.data.filter(v => v.forma_pago === k);
      return [k, { n: a.length + b.length, sum: a.reduce((s, l) => s + Number(l.monto), 0) + b.reduce((s, v) => s + Number(v.total), 0) }];
    }).filter(([, g]) => g.n).sort((a, b) => b[1].sum - a[1].sum);
    const P = { hoy: 'Hoy', 7: '7 días', 30: '30 días', mes: 'Este mes', mesant: 'Mes pasado', custom: 'Fechas' };
    main.innerHTML = `
      <div class="view-head"><h1>Reportes</h1><button class="btn btn--sm btn--glass" type="button" id="rcsv">Descargar CSV</button></div>
      <div class="seg" role="group" aria-label="Periodo" style="margin-bottom:12px;flex-wrap:wrap">${Object.entries(P).map(([k, v]) => `<button type="button" data-p="${k}" aria-pressed="${k === q.preset}">${v}</button>`).join('')}</div>
      <form class="filters" id="rf" ${q.preset === 'custom' ? '' : 'hidden'}>
        <label class="field"><span>Desde</span><input type="date" name="desde" value="${desde}"></label>
        <label class="field"><span>Hasta</span><input type="date" name="hasta" value="${hasta}"></label>
      </form>
      <p class="muted" style="margin:0 0 12px">${fmtDay(desde)} – ${fmtDay(hasta)}</p>
      <div class="tiles">
        <div class="tile"><small>Ingresos por lavados</small><strong>${money(total)}</strong></div>
        <div class="tile"><small>Autos lavados</small><strong>${L.length}</strong></div>
        <div class="tile"><small>Ticket promedio</small><strong>${money(L.length ? total / L.length : 0)}</strong></div>
        <div class="tile"><small>Citas desde la web</small><strong>${web}</strong><em>${noVino} no vinieron</em></div>
        <div class="tile"><small>Productos vendidos</small><strong>${money(vendido)}</strong></div>
        <div class="tile"><small>Gastos</small><strong>${money(gastado)}</strong></div>
        <div class="tile"><small>Queda (todo − gastos)</small><strong>${money(total + vendido - gastado)}</strong></div>
      </div>
      <section class="card">
        <div class="view-head" style="margin-bottom:8px"><h2 style="margin:0">Ingresos por ${monthly ? 'mes' : 'día'}</h2>
          <div class="seg"><button type="button" data-cv="chart" aria-pressed="true">Gráfica</button><button type="button" data-cv="table" aria-pressed="false">Tabla</button></div></div>
        <div class="chart" id="chart"></div>
        <div class="table-wrap" id="chartTable" hidden><table><thead><tr><th>${monthly ? 'Mes' : 'Día'}</th><th class="num">Autos</th><th class="num">Lavados</th><th class="num">Productos</th><th class="num">Total</th></tr></thead>
          <tbody>${points.map(p => `<tr><td>${esc(p.label)}</td><td class="num">${p.n}</td><td class="num">${money(p.lav)}</td><td class="num">${money(p.ven)}</td><td class="num">${money(p.sum)}</td></tr>`).join('')}</tbody></table></div>
      </section>
      ${breakdown('Por servicio', group(l => l.servicio_id), servName)}
      ${breakdown('Por empleado', group(l => l.empleado_id), empName)}
      ${breakdown('Por forma de pago (lavados y productos)', porPago, k => PAGOS[k], 'Cobros')}
      ${breakdown('Por tipo de vehículo', group(l => l.tipo_vehiculo), k => TIPOS[k])}`;
    $$('[data-p]', main).forEach(b => b.addEventListener('click', () => go('reportes', { preset: b.dataset.p, desde, hasta })));
    $('#rf').addEventListener('change', e => go('reportes', { preset: 'custom', desde: e.currentTarget.desde.value, hasta: e.currentTarget.hasta.value }));
    $$('[data-cv]', main).forEach(b => b.addEventListener('click', () => {
      $$('[data-cv]', main).forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      $('#chart').hidden = b.dataset.cv !== 'chart'; $('#chartTable').hidden = b.dataset.cv !== 'table';
    }));
    $('#rcsv').addEventListener('click', () => downloadCsv(`reporte_${desde}_a_${hasta}.csv`, [
      [monthly ? 'Mes' : 'Día', 'Autos', 'Lavados', 'Productos', 'Total'], ...points.map(p => [p.k, p.n, p.lav, p.ven, p.sum]),
    ]));
    drawBars($('#chart'), points);
  };

  // Gráfica de barras: una serie (dorado), barras delgadas con punta redondeada,
  // cuadrícula discreta, detalle al pasar el dedo o el mouse.
  function drawBars(el, points) {
    const W = Math.max(280, el.clientWidth), H = 220, pl = 44, pb = 24, pt = 10;
    const max = Math.max(...points.map(p => p.sum), 0);
    const step = (() => { const raw = (max || 100) / 4, p = 10 ** Math.floor(Math.log10(raw)); return Math.ceil(raw / p) * p; })();
    const top = step * 4, iw = W - pl, ih = H - pb - pt, n = points.length;
    const slot = iw / n, bw = Math.max(2, Math.min(28, slot - 2));
    const y = v => pt + ih - (v / top) * ih;
    const every = Math.ceil(n / Math.max(2, Math.floor(iw / 56)));
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Ingresos por periodo"><g class="grid">`;
    for (let i = 0; i <= 4; i++) svg += `<line x1="${pl}" x2="${W}" y1="${y(step * i)}" y2="${y(step * i)}"/>`;
    svg += '</g><g class="axis">';
    for (let i = 0; i <= 4; i++) svg += `<text x="${pl - 6}" y="${y(step * i) + 3}" text-anchor="end">${moneyShort(step * i)}</text>`;
    points.forEach((p, i) => { if (i % every === 0) svg += `<text x="${pl + slot * i + slot / 2}" y="${H - 6}" text-anchor="middle">${esc(p.label)}</text>`; });
    svg += '</g>';
    points.forEach((p, i) => {
      const x = pl + slot * i + (slot - bw) / 2, h = Math.max(0, ih - (y(p.sum) - pt)), yy = pt + ih - h, r = Math.min(4, bw / 2, h);
      svg += `<rect class="hit" x="${pl + slot * i}" y="${pt}" width="${slot}" height="${ih}" data-i="${i}"/>`;
      if (h > 0) svg += `<path class="bar${p.sum === max && max > 0 ? ' is-max' : ''}" data-b="${i}" d="M${x},${yy + h} V${yy + r} Q${x},${yy} ${x + r},${yy} H${x + bw - r} Q${x + bw},${yy} ${x + bw},${yy + r} V${yy + h} Z"/>`;
    });
    svg += '</svg><div class="chart__tip"></div>';
    el.innerHTML = svg;
    const tip = $('.chart__tip', el);
    const showTip = i => {
      const p = points[i]; if (!p) return;
      $$('.bar', el).forEach(b => b.classList.toggle('is-hover', b.dataset.b === String(i)));
      tip.innerHTML = `${esc(p.label)} · ${money(p.sum)} · ${p.n} autos`;
      const rect = el.getBoundingClientRect(), s = rect.width / W;
      tip.style.left = Math.min(rect.width - 70, Math.max(70, (pl + slot * i + slot / 2) * s)) + 'px';
      tip.style.top = (y(p.sum) * s) + 'px'; tip.classList.add('is-on');
    };
    $$('.hit', el).forEach(h => {
      h.addEventListener('pointerenter', () => showTip(Number(h.dataset.i)));
      h.addEventListener('pointerdown', () => showTip(Number(h.dataset.i)));
    });
    el.addEventListener('pointerleave', () => { tip.classList.remove('is-on'); $$('.bar', el).forEach(b => b.classList.remove('is-hover')); });
  }

  // =========================================================
  // EMPLEADOS (admin)
  // =========================================================
  VIEWS.empleados = async (_arg, main) => {
    await loadCatalogs();
    const { data: pend, error } = await db.rpc('cuentas_pendientes');
    if (error) throw error;
    main.innerHTML = `
      <div class="view-head"><h1>Empleados</h1><button class="btn btn--sm" type="button" id="nuevoEmp">+ Nuevo</button></div>
      ${pend.length ? `<section class="card"><h2>Cuentas por aprobar</h2><p class="muted" style="margin-top:-6px">Personas que crearon su acceso en el sistema.</p><ul class="list">${pend.map(p => `
        <li class="item" style="grid-template-columns:1fr auto"><div class="item__main"><strong>${esc(p.email)}</strong><small>${fmtStamp(p.creada)}</small></div>
        <button class="btn btn--sm" type="button" data-aprobar="${p.user_id}" data-email="${esc(p.email)}">Dar acceso</button></li>`).join('')}</ul></section>` : ''}
      <section class="card"><h2>Equipo</h2>${S.empleados.length ? `<ul class="list">${S.empleados.map(e => `
        <li class="item" style="grid-template-columns:1fr auto${e.activo ? '' : ';opacity:.5'}"><div class="item__main"><strong>${esc(e.nombre)}</strong>
          <small>${e.rol === 'admin' ? 'Administrador' : 'Empleado'} · ${e.user_id ? 'con acceso' : 'sin acceso al sistema'}${e.telefono ? ' · ' + esc(e.telefono) : ''}${e.activo ? '' : ' · inactivo'}</small></div>
          <button class="btn btn--sm btn--glass" type="button" data-edit="${e.id}">Editar</button></li>`).join('')}</ul>` : '<p class="empty">Aún no hay empleados.</p>'}</section>`;
    $('#nuevoEmp').addEventListener('click', () => empForm(null, pend));
    $$('[data-edit]', main).forEach(b => b.addEventListener('click', () => empForm(S.empleados.find(e => e.id === b.dataset.edit), pend)));
    $$('[data-aprobar]', main).forEach(b => b.addEventListener('click', () => {
      // Si la persona ya estaba en el equipo sin cuenta, se le liga (no se duplica en reportes ni asistencia)
      const id = b.dataset.aprobar, correo = b.dataset.email, sin = S.empleados.filter(e => e.activo && !e.user_id);
      if (!sin.length) return empForm(null, pend, id, correo);
      const { el, close } = sheet('¿De quién es esta cuenta?', `<p class="muted" style="margin-top:0">${esc(correo)}</p>
        ${sin.map(e => `<button type="button" class="btn btn--glass btn--block" data-quien="${e.id}" style="margin-bottom:8px">${esc(e.nombre)}</button>`).join('')}
        <button type="button" class="btn btn--block" data-quien="">Es una persona nueva</button>`);
      el.addEventListener('click', ev => {
        const x = ev.target.closest('[data-quien]'); if (!x) return;
        close(); empForm(S.empleados.find(e => e.id === x.dataset.quien) || null, pend, id, correo);
      });
    }));
  };
  const empForm = (emp, pend, linkId = '', email = '') => {
    const accounts = pend.map(p => `<option value="${p.user_id}" ${p.user_id === linkId ? 'selected' : ''}>${esc(p.email)}</option>`).join('');
    const { el, close } = sheet(emp ? 'Editar empleado' : 'Nuevo empleado', `<form>
      <label class="field"><span>Nombre</span><input name="nombre" required minlength="2" maxlength="80" value="${esc(emp?.nombre || (email ? email.split('@')[0] : ''))}"></label>
      <label class="field"><span>Teléfono</span><input name="telefono" type="tel" maxlength="20" value="${esc(emp?.telefono || '')}"></label>
      <label class="field"><span>Rol</span></label>${chips('rol', { empleado: 'Empleado', admin: 'Administrador' }, emp?.rol || 'empleado')}
      <label class="field"><span>Acceso al sistema</span><select name="user_id">
        ${emp?.user_id ? '<option value="__keep" selected>Mantener su cuenta actual</option><option value="">Quitar acceso</option>' : '<option value="">Sin acceso (solo aparece en reportes)</option>'}
        ${accounts}</select></label>
      ${'checa' in (emp || S.empleados[0] || {}) ? `<label class="field"><span>Checar entrada y salida</span></label>${chips('checa', { true: 'Obligatorio', false: 'No tiene que checar' }, String(emp ? emp.checa !== false : true))}` : ''}
      ${emp ? chips('activo', { true: 'Activo', false: 'Inactivo' }, String(emp.activo)) : ''}
      <button class="btn btn--block">Guardar</button></form>`);
    $('form', el).addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target;
      const row = { nombre: f.nombre.value.trim(), telefono: f.telefono.value.trim() || null, rol: f.rol.value };
      if (f.user_id.value !== '__keep') row.user_id = f.user_id.value || null;
      if (emp) row.activo = f.activo.value === 'true';
      if (f.checa) row.checa = f.checa.value === 'true';
      if (emp && emp.id === S.me.id && (row.rol !== 'admin' || row.activo === false || row.user_id === null)) {
        toast('No puedes quitarte tu propio acceso de administrador', 'error'); return;
      }
      const { error } = emp ? await db.from('empleados').update(row).eq('id', emp.id) : await db.from('empleados').insert(row);
      if (error) return fail(error);
      close(); toast('Guardado');
      if (emp && emp.id === S.me.id && f.checa) S.me.checa = row.checa;
      go('empleados');
    });
  };

  // =========================================================
  // HORARIOS (todos ven; admin edita)
  // =========================================================
  VIEWS.horarios = async (_arg, main) => {
    await loadCatalogs();
    const { data, error } = await db.from('horarios').select('*');
    if (error) throw error;
    const emps = S.empleados.filter(e => e.activo);
    const cell = (e, d) => {
      const h = data.find(x => x.empleado_id === e.id && x.dia_semana === d);
      const txt = h ? `${fmtTime(h.hora_inicio)}<br>${fmtTime(h.hora_fin)}` : 'Descanso';
      return `<div class="week__day ${h ? '' : 'is-off'}"><b>${DIAS_C[d]}</b>${S.isAdmin ? `<button type="button" data-h="${e.id}:${d}">${txt}</button>` : `<span>${txt}</span>`}</div>`;
    };
    main.innerHTML = `
      <div class="view-head"><h1>Horarios</h1>${S.isAdmin ? '<span class="muted">Toca un día para cambiarlo</span>' : ''}</div>
      ${emps.length ? emps.map(e => `<section class="card"><h2>${esc(e.nombre)}${e.id === S.me.id ? ' (tú)' : ''}</h2>
        <div class="week">${[1, 2, 3, 4, 5, 6, 0].map(d => cell(e, d)).join('')}</div></section>`).join('') : '<p class="empty">Aún no hay empleados.</p>'}`;
    $$('[data-h]', main).forEach(b => b.addEventListener('click', () => {
      const [eid, d] = b.dataset.h.split(':'); const dia = Number(d);
      const h = data.find(x => x.empleado_id === eid && x.dia_semana === dia);
      const { el, close } = sheet(`${empName(eid)} · ${DIAS[dia]}`, `<form>
        ${chips('trabaja', { si: 'Trabaja', no: 'Descansa' }, h ? 'si' : 'no')}
        <div class="grid2"><label class="field"><span>Entrada</span><input name="ini" type="time" value="${h?.hora_inicio?.slice(0, 5) || '08:00'}"></label>
        <label class="field"><span>Salida</span><input name="fin" type="time" value="${h?.hora_fin?.slice(0, 5) || '18:00'}"></label></div>
        <label class="check" style="display:flex;gap:.5rem;margin-bottom:14px"><input type="checkbox" name="todos"> <span class="muted">Aplicar igual de lunes a sábado</span></label>
        <button class="btn btn--block">Guardar</button></form>`);
      $('form', el).addEventListener('submit', async e => {
        e.preventDefault(); const f = e.target;
        const dias = f.todos.checked ? [1, 2, 3, 4, 5, 6] : [dia];
        let error;
        if (f.trabaja.value === 'si') {
          if (f.fin.value <= f.ini.value) { toast('La salida debe ser después de la entrada', 'error'); return; }
          ({ error } = await db.from('horarios').upsert(dias.map(dd => ({ empleado_id: eid, dia_semana: dd, hora_inicio: f.ini.value, hora_fin: f.fin.value })), { onConflict: 'empleado_id,dia_semana' }));
        } else {
          ({ error } = await db.from('horarios').delete().eq('empleado_id', eid).in('dia_semana', dias));
        }
        if (error) return fail(error);
        close(); toast('Horario guardado'); go('horarios');
      });
    }));
  };

  // =========================================================
  // AJUSTES (admin): horario de citas y servicios
  // =========================================================
  // =========================================================
  // MI PÁGINA (editor de la página principal)
  // =========================================================
  const ETIQUETAS = { '': 'Sin etiqueta', 'Promoción': 'Promoción', 'Aviso': 'Aviso', 'Nuevo': 'Nuevo' };
  const BOTONES = { '': 'Sin botón', agendar: 'Agendar cita', whatsapp: 'Escribir por WhatsApp', precios: 'Ver precios', otro: 'Otro enlace' };
  const BOTON_URL = { agendar: 'agendar.html', whatsapp: `https://wa.me/${(window.APP_CONFIG || {}).WHATSAPP || '522215689753'}`, precios: 'precios.html' };
  const BOTON_TXT = { agendar: 'Agendar cita', whatsapp: 'Escríbenos', precios: 'Ver precios' };
  // Achica la foto antes de subirla (las del celular pesan mucho)
  const achicarFoto = file => new Promise((res, rej) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      c.toBlob(b => b ? res(b) : rej(new Error('No se pudo leer la foto')), 'image/jpeg', 0.85);
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Esa foto no se pudo abrir')); };
    img.src = url;
  });
  const subirFoto = async file => {
    const blob = await achicarFoto(file);
    const path = `pub/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    const { error } = await db.storage.from('pagina').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
    if (error) throw error;
    return db.storage.from('pagina').getPublicUrl(path).data.publicUrl;
  };
  const borrarFoto = url => {
    const i = (url || '').indexOf('/pagina/'); if (i < 0) return;
    db.storage.from('pagina').remove([url.slice(i + 8)]).catch(() => {});
  };
  const faltaSql = e => /publicaciones|aviso|bucket|schema cache|does not exist/i.test(e?.message || '');

  VIEWS.pagina = async (_arg, main) => {
    const [aj, pub] = await Promise.all([
      db.from('ajustes').select('*').eq('id', 1).single(),
      db.from('publicaciones').select('*').order('fijado', { ascending: false }).order('creado', { ascending: false }),
    ]);
    if (aj.error) throw aj.error;
    const a = aj.data, sinTabla = !!pub.error, pubs = pub.data || [];
    const conSitio = 'sitio_estilo' in a;
    const sit = { estilo: a.sitio_estilo || 'apple', color: a.sitio_color || 'dorado', modo: a.sitio_modo || 'oscuro' };
    const hoy = ymd();
    const estado = p => !p.activo ? ['Oculta', 'cancelada'] : p.vence && p.vence < hoy ? ['Vencida', 'no_vino'] : ['Publicada', 'atendida'];
    main.innerHTML = `
      <div class="view-head"><div><h1>Mi página</h1><p class="muted">Lo que cambies aquí se ve al momento en la página de 825 AutoSpa.</p></div>
        <a class="btn btn--sm btn--glass" href="../" target="_blank" rel="noopener">Ver mi página ↗</a></div>
      ${sinTabla || !('aviso' in a) ? `<section class="card card--alerta"><h2>Falta un paso para activar el editor</h2>
        <p class="muted" style="margin-top:0">Hay que correr una sola vez el archivo <b>supabase/pagina.sql</b> en Supabase (SQL Editor &gt; Run). Mientras tanto ya puedes cambiar el horario.</p></section>` : ''}

      <section class="card" id="pubs"><div class="view-head" style="margin-bottom:8px"><h2 style="margin:0">Publicaciones</h2><button class="btn btn--sm" type="button" id="nuevaPub" ${sinTabla ? 'disabled' : ''}>+ Publicar</button></div>
        <p class="muted" style="margin-top:0">Promociones, avisos o novedades. Salen en la página principal, con foto si quieres.</p>
        ${pubs.length ? `<ul class="list">${pubs.map(p => { const [t, c] = estado(p); return `<li class="item pub" data-p="${p.id}">
          ${p.imagen_url ? `<img class="pub__img" src="${esc(p.imagen_url)}" alt="" loading="lazy">` : '<span class="pub__img pub__img--none" aria-hidden="true">📣</span>'}
          <div class="item__main"><strong>${p.fijado ? '📌 ' : ''}${esc(p.titulo)}</strong>
            <small>${p.etiqueta ? esc(p.etiqueta) + ' · ' : ''}${p.vence ? 'Hasta el ' + fmtDay(p.vence) : 'Sin fecha de fin'}</small></div>
          <span class="badge badge--${c}">${t}</span>
          <div class="item__actions"><button class="btn btn--sm btn--glass" type="button" data-a="editar">Editar</button>
            <button class="btn btn--sm btn--glass" type="button" data-a="ver">${p.activo ? 'Ocultar' : 'Mostrar'}</button>
            <button class="btn btn--sm btn--danger" type="button" data-a="borrar">Borrar</button></div></li>`; }).join('')}</ul>`
          : `<p class="empty">${sinTabla ? 'Disponible al correr el paso de arriba.' : 'Aún no hay publicaciones. Toca “+ Publicar” para poner la primera.'}</p>`}
      </section>

      <form class="card" id="avisoF"><h2>Aviso destacado</h2>
        <p class="muted" style="margin-top:0">Una franja corta arriba de todas las páginas. Ej.: “Este lunes 16 cerramos a las 2 pm”.</p>
        <label class="field"><span>Texto del aviso</span><input name="aviso" maxlength="200" value="${esc(a.aviso || '')}" placeholder="Escribe el aviso" ${'aviso' in a ? '' : 'disabled'}></label>
        <label class="check"><input type="checkbox" name="aviso_activo" ${a.aviso_activo ? 'checked' : ''} ${'aviso' in a ? '' : 'disabled'}> Mostrar el aviso en la página</label>
        <button class="btn btn--block" ${'aviso' in a ? '' : 'disabled'}>Guardar aviso</button></form>

      <form class="card" id="horF"><h2>Horario</h2>
        <p class="muted" style="margin-top:0">Se actualiza en la página (pie de página, Ubicación y “Abierto ahora”) y en las horas para agendar.</p>
        <div class="grid2"><label class="field"><span>Abre</span><input type="time" name="hora_apertura" value="${a.hora_apertura.slice(0, 5)}" required></label>
          <label class="field"><span>Cierra (lunes a sábado)</span><input type="time" name="hora_cierre" value="${a.hora_cierre.slice(0, 5)}" required></label></div>
        <div class="grid2"><label class="field"><span>Cierra (domingo)</span><input type="time" name="cierre_domingo" value="${(a.cierre_domingo || '15:00').slice(0, 5)}" required></label><span></span></div>
        <label class="field"><span>Días que abre</span></label>
        <div class="chips" id="hdias">${[1, 2, 3, 4, 5, 6, 0].map(d => `<button type="button" class="chip" data-d="${d}" aria-pressed="${a.dias_abierto.includes(d)}">${DIAS_C[d]}</button>`).join('')}</div>
        <button class="btn btn--block">Guardar horario</button></form>

      <form class="card apar" id="sitioF"><h2>Apariencia de la página</h2>
        <p class="muted" style="margin-top:0">El estilo y el color de la página que ven tus clientes. Abajo ves cómo queda antes de guardar.</p>
        ${conSitio ? '' : `<p class="sitio-sql">Para poder guardarlo, corre una sola vez <b>supabase/apariencia.sql</b> en Supabase (SQL Editor &gt; Run).</p>`}
        <p class="apar__t">Estilo</p><div class="seg" role="group" data-k="estilo"><button type="button" data-v="apple">Apple</button><button type="button" data-v="clasico">Clásico 825</button></div>
        <p class="apar__t">Modo</p><div class="seg" role="group" data-k="modo"><button type="button" data-v="oscuro">Oscuro</button><button type="button" data-v="claro">Claro</button></div>
        <p class="apar__t">Color</p>
        <div class="swatches">${Object.entries(window.Paleta825.P).map(([k, c]) => `<button type="button" class="sw" data-c="${k}" style="--c:${c.c};--on:${c.on}" aria-label="${c.n}" title="${c.n}"></button>`).join('')}</div>
        <p class="sw__name"></p>
        <div class="sitio-prev" aria-hidden="true">
          <div class="sitio-prev__bar"><b>825 AutoSpa</b><span>Servicios</span><span>Precios</span><i>Agendar</i></div>
          <p class="sitio-prev__eye">Detallado de precisión</p>
          <p class="sitio-prev__h">Tu auto, como nuevo.</p>
          <p class="sitio-prev__p">Lavado, encerado y detallado profesional.</p>
          <div class="sitio-prev__btns"><i>Agendar cita</i><i class="g">Ver precios</i></div>
        </div>
        <button class="btn btn--block" ${conSitio ? '' : 'disabled'}>Guardar y publicar</button></form>`;

    // Apariencia de la página: vista previa al momento y guardar
    const sf = $('#sitioF');
    const pintarSitio = () => {
      const PAL = window.Paleta825.P, c = PAL[sit.color] || PAL.dorado, dark = sit.modo === 'oscuro';
      $$('.sw', sf).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.c === sit.color)));
      $('.sw__name', sf).textContent = c.n;
      $$('[data-k]', sf).forEach(g => $$('button', g).forEach(b => b.setAttribute('aria-pressed', String(sit[g.dataset.k] === b.dataset.v))));
      const pv = $('.sitio-prev', sf);
      pv.dataset.estilo = sit.estilo; pv.dataset.modo = sit.modo;
      pv.style.setProperty('--p-acc', dark ? c.d : c.c);
      pv.style.setProperty('--p-on', dark ? (c.od || c.on) : c.on);
      pv.style.setProperty('--p-txt', dark ? (sit.color === 'dorado' && sit.estilo === 'clasico' ? '#ffd56e' : c.d) : c.t);
    };
    sf.addEventListener('click', e => {
      const sw = e.target.closest('.sw'), sb = e.target.closest('[data-k] button');
      if (sw) sit.color = sw.dataset.c; else if (sb) sit[sb.closest('[data-k]').dataset.k] = sb.dataset.v; else return;
      pintarSitio();
    });
    sf.addEventListener('submit', async e => {
      e.preventDefault();
      const { error } = await db.from('ajustes').update({ sitio_estilo: sit.estilo, sitio_color: sit.color, sitio_modo: sit.modo, actualizado: new Date().toISOString() }).eq('id', 1);
      if (error) return fail(/sitio_|schema cache|does not exist/i.test(error.message || '') ? new Error('Falta correr supabase/apariencia.sql') : error);
      toast('Listo · la página ya tiene el nuevo estilo');
    });
    pintarSitio();

    $('#hdias').addEventListener('click', e => { const b = e.target.closest('.chip'); if (b) b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); });
    $('#horF').addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target;
      const dias = $$('#hdias .chip').filter(b => b.getAttribute('aria-pressed') === 'true').map(b => Number(b.dataset.d));
      if (!dias.length) return toast('Elige al menos un día', 'error');
      if (f.hora_cierre.value <= f.hora_apertura.value || f.cierre_domingo.value <= f.hora_apertura.value) return toast('La hora de cierre debe ser después de la apertura', 'error');
      const { error } = await db.from('ajustes').update({ hora_apertura: f.hora_apertura.value, hora_cierre: f.hora_cierre.value, cierre_domingo: f.cierre_domingo.value, dias_abierto: dias, actualizado: new Date().toISOString() }).eq('id', 1);
      if (error) return fail(error); toast('Horario guardado · ya se ve en la página'); loadCatalogs().catch(() => {});
    });
    $('#avisoF').addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target, txt = f.aviso.value.trim();
      if (f.aviso_activo.checked && !txt) return toast('Escribe el texto del aviso', 'error');
      const { error } = await db.from('ajustes').update({ aviso: txt || null, aviso_activo: f.aviso_activo.checked, actualizado: new Date().toISOString() }).eq('id', 1);
      if (error) return fail(faltaSql(error) ? new Error('Falta correr supabase/pagina.sql') : error);
      toast(f.aviso_activo.checked ? 'Aviso publicado' : 'Aviso guardado (oculto)');
    });

    const editar = p => {
      p = p || {};
      const btnKey = !p.boton_url ? '' : Object.keys(BOTON_URL).find(k => BOTON_URL[k] === p.boton_url) || 'otro';
      const { el, close } = sheet(p.id ? 'Editar publicación' : 'Nueva publicación', `<form autocomplete="off">
        <label class="field"><span>Título</span><input name="titulo" required maxlength="120" value="${esc(p.titulo || '')}" placeholder="Ej.: 2x1 en lavado de motor"></label>
        <label class="field"><span>Texto</span><textarea name="texto" rows="4" maxlength="1000" placeholder="Detalles, precio, hasta cuándo aplica…">${esc(p.texto || '')}</textarea></label>
        <label class="field"><span>Etiqueta</span></label>${chips('etiqueta', ETIQUETAS, p.etiqueta || '')}
        <label class="field"><span>Foto (opcional)</span><input type="file" name="foto" accept="image/*"></label>
        <div class="pub__prev" ${p.imagen_url ? '' : 'hidden'}><img src="${esc(p.imagen_url || '')}" alt=""><button type="button" class="btn btn--sm btn--glass" data-quitar>Quitar foto</button></div>
        <label class="field"><span>Botón</span><select name="boton">${Object.entries(BOTONES).map(([k, v]) => `<option value="${k}" ${k === btnKey ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <div class="grid2" data-otro ${btnKey === 'otro' ? '' : 'hidden'}><label class="field"><span>Texto del botón</span><input name="boton_texto" maxlength="40" value="${esc(btnKey === 'otro' ? p.boton_texto || '' : '')}"></label>
          <label class="field"><span>Enlace</span><input name="boton_url" type="url" maxlength="300" placeholder="https://…" value="${esc(btnKey === 'otro' ? p.boton_url || '' : '')}"></label></div>
        <div class="grid2"><label class="field"><span>Mostrar hasta (opcional)</span><input type="date" name="vence" value="${p.vence || ''}" min="${hoy}"></label>
          <label class="check" style="align-self:end;margin-bottom:14px"><input type="checkbox" name="fijado" ${p.fijado ? 'checked' : ''}> Fijar hasta arriba</label></div>
        <button class="btn btn--block">${p.id ? 'Guardar cambios' : 'Publicar'}</button></form>`);
      const f = $('form', el), prev = $('.pub__prev', el);
      let foto = p.imagen_url || null;
      f.boton.addEventListener('change', () => { $('[data-otro]', el).hidden = f.boton.value !== 'otro'; });
      f.foto.addEventListener('change', () => { const file = f.foto.files[0]; if (!file) return; $('img', prev).src = URL.createObjectURL(file); prev.hidden = false; });
      $('[data-quitar]', el).addEventListener('click', () => { foto = null; f.foto.value = ''; prev.hidden = true; });
      f.addEventListener('submit', async e => {
        e.preventDefault();
        const btn = $('button.btn--block', f); btn.disabled = true; btn.textContent = 'Guardando…';
        try {
          if (f.foto.files[0]) foto = await subirFoto(f.foto.files[0]);
          const k = f.boton.value;
          const row = {
            titulo: f.titulo.value.trim(), texto: f.texto.value.trim() || null, etiqueta: f.etiqueta.value || null, imagen_url: foto,
            boton_texto: k === 'otro' ? f.boton_texto.value.trim() || 'Ver más' : BOTON_TXT[k] || null,
            boton_url: k === 'otro' ? f.boton_url.value.trim() || null : BOTON_URL[k] || null,
            vence: f.vence.value || null, fijado: f.fijado.checked,
          };
          if (!row.boton_url) row.boton_texto = null;
          const { error } = p.id ? await db.from('publicaciones').update(row).eq('id', p.id) : await db.from('publicaciones').insert(row);
          if (error) throw error;
          if (p.imagen_url && p.imagen_url !== foto) borrarFoto(p.imagen_url);
          close(); toast(p.id ? 'Publicación actualizada' : 'Publicado · ya se ve en la página'); go('pagina');
        } catch (err) { btn.disabled = false; btn.textContent = p.id ? 'Guardar cambios' : 'Publicar'; fail(faltaSql(err) ? new Error('Falta correr supabase/pagina.sql') : err); }
      });
    };
    $('#nuevaPub').addEventListener('click', () => editar());
    $('#pubs').addEventListener('click', async e => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      const p = pubs.find(x => x.id === Number(b.closest('[data-p]').dataset.p));
      if (b.dataset.a === 'editar') return editar(p);
      if (b.dataset.a === 'ver') {
        const { error } = await db.from('publicaciones').update({ activo: !p.activo }).eq('id', p.id);
        if (error) return fail(error); toast(p.activo ? 'Publicación oculta' : 'Publicación visible'); return go('pagina');
      }
      if (b.dataset.a === 'borrar') confirmTwice(b, async () => {
        const { error } = await db.from('publicaciones').delete().eq('id', p.id);
        if (error) return fail(error); if (p.imagen_url) borrarFoto(p.imagen_url); toast('Publicación borrada'); go('pagina');
      });
    });
  };

  // =========================================================
  // QUE REGRESEN (invitar a clientes que no han vuelto)
  // =========================================================
  const MSG_REGRESO = {
    extranamos: 'Hola {nombre}, te saludamos de 825 AutoSpa 🚗. Hace {dias} días que no vemos tu {auto} y ya lo extrañamos. ¿Te apartamos un lugar esta semana? Agenda aquí: {link} o respóndenos por aquí.',
    promo: 'Hola {nombre}, en 825 AutoSpa tenemos una promoción para ti: {promo}. Tu {auto} lo agradecerá ✨. Agenda aquí: {link} o respóndenos por aquí.',
    simple: 'Hola {nombre}, ¿cómo va tu {auto}? En 825 AutoSpa te esperamos para dejarlo como nuevo. Agenda en {link} o respóndenos por aquí. ¡Saludos!',
  };
  const MSG_NOMBRES = { extranamos: 'Te extrañamos', promo: 'Promoción', simple: 'Saludo' };
  const leerMsg = () => { try { return JSON.parse(localStorage.getItem('regreso825')) || {}; } catch (e) { return {}; } };
  const guardarMsg = v => { try { localStorage.setItem('regreso825', JSON.stringify(v)); } catch (e) { /* sin memoria */ } };
  const tel10 = t => { const d = String(t || '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : null; };
  const diasEntre = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 86400000);

  VIEWS.regresar = async (q = {}, main) => {
    const hoy = ymd(), umbral = q.dias || 30, desde = addDays(hoy, -365);
    const [vi, ct, rc, rg, nm] = await Promise.all([
      todas(() => db.rpc('clientes_visitas').order('tel')),
      todas(() => db.from('citas').select('id,fecha,estado,cliente_nombre,cliente_telefono,vehiculo').gte('fecha', desde).order('id')),
      todas(() => db.from('recordatorios').select('id,cliente_nombre,cliente_telefono,vehiculo,ultimo_lavado,activo').order('id')),
      todas(() => db.from('regresos').select('id,cliente_telefono,tipo,creado').eq('tipo', 'invitado').gte('creado', addDays(hoy, -120)).order('creado', { ascending: false }).order('id')),
      todas(() => db.from('regresos').select('id,cliente_telefono').eq('tipo', 'no_molestar').order('id')),   // sin fecha: no caduca
    ]);
    if (vi.error && !faltaFuncion(vi.error)) throw vi.error; if (ct.error) throw ct.error; if (rc.error) throw rc.error;
    const sinTabla = !!rg.error, regs = rg.data || [];

    // Un cliente por teléfono, con su última visita
    const M = new Map();
    const visita = (t, fecha, nombre, auto) => {
      const k = tel10(t); if (!k || !fecha) return;
      const c = M.get(k) || { tel: k, nombre: null, auto: null, ultima: null, visitas: 0 };
      c.visitas++;
      if (!c.ultima || fecha > c.ultima) { c.ultima = fecha; if (nombre) c.nombre = nombre; if (auto) c.auto = auto; }
      if (!c.nombre && nombre) c.nombre = nombre; if (!c.auto && auto) c.auto = auto;
      M.set(k, c);
    };
    if (vi.data) vi.data.forEach(v => M.set(v.tel, { ...v }));
    else {   // mientras no se corra supabase/coherencia.sql
      const lv = await todas(() => db.from('lavados').select('id,fecha,cliente_nombre,cliente_telefono,vehiculo').not('cliente_telefono', 'is', null).gte('fecha', desde).order('id'));
      if (lv.error) throw lv.error;
      lv.data.forEach(l => visita(l.cliente_telefono, ymd(new Date(l.fecha)), l.cliente_nombre, l.vehiculo));
      ct.data.filter(c => c.estado === 'atendida').forEach(c => visita(c.cliente_telefono, c.fecha, c.cliente_nombre, c.vehiculo));
    }
    rc.data.forEach(r => { const k = tel10(r.cliente_telefono); if (k && M.has(k)) { const c = M.get(k); if (!c.nombre) c.nombre = r.cliente_nombre; } else visita(r.cliente_telefono, r.ultimo_lavado, r.cliente_nombre, r.vehiculo); });
    const conCita = new Set(ct.data.filter(c => c.fecha >= hoy && ['pendiente', 'confirmada'].includes(c.estado)).map(c => tel10(c.cliente_telefono)));
    // Ni quien pidió que no le escriban ni quien se dio de baja de los recordatorios
    const noMolestar = new Set([...(nm.data || []), ...rc.data.filter(r => !r.activo)].map(r => tel10(r.cliente_telefono)));
    const invitado = new Map(); regs.forEach(r => { if (!invitado.has(r.cliente_telefono)) invitado.set(r.cliente_telefono, r.creado); });

    const todos = [...M.values()].map(c => ({ ...c, dias: diasEntre(c.ultima, hoy), inv: invitado.get(c.tel) || null }));
    const lista = todos.filter(c => c.dias >= umbral && !conCita.has(c.tel) && !noMolestar.has(c.tel))
      .sort((a, b) => (a.inv && ymd(new Date(a.inv)) >= addDays(hoy, -21) ? 1 : 0) - (b.inv && ymd(new Date(b.inv)) >= addDays(hoy, -21) ? 1 : 0) || a.dias - b.dias);
    const recien = c => c.inv && ymd(new Date(c.inv)) >= addDays(hoy, -21);
    const porInvitar = lista.filter(c => !recien(c));
    // Resultados: invitados en 90 días que volvieron después de la invitación
    const inv90 = [...invitado.entries()].filter(([, f]) => ymd(new Date(f)) >= addDays(hoy, -90));
    const volvieron = inv90.filter(([t, f]) => { const c = M.get(t); return c && c.ultima >= ymd(new Date(f)); }).length;

    const pref = leerMsg(); const tipo = pref.tipo || 'extranamos';
    const plantilla = pref.textos?.[tipo] || MSG_REGRESO[tipo];
    const item = c => `<li class="item" data-t="${c.tel}">
      <span class="item__time"><b>${c.dias}</b><small class="muted" style="display:block;font-size:.7rem">días</small></span>
      <div class="item__main"><strong>${esc(c.nombre || 'Cliente')}</strong>
        <small>${c.auto ? esc(c.auto) + ' · ' : ''}Última visita ${fmtDay(c.ultima)} · ${c.visitas} ${c.visitas === 1 ? 'visita' : 'visitas'}</small>
        ${c.inv ? `<small>Invitado ${fmtStamp(c.inv)}</small>` : ''}</div>
      <div class="item__side">${recien(c) ? '<span class="badge badge--avisado">Invitado</span>' : c.visitas >= 3 ? '<span class="badge badge--toca">Frecuente</span>' : ''}</div>
      <div class="item__actions">
        <button type="button" class="btn btn--sm ${recien(c) ? 'btn--glass' : 'btn--wa'}" data-g="invitar">${recien(c) ? 'Invitar otra vez' : 'Invitar por WhatsApp'}</button>
        <a class="btn btn--sm btn--glass" href="tel:${c.tel}">Llamar</a>
        <button type="button" class="btn btn--sm btn--danger" data-g="nomolestar" ${sinTabla ? 'disabled' : ''}>No escribirle</button>
      </div></li>`;

    main.innerHTML = `
      <div class="view-head"><div><h1>Que regresen</h1><p class="muted">Clientes que no han vuelto. Invítalos por WhatsApp con un toque.</p></div></div>
      ${sinTabla ? `<section class="card card--alerta"><h2>Falta un paso</h2><p class="muted" style="margin-top:0">Corre una vez <b>supabase/regresar.sql</b> en Supabase (SQL Editor &gt; Run) para que el sistema recuerde a quién ya invitaste. Mientras tanto ya puedes invitar.</p></section>` : ''}
      <div class="tiles">
        <div class="tile"><small>Por invitar</small><strong>${porInvitar.length}</strong><em>+${umbral} días sin venir</em></div>
        <div class="tile"><small>Invitados (90 días)</small><strong>${inv90.length}</strong></div>
        <div class="tile"><small>Regresaron</small><strong>${volvieron}</strong><em>${inv90.length ? Math.round(volvieron / inv90.length * 100) + '% de los invitados' : 'después de invitarlos'}</em></div>
        <div class="tile"><small>Clientes con teléfono</small><strong>${M.size}</strong><em>último año</em></div>
      </div>

      <section class="card" id="msgCard"><h2>Mensaje</h2>
        ${chips('tipo', MSG_NOMBRES, tipo)}
        <label class="field" data-promo ${tipo === 'promo' ? '' : 'hidden'}><span>¿Cuál es la promoción?</span><input name="promo" maxlength="120" value="${esc(pref.promo || '')}" placeholder="Ej.: 20% de descuento en lavado completo esta semana"></label>
        <label class="field"><span>Texto (puedes cambiarlo)</span><textarea name="texto" rows="4" maxlength="600">${esc(plantilla)}</textarea></label>
        <p class="muted" style="margin:-6px 0 0;font-size:.8rem">Se reemplaza solo: <b>{nombre}</b>, <b>{auto}</b>, <b>{dias}</b>, <b>{link}</b> (página para agendar)${tipo === 'promo' ? ', <b>{promo}</b>' : ''}.</p>
      </section>

      <section class="card"><div class="card__top" style="margin-bottom:12px;flex-wrap:wrap"><h2 style="margin:0">Sin venir hace más de</h2>
        <div class="seg" role="group" aria-label="Días sin venir">${[30, 45, 60, 90].map(d => `<button type="button" data-d="${d}" aria-pressed="${d === umbral}">${d} días</button>`).join('')}</div></div>
        <p class="muted" style="margin-top:0">No salen los que ya tienen cita. Al invitar a uno, el siguiente queda listo para que sigas con un toque.</p>
        ${lista.length ? `<ul class="list" id="regList">${lista.map(item).join('')}</ul>` : `<p class="empty">${M.size ? 'Todos tus clientes han venido en los últimos ' + umbral + ' días. 🎉' : 'Aún no hay clientes con teléfono. Anota el WhatsApp al registrar cada lavado y aquí aparecerán.'}</p>`}
      </section>`;

    const card = $('#msgCard'), ta = $('textarea', card);
    const guardar = () => { const p = leerMsg(); const t = $('[name=tipo]', card).value; p.tipo = t; p.textos = { ...(p.textos || {}), [t]: ta.value }; p.promo = $('[name=promo]', card).value; guardarMsg(p); };
    $('[name=tipo]', card).addEventListener('change', () => { const p = leerMsg(); p.tipo = $('[name=tipo]', card).value; guardarMsg(p); go('regresar', q); });
    ta.addEventListener('input', guardar); $('[name=promo]', card).addEventListener('input', guardar);
    $$('[data-d]', main).forEach(b => b.addEventListener('click', () => go('regresar', { dias: Number(b.dataset.d) })));

    const armar = c => ta.value
      .replaceAll('{nombre}', (c.nombre || '').split(' ')[0] || '')
      .replaceAll('{auto}', c.auto || 'auto').replaceAll('{dias}', String(c.dias))
      .replaceAll('{link}', SITE + 'agendar.html').replaceAll('{promo}', $('[name=promo]', card).value.trim() || 'un descuento especial')
      .replace(/Hola ,/, 'Hola,');
    $('#regList')?.addEventListener('click', async e => {
      const b = e.target.closest('[data-g]'); if (!b) return;
      const li = b.closest('[data-t]'), c = lista.find(x => x.tel === li.dataset.t);
      if (b.dataset.g === 'invitar') {
        if ($('[name=tipo]', card).value === 'promo' && !$('[name=promo]', card).value.trim()) { toast('Escribe cuál es la promoción', 'error'); $('[name=promo]', card).focus(); return; }
        window.open(`https://wa.me/${telMx(c.tel)}?text=${encodeURIComponent(armar(c))}`, '_blank', 'noopener');
        if (!sinTabla) db.from('regresos').insert({ cliente_telefono: c.tel, cliente_nombre: (c.nombre || '').slice(0, 80) || null, tipo: 'invitado' }).then(({ error }) => error && fail(error));
        c.inv = new Date().toISOString();
        li.classList.add('is-done'); b.textContent = 'Invitado ✓'; b.classList.replace('btn--wa', 'btn--glass');
        $('.item__side', li).innerHTML = '<span class="badge badge--avisado">Invitado</span>';
        // Deja listo al siguiente
        let n = li.nextElementSibling; while (n && n.classList.contains('is-done')) n = n.nextElementSibling;
        const nb = n && $('[data-g="invitar"]', n);
        if (nb) { n.scrollIntoView({ block: 'center', behavior: 'smooth' }); nb.focus({ preventScroll: true }); n.classList.add('is-next'); setTimeout(() => n.classList.remove('is-next'), 1600); }
        toast(nb ? 'Invitado. Sigue el siguiente 👇' : 'Invitado');
      } else confirmTwice(b, async () => {
        const { error } = await db.from('regresos').insert({ cliente_telefono: c.tel, cliente_nombre: (c.nombre || '').slice(0, 80) || null, tipo: 'no_molestar' });
        if (error) return fail(error); toast('Ya no saldrá en esta lista'); li.remove();
      });
    });
  };

  // =========================================================
  // ASISTENCIA (checador de entrada y salida)
  // =========================================================
  const horaLocal = iso => new Date(iso).toLocaleTimeString('en-GB', { timeZone: C.ZONA, hour: '2-digit', minute: '2-digit' });
  const fmtHoraIso = iso => fmtTime(horaLocal(iso));
  const minDe = hhmm => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
  const fmtDur = min => { min = Math.max(0, Math.round(min)); const h = Math.floor(min / 60), m = min % 60; return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`; };
  const faltaSqlAsis = e => /asistencias|checar|empleados_pin|checador|function|schema cache|does not exist/i.test(e?.message || '');
  // GPS: escucha varias lecturas y se queda con la más precisa. Así dentro del local (donde el GPS falla más)
  // no rechaza a alguien que sí está ahí, y si ya hay una lectura buena de hace poco, responde al instante.
  const GPS = { mejor: null, t: 0, pend: null };
  const distM = (la1, lo1, la2, lo2) => { const r = Math.PI / 180, a = Math.sin((la2 - la1) * r / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin((lo2 - lo1) * r / 2) ** 2; return Math.round(12742000 * Math.asin(Math.sqrt(a))); };
  const enLocal = c => { const a = S.ajustes; return !!(c && a && a.checador_lat != null) && distM(c.latitude, c.longitude, a.checador_lat, a.checador_lng) <= (a.checador_radio ?? 150); };
  const guardaFix = c => { if (!GPS.mejor || Date.now() - GPS.t > 60000 || c.accuracy <= GPS.mejor.accuracy) { GPS.mejor = { latitude: c.latitude, longitude: c.longitude, accuracy: c.accuracy }; GPS.t = Date.now(); } };
  // Devuelve { c } con la ubicación, o { err: 'permiso' | 'nogps' | 'nofix' }.
  // precisa: para guardar la ubicación del local (espera la lectura más exacta, no se conforma con "ya estás dentro").
  const ubicacion = (ms = 12000, precisa = false) => {
    if (!navigator.geolocation) return Promise.resolve({ err: 'nogps' });
    if (!precisa && GPS.mejor && Date.now() - GPS.t < 60000 && enLocal(GPS.mejor)) return Promise.resolve({ c: GPS.mejor });
    if (!precisa && GPS.pend) return GPS.pend;
    const pr = new Promise(res => {
      let fin = false, id = null, alta = true, to = null;
      const acaba = r => { if (fin) return; fin = true; clearTimeout(to); if (id != null) navigator.geolocation.clearWatch(id); if (GPS.pend === pr) GPS.pend = null; res(r); };
      const ok = p => {
        guardaFix(p.coords);
        if (precisa) { if (p.coords.accuracy <= 15) acaba({ c: GPS.mejor }); return; }
        if (enLocal(p.coords)) acaba({ c: p.coords });
        else if (p.coords.accuracy <= 25) acaba({ c: GPS.mejor });   // lectura exacta y de verdad está lejos
      };
      const mal = e => {
        if (e.code === 1) return acaba({ err: 'permiso' });
        if (alta) {   // el GPS fino no respondió: intenta con la ubicación aproximada (wifi / antenas)
          alta = false; navigator.geolocation.clearWatch(id);
          id = navigator.geolocation.watchPosition(ok, mal, { enableHighAccuracy: false, maximumAge: 60000, timeout: 8000 });
        }
      };
      id = navigator.geolocation.watchPosition(ok, mal, { enableHighAccuracy: true, maximumAge: 15000, timeout: 8000 });
      to = setTimeout(() => acaba(GPS.mejor && Date.now() - GPS.t < 120000 ? { c: GPS.mejor } : { err: 'nofix' }), ms);
    });
    if (!precisa) GPS.pend = pr;
    return pr;
  };
  // Si el celular ya dio permiso de ubicación, empieza a buscar desde que se ve el checador (sin preguntar nada)
  const calentarGps = async () => {
    try { const p = await navigator.permissions?.query({ name: 'geolocation' }); if (p && p.state === 'granted') ubicacion(20000); } catch (e) { /* navegador sin esta función */ }
  };
  const msgGps = err => err === 'permiso' ? 'El celular no le da permiso de ubicación al sistema. Actívalo en los ajustes del navegador y vuelve a intentar.'
    : err === 'nogps' ? 'Este aparato no tiene ubicación.' : 'No encontramos tu ubicación. Activa la ubicación (GPS) del celular y vuelve a intentar.';
  // Junta los registros de un empleado en un día: primera entrada, última salida y minutos trabajados
  const resumenDia = (regs, fecha) => {
    const r = regs.slice().sort((a, b) => a.fecha.localeCompare(b.fecha));
    let min = 0, abierta = null;
    r.forEach(x => {
      if (x.tipo === 'entrada') { if (!abierta) abierta = x; }
      else if (abierta) { min += (new Date(x.fecha) - new Date(abierta.fecha)) / 60000; abierta = null; }
    });
    const enTurno = !!abierta && fecha === ymd();
    if (enTurno) min += (Date.now() - new Date(abierta.fecha)) / 60000;
    const entrada = r.find(x => x.tipo === 'entrada'), salidas = r.filter(x => x.tipo === 'salida');
    return { entrada, salida: !abierta && salidas.length ? salidas[salidas.length - 1] : null, min, enTurno, sinSalida: !!abierta && !enTurno };
  };
  // Compara con el horario del empleado: a tiempo, retardo, falta o descanso
  const estadoDia = (h, res, fecha, tol) => {
    const hoy = ymd(), ahoraMin = minDe(horaLocal(new Date().toISOString()));
    if (!h) return res.entrada ? ['Trabajó (descanso)', 'web', 0] : ['Descansa', 'cancelada', 0];
    if (!res.entrada) {
      if (fecha < hoy || (fecha === hoy && ahoraMin > minDe(h.hora_fin.slice(0, 5)))) return ['Falta', 'no_vino', 0];
      if (fecha === hoy && ahoraMin > minDe(h.hora_inicio.slice(0, 5)) + tol) return ['No ha llegado', 'pendiente', 0];
      return ['Aún no entra', 'cancelada', 0];
    }
    const tarde = minDe(horaLocal(res.entrada.fecha)) - minDe(h.hora_inicio.slice(0, 5));
    return tarde > tol ? [`Retardo ${tarde} min`, 'pendiente', tarde] : ['A tiempo', 'atendida', 0];
  };

  // Tarjeta "Mi asistencia" (sale en Resumen y en Asistencia)
  async function miChecador(box) {
    if (!box || !S.me) return;
    if (S.me.checa === false) { box.innerHTML = ''; return; }   // a este empleado no se le pide checar
    if (S.ajustes && 'checador_lat' in S.ajustes && S.ajustes.checador_lat == null) {
      box.innerHTML = `<section class="card checa"><div class="checa__info"><small class="muted">Tu asistencia de hoy</small>
        <strong>El checador aún no está listo</strong><span class="muted">Falta que el administrador guarde la ubicación del autolavado.</span></div></section>`;
      return;
    }
    const desde = dayStart(addDays(ymd(), -1));
    const { data, error } = await db.from('asistencias').select('*').eq('empleado_id', S.me.id).gte('fecha', desde).order('fecha');
    if (error) { box.innerHTML = ''; return; }
    const hoyRegs = data.filter(x => ymd(new Date(x.fecha)) === ymd());
    const res = resumenDia(hoyRegs, ymd());
    const toca = res.enTurno ? 'salida' : 'entrada';
    box.innerHTML = `<section class="card checa">
      <div class="checa__info"><small class="muted">Tu asistencia de hoy</small>
        <strong>${res.enTurno ? `Entraste a las ${fmtHoraIso(res.entrada.fecha)}` : res.entrada ? `Saliste a las ${fmtHoraIso(res.salida.fecha)}` : 'Aún no checas tu entrada'}</strong>
        <span class="muted">${res.min ? 'Llevas ' + fmtDur(res.min) + ' trabajadas' : 'Marca al llegar y al irte'}</span></div>
      <button type="button" class="btn checa__btn ${toca === 'entrada' ? 'checa__btn--in' : ''}" data-checar>${toca === 'entrada' ? 'Marcar entrada' : 'Marcar salida'}</button></section>`;
    calentarGps();
    $('[data-checar]', box).addEventListener('click', async e => {
      const b = e.currentTarget, txt = toca === 'entrada' ? 'Marcar entrada' : 'Marcar salida';
      const reset = () => { b.disabled = false; b.textContent = txt; };
      b.disabled = true; b.textContent = 'Buscando tu ubicación…';
      const { c: pos, err: ge } = await ubicacion();
      if (!pos) { reset(); return toast(msgGps(ge), 'error'); }
      b.textContent = 'Registrando…';
      const { data: r, error: err } = await db.rpc('checar', { p_lat: pos.latitude, p_lng: pos.longitude });
      if (err) {
        reset();
        if (/Estás a/.test(err.message)) { const debil = pos.accuracy > 40; GPS.mejor = null; return toast(err.message + (debil ? ` La señal del GPS está débil (±${Math.round(pos.accuracy)} m): sal al patio o junto a la entrada y vuelve a intentar.` : ''), 'error'); }
        return toast(faltaSqlAsis(err) && !/autolavado|ubicaci|checaste|necesitas/.test(err.message) ? 'Falta correr supabase/asistencia.sql' : err.message, 'error');
      }
      toast(`${r.tipo === 'entrada' ? '✅ Entrada' : '👋 Salida'} registrada a las ${fmtHoraIso(r.fecha)}`);
      if (['asistencia', 'hoy'].includes(S.view)) go(S.view, S.arg); else miChecador(box);
    });
  }

  VIEWS.asistencia = async (q = {}, main) => {
    await loadCatalogs();
    const hoy = ymd(), fecha = q.fecha || hoy, periodo = q.periodo || 'semana';
    const emps = S.empleados.filter(e => e.activo);
    if (!S.isAdmin) {
      // Empleado: su checador y su historial de 14 días
      const desde = dayStart(addDays(hoy, -14)), alta = ymd(new Date(S.me.creado));
      const [{ data: regs, error }, { data: hs }] = await Promise.all([
        db.from('asistencias').select('*').eq('empleado_id', S.me.id).gte('fecha', desde).order('fecha'),
        db.from('horarios').select('*').eq('empleado_id', S.me.id),
      ]);
      if (error) throw error;
      const dias = Array.from({ length: 14 }, (_, i) => addDays(hoy, -i));
      const libre = S.me.checa === false;
      main.innerHTML = `<div class="view-head"><h1>Asistencia</h1></div><div id="miChecador"></div>
        ${libre ? '<section class="card"><p class="muted" style="margin:0">✅ No necesitas checar entrada ni salida. Aquí ves los registros que haya hecho el administrador.</p></section>' : ''}
        <section class="card"><h2>Tus últimos 14 días</h2><ul class="list">${dias.map(d => {
          const res = resumenDia(regs.filter(x => ymd(new Date(x.fecha)) === d), d);
          const h = d >= alta && (hs || []).find(x => x.dia_semana === new Date(d + 'T12:00:00').getDay());
          const [t, c] = libre ? (res.entrada ? ['Trabajó', 'atendida'] : ['No checa', 'cancelada']) : estadoDia(h, res, d, S.ajustes?.tolerancia_min ?? 10);
          return `<li class="item"><span class="item__time">${fmtDay(d)}</span><div class="item__main"><strong>${res.entrada ? fmtHoraIso(res.entrada.fecha) + ' – ' + (res.salida ? fmtHoraIso(res.salida.fecha) : res.enTurno ? 'trabajando' : 'sin salida') : '—'}</strong><small>${res.min ? fmtDur(res.min) : ''}</small></div><span class="badge badge--${c}">${t}</span></li>`;
        }).join('')}</ul></section>`;
      return miChecador($('#miChecador'));
    }

    // Administrador
    const per = {
      semana: [addDays(hoy, -((new Date(hoy + 'T12:00:00').getDay() + 6) % 7)), hoy, 'Esta semana'],
      pasada: [addDays(hoy, -((new Date(hoy + 'T12:00:00').getDay() + 6) % 7) - 7), addDays(hoy, -((new Date(hoy + 'T12:00:00').getDay() + 6) % 7) - 1), 'Semana pasada'],
      mes: [hoy.slice(0, 8) + '01', hoy, 'Este mes'],
    };
    const [pIni, pFin] = per[periodo];
    const ini = [pIni, fecha].sort()[0], fin = [pFin, fecha].sort().reverse()[0];
    const [ra, rh, rj, rp] = await Promise.all([
      todas(() => db.from('asistencias').select('*').gte('fecha', dayStart(ini)).lt('fecha', dayStart(addDays(fin, 1))).order('fecha').order('id')),
      db.from('horarios').select('*'),
      db.from('ajustes').select('*').eq('id', 1).single(),
      db.rpc('empleados_con_pin'),
    ]);
    const sinSql = !!ra.error || !!rp.error || !('checador_radio' in (rj.data || {}));
    const regs = ra.data || [], hs = rh.data || [], a = rj.data || {}, conPin = new Set(rp.data || []);
    const tol = a.tolerancia_min ?? 10;
    const deDia = (eid, d) => regs.filter(x => x.empleado_id === eid && ymd(new Date(x.fecha)) === d);
    // Antes de darse de alta no cuenta como falta
    const alta = Object.fromEntries(emps.map(e => [e.id, ymd(new Date(e.creado))]));
    const horario = (eid, d) => d < alta[eid] ? undefined : hs.find(x => x.empleado_id === eid && x.dia_semana === new Date(d + 'T12:00:00').getDay());

    const libre = e => e.checa === false;   // no se le pide checar: sin faltas ni retardos
    const filas = emps.map(e => {
      const res = resumenDia(deDia(e.id, fecha), fecha), h = horario(e.id, fecha);
      const [t, c] = libre(e) ? (res.entrada ? ['Trabajó', 'atendida'] : ['No checa', 'cancelada']) : estadoDia(h, res, fecha, tol);
      return `<tr><td><strong>${esc(e.nombre)}</strong>${h ? `<small class="muted" style="display:block">${fmtTime(h.hora_inicio.slice(0, 5))} – ${fmtTime(h.hora_fin.slice(0, 5))}</small>` : ''}</td>
        <td>${res.entrada ? fmtHoraIso(res.entrada.fecha) : '—'}</td><td>${res.salida ? fmtHoraIso(res.salida.fecha) : res.enTurno ? '<span class="muted">trabajando</span>' : res.sinSalida ? '<span class="muted">sin salida</span>' : '—'}</td>
        <td class="num">${res.min ? fmtDur(res.min) : '—'}</td><td><span class="badge badge--${c}">${t}</span></td></tr>`;
    }).join('');
    // Resumen del periodo por empleado
    const diasPer = []; for (let d = pIni; d <= pFin; d = addDays(d, 1)) diasPer.push(d);
    const resumen = emps.map(e => {
      let min = 0, dias = 0, retardos = 0, faltas = 0, minTarde = 0;
      diasPer.forEach(d => {
        const res = resumenDia(deDia(e.id, d), d), [t, , tarde] = libre(e) ? ['', '', 0] : estadoDia(horario(e.id, d), res, d, tol);
        min += res.min; if (res.entrada) dias++; if (tarde) { retardos++; minTarde += tarde; } if (t === 'Falta') faltas++;
      });
      return { e, min, dias, retardos, faltas, minTarde };
    });
    const listaRegs = regs.filter(x => ymd(new Date(x.fecha)) === fecha).slice().reverse();

    main.innerHTML = `
      <div class="view-head"><div><h1>Asistencia</h1><p class="muted">Entradas, salidas, retardos y horas de tu equipo.</p></div><button class="btn btn--sm" type="button" id="manual" ${sinSql ? 'disabled' : ''}>+ Registro a mano</button></div>
      ${sinSql ? `<section class="card card--alerta"><h2>Falta un paso para activar el checador</h2><p class="muted" style="margin-top:0">Corre una vez <b>supabase/asistencia.sql</b> en Supabase (SQL Editor &gt; Run).</p></section>` : ''}
      <div class="datebar">
        <button class="icon-btn" type="button" data-shift="-1" aria-label="Día anterior"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button>
        <input type="date" value="${fecha}" max="${hoy}" aria-label="Fecha">
        <button class="icon-btn" type="button" data-shift="1" aria-label="Día siguiente" ${fecha >= hoy ? 'disabled' : ''}><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button>
        <button class="btn btn--sm btn--glass" type="button" data-shift="0">Hoy</button>
      </div>
      <section class="card" id="asisHoy"><h2>${fecha === hoy ? 'Hoy' : fmtDay(fecha)} · ${tol} min de tolerancia</h2>
        ${emps.length ? `<div class="table-wrap"><table><thead><tr><th>Empleado</th><th>Entrada</th><th>Salida</th><th class="num">Horas</th><th>Estado</th></tr></thead><tbody>${filas}</tbody></table></div>` : '<p class="empty">Aún no hay empleados. Agrégalos en Empleados.</p>'}
        ${listaRegs.length ? `<details class="regs"><summary>Ver ${listaRegs.length} registros del día</summary><ul class="list">${listaRegs.map(x => `<li class="item" data-id="${x.id}">
          <span class="item__time">${fmtHoraIso(x.fecha)}</span><div class="item__main"><strong>${esc(empName(x.empleado_id))} · ${x.tipo === 'entrada' ? 'Entrada' : 'Salida'}</strong>
          <small>${{ celular: '📱 Celular', tablet: '🔢 Tablet con PIN', manual: '✍️ A mano' }[x.metodo] || ''}${x.distancia_m != null ? ` · a ${x.distancia_m} m` : ''}${x.notas ? ' · ' + esc(x.notas) : ''}</small></div>
          <button type="button" class="btn btn--sm btn--danger" data-borrar>Borrar</button></li>`).join('')}</ul></details>` : ''}
      </section>

      <section class="card"><div class="card__top" style="margin-bottom:12px;flex-wrap:wrap"><h2 style="margin:0">Resumen</h2>
        <div class="seg" role="group" aria-label="Periodo">${Object.entries(per).map(([k, v]) => `<button type="button" data-per="${k}" aria-pressed="${k === periodo}">${v[2]}</button>`).join('')}</div></div>
        <div class="table-wrap"><table><thead><tr><th>Empleado</th><th class="num">Días</th><th class="num">Horas</th><th class="num">Retardos</th><th class="num">Faltas</th></tr></thead><tbody>
        ${resumen.map(r => `<tr><td>${esc(r.e.nombre)}${libre(r.e) ? ' <small class="muted">(no checa)</small>' : ''}</td><td class="num">${r.dias}</td><td class="num">${fmtDur(r.min)}</td><td class="num">${r.retardos}${r.minTarde ? `<small class="muted"> (${r.minTarde} min)</small>` : ''}</td><td class="num">${r.faltas}</td></tr>`).join('')}</tbody></table></div>
        <p class="muted" style="margin-bottom:0;font-size:.8rem">Del ${fmtDay(pIni)} al ${fmtDay(pFin)}. Los retardos y faltas se calculan con el horario de cada empleado (sección Horarios).</p></section>

      <section class="card" id="cfgChec"><h2>Cómo checan</h2>
        <div class="checa-cfg">
          <div><h3>📱 Con su celular</h3><p class="muted">Cada empleado con cuenta entra al sistema y toca “Marcar entrada”. Solo funciona si está en el autolavado.</p>
            <p><b>${a.checador_lat != null ? '✅ Ubicación del autolavado guardada' : '⚠️ Falta guardar la ubicación del autolavado'}</b></p>
            <button type="button" class="btn btn--sm btn--glass" data-ubic ${sinSql ? 'disabled' : ''}>${a.checador_lat != null ? 'Volver a guardar ubicación' : 'Guardar ubicación (hazlo estando en el local)'}</button>
            <div class="grid2" style="margin-top:12px"><label class="field"><span>Distancia permitida (m)</span><input type="number" name="radio" min="30" max="2000" step="10" value="${a.checador_radio ?? 150}"></label>
            <label class="field"><span>Tolerancia de retardo (min)</span><input type="number" name="tol" min="0" max="120" value="${tol}"></label></div>
            <button type="button" class="btn btn--sm" data-cfg ${sinSql ? 'disabled' : ''}>Guardar</button></div>
          <div><h3>🔢 Tablet en el local</h3><p class="muted">Deja una tablet o celular en el autolavado con el checador abierto. Cada empleado pone su PIN de 4 números.</p>
            <button type="button" class="btn btn--sm" data-activar ${sinSql ? 'disabled' : ''}>Usar este aparato como checador</button>
            <button type="button" class="btn btn--sm btn--danger" data-desactivar ${sinSql ? 'disabled' : ''}>Desactivar todos los checadores</button>
            ${'checa' in (emps[0] || {}) ? '<p class="muted" style="margin:12px 0 0;font-size:.82rem">El interruptor <b>Checa</b> decide si a esa persona se le pide checar. Si lo apagas, no se le cuentan faltas ni retardos y no puede marcar.</p>' : ''}
            <ul class="list pins">${emps.map(e => `<li class="item" data-e="${e.id}"><div class="item__main"><strong>${esc(e.nombre)}</strong><small>${libre(e) ? '🚫 No checa' : conPin.has(e.id) ? '✅ Tiene PIN' : 'Sin PIN'}</small></div>
              <div class="item__side">${'checa' in e ? `<label class="pin-checa" title="Debe checar entrada y salida"><span>Checa</span><span class="switch"><input type="checkbox" data-checa ${e.checa ? 'checked' : ''} aria-label="${esc(e.nombre)} debe checar"><i></i></span></label>` : ''}<input class="pin-in" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" placeholder="PIN" aria-label="PIN de ${esc(e.nombre)}" ${sinSql ? 'disabled' : ''}><button type="button" class="btn btn--sm btn--glass" data-pin ${sinSql ? 'disabled' : ''}>Guardar</button></div></li>`).join('')}</ul></div>
        </div></section>`;

    $$('[data-shift]', main).forEach(b => b.addEventListener('click', () => go('asistencia', { periodo, fecha: b.dataset.shift === '0' ? hoy : [addDays(fecha, Number(b.dataset.shift)), hoy].sort()[0] })));
    $('.datebar input', main).addEventListener('change', e => e.target.value && go('asistencia', { periodo, fecha: e.target.value }));
    $$('[data-per]', main).forEach(b => b.addEventListener('click', () => go('asistencia', { fecha, periodo: b.dataset.per })));
    $('#asisHoy').addEventListener('click', e => {
      const b = e.target.closest('[data-borrar]'); if (!b) return;
      confirmTwice(b, async () => { const { error } = await db.from('asistencias').delete().eq('id', Number(b.closest('[data-id]').dataset.id)); if (error) return fail(error); toast('Registro borrado'); go('asistencia', q); });
    });
    $('#manual').addEventListener('click', () => {
      const { el, close } = sheet('Registro a mano', `<form>
        <label class="field"><span>Empleado</span><select name="emp" required>${empOptions(null)}</select></label>
        <label class="field"><span>Tipo</span></label>${chips('tipo', { entrada: 'Entrada', salida: 'Salida' }, 'entrada')}
        <div class="grid2"><label class="field"><span>Día</span><input type="date" name="dia" value="${fecha}" max="${hoy}" required></label>
        <label class="field"><span>Hora</span><input type="time" name="hora" required value="${horaLocal(new Date().toISOString())}"></label></div>
        <label class="field"><span>Nota (opcional)</span><input name="nota" maxlength="200" placeholder="Ej.: Se le olvidó checar"></label>
        <button class="btn btn--block">Guardar</button></form>`);
      $('form', el).addEventListener('submit', async e => {
        e.preventDefault(); const f = e.target;
        const off = new Date(new Date().toLocaleString('en-US', { timeZone: 'UTC' })) - new Date(new Date().toLocaleString('en-US', { timeZone: C.ZONA }));
        const iso = new Date(new Date(`${f.dia.value}T${f.hora.value}:00Z`).getTime() + off).toISOString();
        const { error } = await db.from('asistencias').insert({ empleado_id: f.emp.value, tipo: f.tipo.value, fecha: iso, metodo: 'manual', notas: f.nota.value.trim() || null });
        if (error) return fail(error); close(); toast('Registro guardado'); go('asistencia', { periodo, fecha: f.dia.value });
      });
    });
    const cfg = $('#cfgChec');
    $('[data-ubic]', cfg).addEventListener('click', async e => {
      const b = e.currentTarget; b.disabled = true; b.textContent = 'Buscando ubicación…';
      const { c: p, err: ge } = await ubicacion(10000, true); b.disabled = false;
      if (!p) { b.textContent = 'Guardar ubicación'; return toast(msgGps(ge), 'error'); }
      const { error } = await db.from('ajustes').update({ checador_lat: p.latitude, checador_lng: p.longitude }).eq('id', 1);
      if (error) return fail(error); toast(`Ubicación guardada (precisión ±${Math.round(p.accuracy)} m)`); go('asistencia', q);
    });
    $('[data-cfg]', cfg).addEventListener('click', async () => {
      const radio = Number($('[name=radio]', cfg).value), t = Number($('[name=tol]', cfg).value);
      if (!(radio >= 30 && radio <= 2000) || !(t >= 0 && t <= 120)) return toast('Revisa los números', 'error');
      const { error } = await db.from('ajustes').update({ checador_radio: radio, tolerancia_min: t }).eq('id', 1);
      if (error) return fail(error); toast('Guardado'); go('asistencia', q);
    });
    $('[data-activar]', cfg).addEventListener('click', async () => {
      const { data: tok, error } = await db.rpc('activar_checador', { p_nombre: navigator.userAgent.slice(0, 60) });
      if (error) return fail(error);
      try { localStorage.setItem('checador825', tok); } catch (e) { return toast('Este navegador no deja guardar datos', 'error'); }
      location.href = 'checador.html';
    });
    $('[data-desactivar]', cfg).addEventListener('click', e => confirmTwice(e.currentTarget, async () => {
      const { error } = await db.rpc('desactivar_checadores'); if (error) return fail(error);
      try { localStorage.removeItem('checador825'); } catch (er) { /* nada */ }
      toast('Checadores desactivados. Vuelve a activar la tablet cuando quieras.');
    }));
    $('.pins', cfg).addEventListener('change', async e => {
      const sw = e.target.closest('[data-checa]'); if (!sw) return;
      const id = sw.closest('[data-e]').dataset.e; sw.disabled = true;
      const { error } = await db.from('empleados').update({ checa: sw.checked }).eq('id', id);
      sw.disabled = false;
      if (error) { sw.checked = !sw.checked; return fail(error); }
      toast(sw.checked ? `${empName(id)} ya debe checar` : `${empName(id)} ya no tiene que checar`);
      await loadCatalogs(); go('asistencia', q);
    });
    $('.pins', cfg).addEventListener('click', async e => {
      const b = e.target.closest('[data-pin]'); if (!b) return;
      const li = b.closest('[data-e]'), pin = $('.pin-in', li).value.trim();
      if (!/^\d{4}$/.test(pin)) return toast('El PIN deben ser 4 números', 'error');
      const { error } = await db.rpc('poner_pin', { p_empleado: li.dataset.e, p_pin: pin });
      if (error) return toast(error.message, 'error');
      toast(`PIN guardado para ${empName(li.dataset.e)}. Díselo en persona.`); go('asistencia', q);
    });
  };

  VIEWS.ajustes = async (_arg, main) => {
    await loadCatalogs();
    const { data: a, error } = await db.from('ajustes').select('*').eq('id', 1).single();
    if (error) throw error;
    main.innerHTML = `
      <div class="view-head"><h1>Ajustes</h1></div>
      <form class="card" id="af"><h2>Citas en línea</h2>
        <div class="grid2"><label class="field"><span>Abre</span><input type="time" name="hora_apertura" value="${a.hora_apertura.slice(0, 5)}"></label>
        <label class="field"><span>Cierra (lun a sáb)</span><input type="time" name="hora_cierre" value="${a.hora_cierre.slice(0, 5)}"></label></div>
        <div class="grid2"><span></span><label class="field"><span>Cierra (domingo)</span><input type="time" name="cierre_domingo" value="${(a.cierre_domingo || '15:00').slice(0, 5)}"></label></div>
        <div class="grid2"><label class="field"><span>Autos por hora</span><input type="number" name="capacidad_hora" min="1" max="20" value="${a.capacidad_hora}"></label>
        <label class="field"><span>Días de anticipación</span><input type="number" name="dias_anticipacion" min="1" max="90" value="${a.dias_anticipacion}"></label></div>
        <label class="field"><span>Días que se reciben citas</span></label>
        <div class="chips" id="dias">${[1, 2, 3, 4, 5, 6, 0].map(d => `<button type="button" class="chip" data-d="${d}" aria-pressed="${a.dias_abierto.includes(d)}">${DIAS_C[d]}</button>`).join('')}</div>
        <button class="btn btn--block">Guardar ajustes</button></form>
      <section class="card"><div class="view-head" style="margin-bottom:8px"><h2 style="margin:0">Servicios y precios</h2><button class="btn btn--sm" type="button" id="nuevoServ">+ Servicio</button></div>
        <p class="muted" style="margin-top:0">El precio es interno: se usa para llenar el cobro al registrar un lavado. En la página no se muestra.</p>
        <div class="table-wrap"><table><thead><tr><th>Servicio</th><th class="num">Precio</th><th class="num">Min</th><th>Activo</th><th></th></tr></thead><tbody>
        ${S.servicios.map(s => `<tr data-s="${s.id}"><td style="white-space:normal;min-width:180px">${esc(s.nombre)}</td>
          <td class="num"><input aria-label="Precio" type="number" min="0" step="1" value="${s.precio_base ?? ''}" style="width:84px" data-f="precio_base"></td>
          <td class="num"><input aria-label="Minutos" type="number" min="5" step="5" value="${s.duracion_min}" style="width:64px" data-f="duracion_min"></td>
          <td><input aria-label="Activo" type="checkbox" ${s.activo ? 'checked' : ''} data-f="activo"></td>
          <td><button class="btn btn--sm btn--glass" type="button" data-save>Guardar</button></td></tr>`).join('')}</tbody></table></div></section>`;
    $$('#af input[type=time], #af input[type=number], .table-wrap input:not([type=checkbox])').forEach(i => Object.assign(i.style, { minHeight: '40px', padding: '.4em .6em', borderRadius: '10px', font: 'inherit', color: 'var(--text)', background: 'var(--field)', border: '1px solid transparent' }));
    $('#dias').addEventListener('click', e => { const b = e.target.closest('.chip'); if (b) b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); });
    $('#af').addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target;
      const dias = $$('#dias .chip').filter(b => b.getAttribute('aria-pressed') === 'true').map(b => Number(b.dataset.d));
      if (!dias.length) return toast('Elige al menos un día', 'error');
      if (f.hora_cierre.value <= f.hora_apertura.value || f.cierre_domingo.value <= f.hora_apertura.value) { toast('La hora de cierre debe ser después de la apertura', 'error'); return; }
      const { error } = await db.from('ajustes').update({
        hora_apertura: f.hora_apertura.value, hora_cierre: f.hora_cierre.value, cierre_domingo: f.cierre_domingo.value, capacidad_hora: Number(f.capacidad_hora.value),
        dias_anticipacion: Number(f.dias_anticipacion.value), dias_abierto: dias, actualizado: new Date().toISOString(),
      }).eq('id', 1);
      if (error) return fail(error); toast('Ajustes guardados'); loadCatalogs().catch(() => {});
    });
    main.addEventListener('click', async e => {
      const b = e.target.closest('[data-save]'); if (!b) return;
      const tr = b.closest('tr'), id = Number(tr.dataset.s), v = f => $(`[data-f=${f}]`, tr);
      const { error } = await db.from('servicios').update({
        precio_base: v('precio_base').value === '' ? null : Number(v('precio_base').value),
        duracion_min: Number(v('duracion_min').value), activo: v('activo').checked,
      }).eq('id', id);
      if (error) return fail(error); toast('Servicio guardado'); loadCatalogs();
    });
    $('#nuevoServ').addEventListener('click', () => {
      const { el, close } = sheet('Nuevo servicio', `<form><label class="field"><span>Nombre</span><input name="nombre" required minlength="2" maxlength="80"></label>
        <div class="grid2"><label class="field"><span>Precio</span><input name="precio" type="number" min="0"></label><label class="field"><span>Minutos</span><input name="min" type="number" min="5" value="30"></label></div>
        <button class="btn btn--block">Agregar</button></form>`);
      $('form', el).addEventListener('submit', async e => {
        e.preventDefault(); const f = e.target;
        const { error } = await db.from('servicios').insert({ nombre: f.nombre.value.trim(), precio_base: f.precio.value === '' ? null : Number(f.precio.value), duracion_min: Number(f.min.value) || 30, orden: 200 });
        if (error) return fail(error); close(); toast('Servicio agregado'); go('ajustes');
      });
    });
  };

  // Volver a dibujar la gráfica si cambia el tamaño de pantalla
  let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (S.view === 'reportes') go('reportes', S.arg); }, 400); });

  boot();
})();
