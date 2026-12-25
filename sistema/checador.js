// Checador de la tablet del local: cada empleado pone su PIN de 4 números.
(() => {
  const C = window.APP_CONFIG || {};
  const $ = s => document.querySelector(s);
  let token = null;
  try { token = localStorage.getItem('checador825'); } catch (e) { /* sin memoria */ }
  if (!token || !C.SUPABASE_URL) { $('#off').hidden = false; return; }
  $('#kiosk').hidden = false;

  // Reloj
  const tick = () => {
    const d = new Date();
    $('#clock').textContent = d.toLocaleTimeString('es-MX', { timeZone: C.ZONA, hour: 'numeric', minute: '2-digit' });
    const f = d.toLocaleDateString('es-MX', { timeZone: C.ZONA, weekday: 'long', day: 'numeric', month: 'long' });
    $('#date').textContent = f.charAt(0).toUpperCase() + f.slice(1);
  };
  tick(); setInterval(tick, 1000);

  // Mantener la pantalla encendida
  const wake = () => { if (navigator.wakeLock) navigator.wakeLock.request('screen').catch(() => {}); };
  wake(); document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });

  let pin = '', busy = false;
  const dots = [...document.querySelectorAll('#dots i')];
  const paint = () => dots.forEach((d, i) => d.classList.toggle('on', i < pin.length));
  const error = m => {
    $('#msg').textContent = m; pin = ''; paint();
    $('#dots').classList.remove('shake'); void $('#dots').offsetWidth; $('#dots').classList.add('shake');
    if (navigator.vibrate) navigator.vibrate(200);
  };
  const mostrar = r => {
    const nombre = String(r.nombre || '').split(' ')[0];
    const hora = new Date(r.fecha).toLocaleTimeString('es-MX', { timeZone: C.ZONA, hour: 'numeric', minute: '2-digit' });
    const entra = r.tipo === 'entrada';
    const h = Number(new Date(r.fecha).toLocaleTimeString('en-GB', { timeZone: C.ZONA, hour: '2-digit' }));
    const saludo = entra ? (h < 12 ? '¡Buenos días' : h < 19 ? '¡Buenas tardes' : '¡Buenas noches') : '¡Hasta luego';
    $('#res').className = 'res ' + (entra ? 'res--in' : 'res--out');
    $('#resIc').textContent = entra ? '✅' : '👋';
    $('#resT').textContent = `${saludo}, ${nombre}!`;
    $('#resD').textContent = `${entra ? 'Entrada' : 'Salida'} registrada a las ${hora}`;
    $('#res').hidden = false;
    setTimeout(() => { $('#res').hidden = true; }, 3500);
  };
  const enviar = async () => {
    if (busy || pin.length !== 4) return;
    busy = true; $('#msg').textContent = '';
    try {
      const r = await fetch(`${C.SUPABASE_URL}/rest/v1/rpc/checar_pin`, {
        method: 'POST', headers: { apikey: C.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_token: token, p_pin: pin }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        if (/no está activado/.test(j.message || '')) { try { localStorage.removeItem('checador825'); } catch (e) { /* nada */ } location.reload(); return; }
        return error(j.message || 'No se pudo checar. Intenta otra vez.');
      }
      if (j.error) return error(j.error);
      pin = ''; paint(); mostrar(j);
    } catch (e) { error('Sin internet. Revisa la conexión e intenta otra vez.'); }
    finally { busy = false; }
  };
  const tecla = k => {
    if (!$('#res').hidden) return;
    if (k === 'del') { pin = pin.slice(0, -1); paint(); return; }
    if (k === 'ok') return enviar();
    if (/^\d$/.test(k) && pin.length < 4) { pin += k; paint(); $('#msg').textContent = ''; if (pin.length === 4) setTimeout(enviar, 120); }
  };
  $('#pad').addEventListener('click', e => { const b = e.target.closest('button'); if (b) tecla(b.dataset.k || b.textContent.trim()); });
  if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  document.addEventListener('keydown', e => { if (/^\d$/.test(e.key)) tecla(e.key); else if (e.key === 'Backspace') tecla('del'); else if (e.key === 'Enter') tecla('ok'); });
})();
