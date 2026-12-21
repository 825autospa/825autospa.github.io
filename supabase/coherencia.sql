-- =========================================================
-- 825 AutoSpa · Coherencia: conecta entre sí citas, lavados, placas,
-- recordatorios y checador, y pone en la base las reglas que faltaban.
-- Pégalo completo en Supabase > SQL Editor > Run (se puede correr más de una vez).
-- Antes deben estar corridos: pagina, regresar, asistencia y placas.
-- =========================================================

-- ---------- 1) Teléfonos: siempre los últimos 10 dígitos ----------
-- Así "+52 221 123 4567" y "2211234567" son el mismo cliente en todo el sistema.
create or replace function public.telefono_10(t text)
returns text language sql immutable set search_path = public
as $$ select case when length(regexp_replace(coalesce(t, ''), '\D', '', 'g')) >= 10
                  then right(regexp_replace(t, '\D', '', 'g'), 10) else t end $$;

create or replace function public.normalizar_telefono()
returns trigger language plpgsql set search_path = public
as $$
begin
  new.cliente_telefono := public.telefono_10(new.cliente_telefono);
  if tg_table_name = 'citas' and new.cliente_telefono !~ '^[0-9]{10}$' then
    raise exception 'El teléfono debe tener 10 dígitos';
  end if;
  return new;
end $$;
-- (la "a" es a propósito: se ejecuta antes que la validación de la cita)
drop trigger if exists citas_a_telefono on public.citas;
create trigger citas_a_telefono before insert or update of cliente_telefono on public.citas
  for each row execute function public.normalizar_telefono();
drop trigger if exists lavados_a_telefono on public.lavados;
create trigger lavados_a_telefono before insert or update of cliente_telefono on public.lavados
  for each row execute function public.normalizar_telefono();

update public.citas set cliente_telefono = public.telefono_10(cliente_telefono)
 where cliente_telefono <> public.telefono_10(cliente_telefono);
update public.lavados set cliente_telefono = public.telefono_10(cliente_telefono)
 where cliente_telefono <> public.telefono_10(cliente_telefono);

-- ---------- 2) Citas de la página: cupo exacto y servicio vigente ----------
create or replace function public.validar_cita_web()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  a public.ajustes; ocupadas int; del_tel int; cierre time;
  hoy date := (now() at time zone 'America/Mexico_City')::date;
  ahora time := (now() at time zone 'America/Mexico_City')::time;
begin
  if new.origen <> 'web' then return new; end if;
  -- Una cita a la vez por día: dos clientes no pueden ganar el mismo último lugar
  perform pg_advisory_xact_lock(hashtext('cita-web-' || new.fecha::text));
  select * into a from public.ajustes where id = 1;
  new.estado := 'pendiente';           -- el público no puede elegir estado
  new.empleado_id := null;
  if new.fecha < hoy or new.fecha > hoy + a.dias_anticipacion
     or (new.fecha = hoy and new.hora <= ahora) then
    raise exception 'Fecha fuera de rango';
  end if;
  cierre := case when extract(dow from new.fecha) = 0 then a.cierre_domingo else a.hora_cierre end;
  -- La última hora es la misma que se ofrece en la página: una hora antes de cerrar
  if not (extract(dow from new.fecha)::smallint = any (a.dias_abierto))
     or new.hora < a.hora_apertura or new.hora > cierre - interval '1 hour' then
    raise exception 'Fuera del horario de atención';
  end if;
  if new.servicio_id is not null
     and not exists (select 1 from public.servicios where id = new.servicio_id and activo) then
    raise exception 'Ese servicio ya no está disponible';
  end if;
  select count(*) into ocupadas from public.citas
    where fecha = new.fecha and extract(hour from hora) = extract(hour from new.hora)
      and estado in ('pendiente', 'confirmada');
  if ocupadas >= a.capacidad_hora then
    raise exception 'Ese horario ya está lleno';
  end if;
  select count(*) into del_tel from public.citas
    where cliente_telefono = new.cliente_telefono and fecha >= hoy and estado in ('pendiente', 'confirmada');
  if del_tel >= 3 then
    raise exception 'Ya tienes varias citas pendientes con este teléfono';
  end if;
  return new;
end $$;

-- ---------- 3) Lavados y ventas: la hora y quién registró los pone la base ----------
-- Un empleado no puede registrar con otra fecha ni a nombre de otra cuenta.
create or replace function public.sellar_registro()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null or public.es_admin() then return new; end if;
  new.fecha := now();
  new.registrado_por := auth.uid();
  if tg_table_name = 'lavados' then
    new.entregado := null; new.entregado_por := null;
  end if;
  return new;
end $$;
drop trigger if exists lavados_sellar on public.lavados;
create trigger lavados_sellar before insert on public.lavados
  for each row execute function public.sellar_registro();
drop trigger if exists ventas_sellar on public.ventas;
create trigger ventas_sellar before insert on public.ventas
  for each row execute function public.sellar_registro();

-- ---------- 4) Cita y lavado van juntos ----------
-- Guardar el lavado cierra la cita; no se puede cobrar dos veces la misma;
-- si se borra el lavado, la cita vuelve a quedar por atender.
create or replace function public.lavado_cita_unica()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.cita_id is null then return new; end if;
  perform 1 from public.citas where id = new.cita_id for update;
  if exists (select 1 from public.lavados where cita_id = new.cita_id) then
    raise exception 'Esa cita ya se había registrado como lavado';
  end if;
  return new;
end $$;
drop trigger if exists lavados_cita_unica on public.lavados;
create trigger lavados_cita_unica before insert on public.lavados
  for each row execute function public.lavado_cita_unica();

create or replace function public.lavado_cierra_cita()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.citas set estado = 'atendida' where id = new.cita_id;
    return new;
  end if;
  update public.citas set estado = 'confirmada'
   where id = old.cita_id and estado = 'atendida'
     and not exists (select 1 from public.lavados where cita_id = old.cita_id);
  return old;
end $$;
drop trigger if exists lavados_cierra_cita on public.lavados;
create trigger lavados_cierra_cita after insert or delete on public.lavados
  for each row execute function public.lavado_cierra_cita();

update public.citas c set estado = 'atendida'
 where c.estado in ('pendiente', 'confirmada')
   and exists (select 1 from public.lavados l where l.cita_id = c.id);

-- ---------- 5) "No escribirle" vale para todo ----------
-- Quien pidió que no le escriban tampoco sale en los recordatorios.
create or replace function public.no_molestar_apaga_recordatorio()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.tipo = 'no_molestar' then
    update public.recordatorios set activo = false where cliente_telefono = new.cliente_telefono;
  end if;
  return new;
end $$;
drop trigger if exists regresos_no_molestar on public.regresos;
create trigger regresos_no_molestar after insert on public.regresos
  for each row execute function public.no_molestar_apaga_recordatorio();

update public.recordatorios r set activo = false
 where r.activo and exists (select 1 from public.regresos g
        where g.tipo = 'no_molestar' and g.cliente_telefono = r.cliente_telefono);

-- Si el cliente se vuelve a anotar, sí quiere mensajes otra vez.
create or replace function public.guardar_recordatorio()
returns trigger language plpgsql security definer set search_path = public
as $$
declare hoy date := (now() at time zone 'America/Mexico_City')::date;
begin
  new.cliente_telefono := right(regexp_replace(new.cliente_telefono, '\D', '', 'g'), 10);
  if new.origen = 'qr' or auth.uid() is null then            -- desde el QR: siempre cuenta desde hoy
    new.origen := 'qr'; new.ultimo_lavado := hoy; new.ultimo_aviso := null; new.activo := true;
  end if;
  delete from public.regresos where tipo = 'no_molestar' and cliente_telefono = new.cliente_telefono;
  update public.recordatorios r
     set cliente_nombre = case when new.cliente_nombre = 'Cliente' then r.cliente_nombre else new.cliente_nombre end,
         vehiculo       = coalesce(new.vehiculo, r.vehiculo),
         cada_dias      = new.cada_dias,
         ultimo_lavado  = greatest(r.ultimo_lavado, new.ultimo_lavado),
         ultimo_aviso   = null,
         activo         = true
   where r.cliente_telefono = new.cliente_telefono;
  if found then return null; end if;                          -- ya existía: no se inserta otro
  return new;
end $$;

-- ---------- 6) Historial por placa para todo el personal ----------
-- Antes un empleado solo veía los autos que atendió él. Ahora ve todas las visitas,
-- pero el dinero de los lavados de otros sigue siendo solo para el administrador.
create or replace function public.buscar_placas(p_placa text, p_exacta boolean default false)
returns table (id bigint, fecha timestamptz, placas text, vehiculo text, tipo_vehiculo text, servicio_id smallint,
               empleado_id uuid, cliente_nombre text, cliente_telefono text, danos text, fotos text[], notas text,
               entregado timestamptz, entregado_por uuid, registrado_por uuid, monto numeric, forma_pago text)
language plpgsql stable security definer set search_path = public
as $$
#variable_conflict use_column
declare
  q text := upper(regexp_replace(coalesce(p_placa, ''), '[^A-Za-z0-9]', '', 'g'));
  adm boolean := public.es_admin(); yo uuid := (public.mi_empleado()).id;
begin
  if not public.es_personal() then raise exception 'No tienes permiso para esto.'; end if;
  if q = '' then return; end if;
  return query
    select l.id, l.fecha, l.placas, l.vehiculo, l.tipo_vehiculo, l.servicio_id, l.empleado_id, l.cliente_nombre,
           l.cliente_telefono, l.danos, l.fotos, l.notas, l.entregado, l.entregado_por, l.registrado_por,
           case when adm or l.empleado_id = yo or l.registrado_por = auth.uid() then l.monto end,
           case when adm or l.empleado_id = yo or l.registrado_por = auth.uid() then l.forma_pago end
    from public.lavados l
    where case when p_exacta then l.placas = q else l.placas like '%' || q || '%' end
    order by l.fecha desc limit 300;
end $$;

-- Última visita de cada cliente, contando los lavados de todo el equipo (para "Que regresen").
-- Un lavado que venía de cita es una sola visita.
create or replace function public.clientes_visitas()
returns table (tel text, nombre text, auto text, ultima date, visitas int)
language plpgsql stable security definer set search_path = public
as $$
#variable_conflict use_column
declare desde date := (now() at time zone 'America/Mexico_City')::date - 365;
begin
  if not public.es_personal() then raise exception 'No tienes permiso para esto.'; end if;
  return query
    with v as (
      select public.telefono_10(l.cliente_telefono) t, (l.fecha at time zone 'America/Mexico_City')::date d, l.cliente_nombre n, l.vehiculo a
        from public.lavados l where l.cliente_telefono is not null and l.fecha >= desde
      union all
      select public.telefono_10(c.cliente_telefono), c.fecha, c.cliente_nombre, c.vehiculo
        from public.citas c where c.estado = 'atendida' and c.fecha >= desde
          and not exists (select 1 from public.lavados l where l.cita_id = c.id)
    )
    select v.t, (array_agg(v.n order by v.d desc) filter (where v.n is not null))[1],
           (array_agg(v.a order by v.d desc) filter (where v.a is not null))[1],
           max(v.d), count(distinct v.d)::int
    from v where v.t ~ '^[0-9]{10}$' group by v.t order by v.t;
end $$;

-- Un auto sin entregar ya no desaparece a los 3 días (hay trabajos que tardan más)
create or replace function public.autos_en_local()
returns table (id bigint, fecha timestamptz, placas text, vehiculo text, tipo_vehiculo text,
               servicio_id smallint, empleado_id uuid, cliente_nombre text, danos text, fotos text[])
language sql stable security definer set search_path = public
as $$
  select l.id, l.fecha, l.placas, l.vehiculo, l.tipo_vehiculo, l.servicio_id, l.empleado_id, l.cliente_nombre, l.danos, l.fotos
  from public.lavados l
  where public.es_personal() and l.entregado is null and l.fecha > now() - interval '30 days'
  order by l.fecha
$$;

-- ---------- 7) Checador con PIN: que el bloqueo por intentos sí funcione ----------
-- Antes, al marcar el error se deshacía también el registro del intento fallido
-- y nunca se bloqueaba. Ahora el error se devuelve sin cancelar lo anotado.
create or replace function public.checar_pin(p_token text, p_pin text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare
  emp public.empleados; t text; r public.asistencias;
begin
  if p_token is null or not exists (select 1 from public.checadores where token_hash = encode(digest(p_token, 'sha256'), 'hex')) then
    raise exception 'Este aparato no está activado como checador';
  end if;
  if (select count(*) from public.checador_fallos where creado > now() - interval '10 minutes') >= 15 then
    raise exception 'Demasiados intentos. Espera unos minutos.';
  end if;
  if p_pin is null or p_pin !~ '^[0-9]{4}$' then raise exception 'El PIN son 4 números'; end if;
  select e.* into emp from public.empleados e join public.empleados_pin p on p.empleado_id = e.id
   where e.activo and p.pin_hash = crypt(p_pin, p.pin_hash) limit 1;
  if emp.id is null then
    insert into public.checador_fallos default values;
    delete from public.checador_fallos where creado < now() - interval '1 day';
    return json_build_object('error', 'PIN incorrecto');
  end if;
  if exists (select 1 from public.asistencias where empleado_id = emp.id and fecha > now() - interval '1 minute') then
    raise exception 'Ya checaste hace un momento, %', split_part(emp.nombre, ' ', 1);
  end if;
  t := public._siguiente_tipo(emp.id);
  insert into public.asistencias (empleado_id, tipo, metodo, registrado_por) values (emp.id, t, 'tablet', null) returning * into r;
  return json_build_object('nombre', emp.nombre, 'tipo', r.tipo, 'fecha', r.fecha);
end $$;

-- ---------- Permisos ----------
revoke all on function public.buscar_placas(text, boolean) from public, anon;
revoke all on function public.clientes_visitas() from public, anon;
grant execute on function public.buscar_placas(text, boolean) to authenticated;
grant execute on function public.clientes_visitas() to authenticated;
revoke all on function public.autos_en_local() from public, anon;
grant execute on function public.autos_en_local() to authenticated;
revoke all on function public.checar_pin(text, text) from public;
grant execute on function public.checar_pin(text, text) to anon, authenticated;

notify pgrst, 'reload schema';
