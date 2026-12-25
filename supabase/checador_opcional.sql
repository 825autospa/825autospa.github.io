-- =========================================================
-- 825 AutoSpa · Checar entrada y salida: obligatorio u opcional por empleado
-- Pégalo completo en Supabase > SQL Editor > Run (se puede correr más de una vez).
-- Antes deben estar corridos asistencia.sql y coherencia.sql.
--   · empleados.checa = false: no se le cuentan faltas ni retardos y no puede checar.
--   · Desde el celular solo se checa estando en el autolavado (la ubicación es obligatoria).
-- =========================================================
alter table public.empleados add column if not exists checa boolean not null default true;

-- Marcar desde el celular (empleado con cuenta)
create or replace function public.checar(p_lat double precision, p_lng double precision)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare
  me public.empleados; a public.ajustes; dist integer; t text; r public.asistencias;
begin
  select * into me from public.mi_empleado();
  if me.id is null then raise exception 'No tienes acceso al sistema'; end if;
  if not me.checa then raise exception 'Tú no necesitas checar entrada ni salida'; end if;
  select * into a from public.ajustes where id = 1;
  if a.checador_lat is null then
    raise exception 'Todavía no se guarda la ubicación del autolavado. Pídeselo al administrador.';
  end if;
  if p_lat is null or p_lng is null then raise exception 'Activa la ubicación del celular para checar'; end if;
  dist := round(6371000 * 2 * asin(sqrt(
    power(sin(radians(p_lat - a.checador_lat) / 2), 2) +
    cos(radians(a.checador_lat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - a.checador_lng) / 2), 2))));
  if dist > a.checador_radio then
    raise exception 'Estás a % m del autolavado. Solo se puede checar en el local.', dist;
  end if;
  -- Evita dobles toques
  if exists (select 1 from public.asistencias where empleado_id = me.id and fecha > now() - interval '1 minute') then
    raise exception 'Ya checaste hace un momento';
  end if;
  t := public._siguiente_tipo(me.id);
  insert into public.asistencias (empleado_id, tipo, metodo, distancia_m) values (me.id, t, 'celular', dist) returning * into r;
  return json_build_object('nombre', me.nombre, 'tipo', r.tipo, 'fecha', r.fecha, 'distancia', dist);
end $$;

-- Marcar en la tablet con PIN: quien no checa tampoco puede marcar ahí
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
  if not emp.checa then
    return json_build_object('error', split_part(emp.nombre, ' ', 1) || ', tú no necesitas checar');
  end if;
  if exists (select 1 from public.asistencias where empleado_id = emp.id and fecha > now() - interval '1 minute') then
    raise exception 'Ya checaste hace un momento, %', split_part(emp.nombre, ' ', 1);
  end if;
  t := public._siguiente_tipo(emp.id);
  insert into public.asistencias (empleado_id, tipo, metodo, registrado_por) values (emp.id, t, 'tablet', null) returning * into r;
  return json_build_object('nombre', emp.nombre, 'tipo', r.tipo, 'fecha', r.fecha);
end $$;

revoke all on function public.checar(double precision, double precision) from public, anon;
grant execute on function public.checar(double precision, double precision) to authenticated;
revoke all on function public.checar_pin(text, text) from public;
grant execute on function public.checar_pin(text, text) to anon, authenticated;

notify pgrst, 'reload schema';
