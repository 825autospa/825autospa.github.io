// =========================================================
// 825 AutoSpa — Agendar cita en línea (agendar.html)
// Lee servicios y horarios libres de Supabase y crea la cita
// como "pendiente". Freddy la confirma desde el sistema.
// =========================================================
(() => {
  const root = document.getElementById('booking');
  if (!root) return;
  const C = window.APP_CONFIG || {};
  const $ = s => root.querySelector(s);
  const form = $('#bookingForm');
  const msg = $('.booking__msg');
  const waLink = text => `https://wa.me/${C.WHATSAPP}?text=${encodeURIComponent(text)}`;

  // Sin base de datos conectada todavía: se agenda por WhatsApp
  if (!C.SUPABASE_URL || !C.SUPABASE_ANON_KEY || !window.supabase) {
    root.classList.add('is-offline');
    return;
  }
  const db = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, { auth: { persistSession: false } });

  const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const ymd = d => d.toLocaleDateString('en-CA', { timeZone: C.ZONA });
  const hhmm = t => t.slice(0, 5);
  const fmt12 = t => { const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'a. m.' : 'p. m.'}`; };

  const state = { fecha: null, hora: null, ajustes: null, servicios: [] };
  const daysEl = $('.booking__days');
  const hoursEl = $('.booking__hours');
  const say = (text, kind = '') => { msg.textContent = text; msg.dataset.kind = kind; };

  // ---------- Servicios ----------
  async function loadServicios() {
    const { data, error } = await db.from('servicios').select('id,nombre,orden').eq('activo', true).order('orden');
    if (error) throw error;
    state.servicios = data;
    const sel = form.servicio;
    data.forEach(s => sel.add(new Option(s.nombre, s.id)));
  }

  // ---------- Días ----------
  async function loadDias() {
    const { data, error } = await db.from('ajustes').select('dias_abierto,dias_anticipacion,hora_apertura,hora_cierre').eq('id', 1).single();
    if (error) throw error;
    state.ajustes = data;
    const hoy = new Date(ymd(new Date()) + 'T12:00:00');
    daysEl.innerHTML = '';
    for (let i = 0; i <= data.dias_anticipacion; i++) {
      const d = new Date(hoy); d.setDate(hoy.getDate() + i);
      if (!data.dias_abierto.includes(d.getDay())) continue;
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'chip chip--day'; b.dataset.fecha = ymd(d);
      b.setAttribute('aria-pressed', 'false');
      b.innerHTML = `<small>${i === 0 ? 'Hoy' : i === 1 ? 'Mañana' : DIAS[d.getDay()]}</small><strong>${d.getDate()}</strong><small>${MESES[d.getMonth()]}</small>`;
      b.addEventListener('click', () => pickDay(b));
      daysEl.appendChild(b);
    }
    const first = daysEl.querySelector('.chip');
    if (first) pickDay(first);
  }

  async function pickDay(btn) {
    daysEl.querySelectorAll('.chip').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
    btn.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    state.fecha = btn.dataset.fecha; state.hora = null;
    hoursEl.innerHTML = '<p class="booking__loading">Buscando horarios libres…</p>';
    const { data, error } = await db.rpc('horarios_disponibles', { p_fecha: state.fecha });
    if (state.fecha !== btn.dataset.fecha) return;          // el usuario ya cambió de día
    hoursEl.innerHTML = '';
    if (error) { hoursEl.innerHTML = '<p class="booking__loading">No se pudieron cargar los horarios.</p>'; return; }
    if (!data.length) { hoursEl.innerHTML = '<p class="booking__loading">Ya no hay horarios para este día. Prueba otro.</p>'; return; }
    data.forEach(({ hora, libres }) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'chip chip--hour'; b.textContent = fmt12(hora);
      b.dataset.hora = hhmm(hora); b.disabled = libres < 1;
      b.setAttribute('aria-pressed', 'false');
      if (libres < 1) b.title = 'Lleno';
      b.addEventListener('click', () => {
        hoursEl.querySelectorAll('.chip').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        state.hora = b.dataset.hora;
      });
      hoursEl.appendChild(b);
    });
  }

  // ---------- Tipo de vehículo (botones) ----------
  root.querySelectorAll('[data-tipo]').forEach(b => b.addEventListener('click', () => {
    root.querySelectorAll('[data-tipo]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    form.tipo_vehiculo.value = b.dataset.tipo;
  }));

  // ---------- Enviar ----------
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (form.empresa.value) return;                                    // trampa para robots
    if (!state.fecha || !state.hora) { say('Elige el día y la hora de tu cita.', 'error'); return; }
    if (!form.reportValidity()) return;
    const tel = form.telefono.value.replace(/\D/g, '').slice(-10);
    if (tel.length < 10) { say('Escribe tu WhatsApp a 10 dígitos.', 'error'); form.telefono.focus(); return; }

    const btn = form.querySelector('[type=submit]');
    btn.disabled = true; say('Agendando…');
    const cita = {
      origen: 'web',
      cliente_nombre: form.nombre.value.trim(),
      cliente_telefono: tel,
      tipo_vehiculo: form.tipo_vehiculo.value,
      vehiculo: form.vehiculo.value.trim() || null,
      servicio_id: Number(form.servicio.value),
      fecha: state.fecha,
      hora: state.hora,
      notas: form.notas.value.trim() || null,
    };
    const { error } = await db.from('citas').insert(cita);
    btn.disabled = false;
    if (error) {
      const lleno = /lleno/i.test(error.message);
      say(lleno ? 'Ese horario se acaba de llenar. Elige otro, por favor.' :
        /varias citas/i.test(error.message) ? 'Ya tienes citas pendientes con este número. Escríbenos por WhatsApp.' :
        /disponible/i.test(error.message) ? 'Ese servicio ya no está disponible. Elige otro, por favor.' :
        'No se pudo agendar. Intenta de nuevo o escríbenos por WhatsApp.', 'error');
      if (lleno) { const b = daysEl.querySelector('[aria-pressed=true]'); if (b) pickDay(b); }
      return;
    }
    // Listo: resumen + aviso por WhatsApp
    const serv = state.servicios.find(s => s.id === cita.servicio_id)?.nombre || '';
    const d = new Date(cita.fecha + 'T12:00:00');
    const cuando = `${DIAS[d.getDay()]} ${d.getDate()} de ${MESES[d.getMonth()]} a las ${fmt12(cita.hora + ':00')}`;
    root.classList.add('is-done');
    $('.booking__done-when').textContent = cuando;
    $('.booking__done-serv').textContent = serv;
    $('.booking__done-wa').href = waLink(`Hola 825AutoSpa, soy ${cita.cliente_nombre}. Acabo de agendar en la página: ${serv}, ${cuando}.`);
    root.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  Promise.all([loadServicios(), loadDias()]).catch(() => root.classList.add('is-offline'));
})();
