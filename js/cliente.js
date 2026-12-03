// =========================================================
// 825 AutoSpa — Página del QR del local (cliente.html)
// 1) El cliente se anota para que le recordemos su próximo lavado.
// 2) Califica el servicio y deja sugerencias.
// Con Supabase conectado se guarda en la base (el personal lo ve en
// "Clientes" del sistema). Sin base, se manda por WhatsApp.
// =========================================================
(() => {
  const root = document.getElementById('cliente');
  if (!root) return;
  const C = window.APP_CONFIG || {};
  const $ = (s, el = root) => el.querySelector(s);
  const waLink = text => `https://wa.me/${C.WHATSAPP || '522215689753'}?text=${encodeURIComponent(text)}`;
  const online = !!(C.SUPABASE_URL && C.SUPABASE_ANON_KEY && window.supabase);
  const db = online ? window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, { auth: { persistSession: false } }) : null;

  const FRECUENCIA = { 7: 'cada semana', 14: 'cada 2 semanas', 21: 'cada 3 semanas', 30: 'cada mes' };
  const ESTRELLAS = { 5: 'Excelente', 4: 'Muy bien', 3: 'Bien', 2: 'Regular', 1: 'Mal' };
  const say = (form, text, kind = '') => { const m = $('.booking__msg', form); m.textContent = text; m.dataset.kind = kind; };
  const finish = (form, done) => { form.hidden = true; done.hidden = false; done.focus({ preventScroll: true }); done.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
  const tel10 = v => v.replace(/\D/g, '').slice(-10);

  // ---------- 1) Recordatorio ----------
  const rec = $('#recForm');
  rec.querySelectorAll('[data-dias]').forEach(b => b.addEventListener('click', () => {
    rec.querySelectorAll('[data-dias]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    rec.cada_dias.value = b.dataset.dias;
  }));

  rec.addEventListener('submit', async e => {
    e.preventDefault();
    if (rec.empresa.value) return;                                    // trampa para robots
    if (!rec.reportValidity()) return;
    const tel = tel10(rec.telefono.value);
    if (rec.telefono.value.replace(/\D/g, '').length < 10) { say(rec, 'Escribe tu WhatsApp a 10 dígitos.', 'error'); rec.telefono.focus(); return; }
    const dias = Number(rec.cada_dias.value);
    const nombre = rec.nombre.value.trim(), vehiculo = rec.vehiculo.value.trim();
    const fecha = new Date(); fecha.setDate(fecha.getDate() + dias);
    const cuando = fecha.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });
    const texto = `Hola 825AutoSpa, soy ${nombre}. Quiero que me recuerden mi próximo lavado ${FRECUENCIA[dias]}.` + (vehiculo ? ` Mi vehículo: ${vehiculo}.` : '');

    if (online) {
      const btn = $('[type=submit]', rec); btn.disabled = true; say(rec, 'Guardando…');
      const { error } = await db.from('recordatorios').insert({ origen: 'qr', cliente_nombre: nombre, cliente_telefono: tel, vehiculo: vehiculo || null, cada_dias: dias });
      btn.disabled = false;
      if (error) {
        say(rec, 'No se pudo guardar. Toca de nuevo o mándanos WhatsApp.', 'error');
        $('[type=submit]', rec).insertAdjacentHTML('afterend', `<a class="btn btn--whatsapp btn--block" style="margin-top:10px" target="_blank" rel="noopener" href="${waLink(texto)}">Mandar por WhatsApp</a>`);
        return;
      }
    } else {
      window.open(waLink(texto), '_blank', 'noopener');               // sin base: llega directo al WhatsApp del negocio
    }
    $('.cliente__when', root).textContent = `${nombre.split(' ')[0]}, te escribimos alrededor del ${cuando}.`;
    finish(rec, $('#recDone'));
  });

  // ---------- 2) Calificación y sugerencias ----------
  const op = $('#opForm');
  const starsTxt = $('.stars__txt', op);
  op.addEventListener('change', e => {
    if (e.target.name === 'calificacion') starsTxt.textContent = ESTRELLAS[e.target.value];
  });

  op.addEventListener('submit', async e => {
    e.preventDefault();
    if (op.sitio.value) return;
    const cal = Number(op.calificacion.value) || null;
    const comentario = op.comentario.value.trim();
    if (!cal && !comentario) { say(op, 'Elige las estrellas o escribe un comentario.', 'error'); return; }
    // Si ya se anotó arriba, su nombre acompaña el comentario
    const nombre = rec.nombre.value.trim(), tel = tel10(rec.telefono.value);
    const texto = 'Hola 825AutoSpa, les dejo mi opinión.' + (cal ? ` Calificación: ${'★'.repeat(cal)}${'☆'.repeat(5 - cal)} (${cal}/5).` : '') + (comentario ? ` Comentario: ${comentario}` : '');

    if (online) {
      const btn = $('[type=submit]', op); btn.disabled = true; say(op, 'Enviando…');
      const { error } = await db.from('comentarios').insert({
        calificacion: cal, comentario: comentario || null,
        cliente_nombre: nombre.length >= 2 ? nombre : null, cliente_telefono: tel.length === 10 ? tel : null,
      });
      btn.disabled = false;
      if (error) { say(op, 'No se pudo enviar. Intenta de nuevo, por favor.', 'error'); return; }
    } else {
      window.open(waLink(texto), '_blank', 'noopener');
    }
    $('.cliente__google', root).hidden = !(cal >= 4);                 // los clientes contentos, a Google
    finish(op, $('#opDone'));
  });
})();
