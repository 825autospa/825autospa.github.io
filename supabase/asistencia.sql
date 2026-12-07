-- =========================================================
-- 825 AutoSpa · Asistencia (checador de entrada y salida)
-- Pégalo completo en Supabase > SQL Editor > Run (se puede correr más de una vez).
--   · Celular: el empleado marca desde el sistema y se revisa que esté en el autolavado.
--   · Tablet en el local: cada empleado pone su PIN de 4 dígitos.
--   · Freddy ve quién llegó, retardos, horas trabajadas y puede corregir.
-- =========================================================
create extension if not exists pgcrypto with schema extensions;

-- Dónde está el autolavado y qué tan lejos se permite checar
alter table public.ajustes add column if not exists checador_lat double precision;
alter table public.ajustes add column if not exists checador_lng double precision;
alter table public.ajustes add column if not exists checador_radio smallint not null default 150 check (checador_radio between 30 and 2000);
alter table public.ajustes add column if not exists tolerancia_min smallint not null default 10 check (tolerancia_min between 0 and 120);

-- Registros de entrada y salida
create table if not exists public.asistencias (
  id           bigint generated always as identity primary key,
  empleado_id  uuid not null references public.empleados (id) on delete cascade,
  tipo         text not null check (tipo in ('entrada', 'salida')),
  fecha        timestamptz not null default now(),
  metodo       text not null default 'celular' check (metodo in ('celular', 'tablet', 'manual')),
  distancia_m  integer,
  notas        text check (char_length(notas) <= 200),
  registrado_por uuid default auth.uid() references auth.users (id) on delete set null
);
create index if not exists asistencias_emp_fecha on public.asistencias (empleado_id, fecha desc);
alter table public.asistencias enable row level security;

drop policy if exists asistencias_leer on public.asistencias;
create policy asistencias_leer on public.asistencias for select to authenticated
  using (public.es_admin() or empleado_id = (public.mi_empleado()).id);
drop policy if exists asistencias_admin on public.asistencias;
create policy asistencias_admin on public.asistencias for all to authenticated
  using (public.es_admin()) with check (public.es_admin());
grant select, insert, update, delete on public.asistencias to authenticated;
revoke all on public.asistencias from anon;

-- PIN de cada empleado (tabla aparte y cerrada: nadie la lee directo)
create table if not exists public.empleados_pin (
  empleado_id uuid primary key references public.empleados (id) on delete cascade,
  pin_hash    text not null,
  creado      timestamptz not null default now()
);
alter table public.empleados_pin enable row level security;
revoke all on public.empleados_pin from anon, authenticated;

-- Aparatos autorizados como checador (tablet del local)
create table if not exists public.checadores (
  id         bigint generated always as identity primary key,
  token_hash text not null unique,
  nombre     text,
  creado     timestamptz not null default now()
);
alter table public.checadores enable row level security;
revoke all on public.checadores from anon, authenticated;

-- Intentos fallidos de PIN (para frenar a quien quiera adivinar)
create table if not exists public.checador_fallos (
  id      bigint generated always as identity primary key,
  creado  timestamptz not null default now()
);
alter table public.checador_fallos enable row level security;
revoke all on public.checador_fallos from anon, authenticated;

-- Siguiente marca del día: si lo último de hoy fue entrada, toca salida
create or replace function public._siguiente_tipo(p_emp uuid)
returns text language sql stable security definer set search_path = public as $$
  select case when (
    select tipo from public.asistencias
    where empleado_id = p_emp
      and (fecha at time zone 'America/Mexico_City')::date = (now() at time zone 'America/Mexico_City')::date
    order by fecha desc limit 1) = 'entrada' then 'salida' else 'entrada' end
$$;

-- Marcar desde el celular (empleado con cuenta)
create or replace function public.checar(p_lat double precision, p_lng double precision)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare
  me public.empleados; a public.ajustes; dist integer; t text; r public.asistencias;
begin
  select * into me from public.mi_empleado();
  if me.id is null then raise exception 'No tienes acceso al sistema'; end if;
  select * into a from public.ajustes where id = 1;
  if a.checador_lat is not null then
    if p_lat is null or p_lng is null then raise exception 'Activa la ubicación del celular para checar'; end if;
    dist := round(6371000 * 2 * asin(sqrt(
      power(sin(radians(p_lat - a.checador_lat) / 2), 2) +
      cos(radians(a.checador_lat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - a.checador_lng) / 2), 2))));
    if dist > a.checador_radio then
      raise exception 'Estás a % m del autolavado. Solo se puede checar en el local.', dist;
    end if;
  end if;
  -- Evita dobles toques
  if exists (select 1 from public.asistencias where empleado_id = me.id and fecha > now() - interval '1 minute') then
    raise exception 'Ya checaste hace un momento';
  end if;
  t := public._siguiente_tipo(me.id);
  insert into public.asistencias (empleado_id, tipo, metodo, distancia_m) values (me.id, t, 'celular', dist) returning * into r;
  return json_build_object('nombre', me.nombre, 'tipo', r.tipo, 'fecha', r.fecha, 'distancia', dist);
end $$;

-- Marcar en la tablet con PIN (no necesita cuenta)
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
  if p_pin !~ '^[0-9]{4}$' then raise exception 'El PIN son 4 números'; end if;
  select e.* into emp from public.empleados e join public.empleados_pin p on p.empleado_id = e.id
   where e.activo and p.pin_hash = crypt(p_pin, p.pin_hash) limit 1;
  if emp.id is null then
    insert into public.checador_fallos default values;
    delete from public.checador_fallos where creado < now() - interval '1 day';
    raise exception 'PIN incorrecto';
  end if;
  if exists (select 1 from public.asistencias where empleado_id = emp.id and fecha > now() - interval '1 minute') then
    raise exception 'Ya checaste hace un momento, %', split_part(emp.nombre, ' ', 1);
  end if;
  t := public._siguiente_tipo(emp.id);
  insert into public.asistencias (empleado_id, tipo, metodo, registrado_por) values (emp.id, t, 'tablet', null) returning * into r;
  return json_build_object('nombre', emp.nombre, 'tipo', r.tipo, 'fecha', r.fecha);
end $$;

-- Freddy pone o cambia el PIN de un empleado
create or replace function public.poner_pin(p_empleado uuid, p_pin text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.es_admin() then raise exception 'Solo el administrador puede cambiar PINs'; end if;
  if p_pin is null then delete from public.empleados_pin where empleado_id = p_empleado; return; end if;
  if p_pin !~ '^[0-9]{4}$' then raise exception 'El PIN deben ser 4 números'; end if;
  if exists (select 1 from public.empleados_pin where empleado_id <> p_empleado and pin_hash = crypt(p_pin, pin_hash)) then
    raise exception 'Ese PIN ya lo tiene otro empleado. Elige otro.';
  end if;
  insert into public.empleados_pin (empleado_id, pin_hash) values (p_empleado, crypt(p_pin, gen_salt('bf')))
  on conflict (empleado_id) do update set pin_hash = excluded.pin_hash, creado = now();
end $$;

-- Quién ya tiene PIN (sin revelar cuál)
create or replace function public.empleados_con_pin()
returns setof uuid language sql stable security definer set search_path = public as $$
  select empleado_id from public.empleados_pin where public.es_admin()
$$;

-- Freddy activa un aparato como checador: devuelve la llave una sola vez
create or replace function public.activar_checador(p_nombre text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare tok text;
begin
  if not public.es_admin() then raise exception 'Solo el administrador puede activar el checador'; end if;
  tok := encode(gen_random_bytes(24), 'hex');
  insert into public.checadores (token_hash, nombre) values (encode(digest(tok, 'sha256'), 'hex'), left(p_nombre, 60));
  return tok;
end $$;

-- Freddy desactiva todos los checadores (por si se pierde la tablet)
create or replace function public.desactivar_checadores()
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.es_admin() then raise exception 'Solo el administrador'; end if;
  delete from public.checadores;
end $$;

-- Permisos: cada función solo para quien le toca
revoke all on function public._siguiente_tipo(uuid) from public, anon, authenticated;
revoke all on function public.checar(double precision, double precision) from public, anon;
revoke all on function public.checar_pin(text, text) from public;
revoke all on function public.poner_pin(uuid, text) from public, anon;
revoke all on function public.empleados_con_pin() from public, anon;
revoke all on function public.activar_checador(text) from public, anon;
revoke all on function public.desactivar_checadores() from public, anon;
grant execute on function public.checar(double precision, double precision) to authenticated;
grant execute on function public.checar_pin(text, text) to anon, authenticated;
grant execute on function public.poner_pin(uuid, text) to authenticated;
grant execute on function public.empleados_con_pin() to authenticated;
grant execute on function public.activar_checador(text) to authenticated;
grant execute on function public.desactivar_checadores() to authenticated;
