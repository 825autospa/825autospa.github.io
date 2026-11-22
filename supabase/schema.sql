-- =========================================================
-- 825 AutoSpa — Base de datos del sistema de gestión
-- Supabase (PostgreSQL). Se aplica una sola vez en un proyecto nuevo.
--
-- Tablas: servicios, empleados, horarios, citas, lavados, ajustes
-- Seguridad: Row Level Security en todas las tablas.
--   · Público (anon): solo ve nombres de servicios, consulta horarios
--     libres y crea citas "pendientes" desde la página.
--   · Empleado: registra lavados, ve y atiende citas, ve su horario.
--   · Administrador: todo, incluidos empleados, horarios y reportes.
-- =========================================================

-- ---------- Ajustes generales (capacidad, horario de atención) ----------
create table public.ajustes (
  id            smallint primary key default 1 check (id = 1),   -- una sola fila
  capacidad_hora smallint not null default 2 check (capacidad_hora between 1 and 20),
  hora_apertura time not null default '09:00',
  hora_cierre   time not null default '18:00',
  dias_abierto  smallint[] not null default '{0,1,2,3,4,5,6}',   -- 0 = domingo
  dias_anticipacion smallint not null default 21 check (dias_anticipacion between 1 and 90),
  actualizado   timestamptz not null default now()
);
insert into public.ajustes (id) values (1);

-- ---------- Servicios ----------
create table public.servicios (
  id          smallint generated always as identity primary key,
  nombre      text not null unique check (char_length(nombre) between 2 and 80),
  precio_base numeric(10,2) check (precio_base >= 0),     -- interno: el público no lo ve
  duracion_min smallint not null default 30 check (duracion_min between 5 and 600),
  activo      boolean not null default true,
  orden       smallint not null default 100
);
insert into public.servicios (nombre, precio_base, duracion_min, orden) values
  ('Lavado con espuma activa (carro)',            80,  30, 1),
  ('Lavado con cera / teflón (carro)',           100,  40, 2),
  ('Lavado camioneta',                           100,  40, 3),
  ('Lavado camioneta con cera / teflón',         120,  50, 4),
  ('Lavado camioneta familiar grande',           120,  50, 5),
  ('Lavado camioneta familiar con cera / teflón',140,  60, 6),
  ('Lavado de moto',                              50,  25, 7),
  ('Lavado de motor',                             80,  30, 8),
  ('Lavado de vestiduras',                       250, 180, 9),
  ('Limpieza de cielo',                          250,  90, 10),
  ('Restauración de vinil',                     null,  60, 11),
  ('Descontaminación de vidrios',                450, 120, 12),
  ('Pulido de faros',                            250,  60, 13);

-- ---------- Empleados (y administradores) ----------
create table public.empleados (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid unique references auth.users (id) on delete set null,  -- su cuenta de acceso
  nombre     text not null check (char_length(nombre) between 2 and 80),
  telefono   text check (telefono ~ '^[0-9 +()-]{7,20}$'),
  rol        text not null default 'empleado' check (rol in ('admin', 'empleado')),
  activo     boolean not null default true,
  creado     timestamptz not null default now()
);

-- ---------- Horarios semanales de cada empleado ----------
create table public.horarios (
  id          bigint generated always as identity primary key,
  empleado_id uuid not null references public.empleados (id) on delete cascade,
  dia_semana  smallint not null check (dia_semana between 0 and 6),   -- 0 = domingo
  hora_inicio time not null,
  hora_fin    time not null,
  check (hora_fin > hora_inicio),
  unique (empleado_id, dia_semana)
);

-- ---------- Citas ----------
create table public.citas (
  id              bigint generated always as identity primary key,
  creada          timestamptz not null default now(),
  origen          text not null default 'interno' check (origen in ('web', 'interno')),
  estado          text not null default 'pendiente'
                  check (estado in ('pendiente', 'confirmada', 'atendida', 'cancelada', 'no_vino')),
  cliente_nombre  text not null check (char_length(cliente_nombre) between 2 and 80),
  cliente_telefono text not null check (cliente_telefono ~ '^[0-9 +()-]{10,20}$'),
  vehiculo        text check (char_length(vehiculo) <= 80),
  tipo_vehiculo   text not null default 'carro'
                  check (tipo_vehiculo in ('carro', 'camioneta', 'familiar', 'moto', 'otro')),
  servicio_id     smallint references public.servicios (id),
  fecha           date not null,
  hora            time not null,
  notas           text check (char_length(notas) <= 500),
  empleado_id     uuid references public.empleados (id) on delete set null
);
create index citas_fecha_idx on public.citas (fecha, hora);

-- ---------- Lavados realizados ----------
create table public.lavados (
  id            bigint generated always as identity primary key,
  fecha         timestamptz not null default now(),
  placas        text check (char_length(placas) <= 12),
  vehiculo      text check (char_length(vehiculo) <= 80),          -- marca, modelo, color
  tipo_vehiculo text not null default 'carro'
                check (tipo_vehiculo in ('carro', 'camioneta', 'familiar', 'moto', 'otro')),
  servicio_id   smallint not null references public.servicios (id),
  monto         numeric(10,2) not null check (monto >= 0 and monto <= 100000),
  forma_pago    text not null default 'efectivo'
                check (forma_pago in ('efectivo', 'tarjeta', 'transferencia')),
  empleado_id   uuid references public.empleados (id) on delete set null,   -- quién lo lavó
  cita_id       bigint references public.citas (id) on delete set null,
  cliente_nombre text check (char_length(cliente_nombre) <= 80),
  cliente_telefono text check (cliente_telefono is null or cliente_telefono ~ '^[0-9 +()-]{7,20}$'),
  notas         text check (char_length(notas) <= 500),
  registrado_por uuid default auth.uid() references auth.users (id) on delete set null
);
create index lavados_fecha_idx on public.lavados (fecha);
create index lavados_empleado_idx on public.lavados (empleado_id);

-- =========================================================
-- Funciones de apoyo (security definer: leen empleados sin recursión de RLS)
-- =========================================================
create or replace function public.mi_empleado()
returns public.empleados
language sql stable security definer set search_path = public
as $$ select * from public.empleados where user_id = auth.uid() and activo limit 1 $$;

create or replace function public.es_personal()
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.empleados where user_id = auth.uid() and activo) $$;

create or replace function public.es_admin()
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.empleados where user_id = auth.uid() and activo and rol = 'admin') $$;

-- Horarios ocupados de un día (para el formulario público): solo cuenta, sin datos personales
create or replace function public.horarios_disponibles(p_fecha date)
returns table (hora time, libres int)
language plpgsql stable security definer set search_path = public
as $$
declare
  a public.ajustes;
  hoy date := (now() at time zone 'America/Mexico_City')::date;     -- fecha de México, no del servidor
  ahora time := (now() at time zone 'America/Mexico_City')::time;
begin
  select * into a from public.ajustes where id = 1;
  if p_fecha < hoy or p_fecha > hoy + a.dias_anticipacion
     or not (extract(dow from p_fecha)::smallint = any (a.dias_abierto)) then
    return;
  end if;
  return query
    with slots as (
      select s::time as h
      from generate_series(p_fecha + a.hora_apertura, p_fecha + a.hora_cierre - interval '1 hour', interval '1 hour') s
    )
    select slots.h,
           greatest(0, a.capacidad_hora - (select count(*)::int from public.citas c
               where c.fecha = p_fecha and extract(hour from c.hora) = extract(hour from slots.h)
                 and c.estado in ('pendiente', 'confirmada')))
    from slots
    where (p_fecha > hoy or slots.h > ahora)
    order by slots.h;
end $$;

-- Validación de citas que llegan desde la página (anti-abuso y cupo)
create or replace function public.validar_cita_web()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  a public.ajustes; ocupadas int; del_tel int;
  hoy date := (now() at time zone 'America/Mexico_City')::date;
  ahora time := (now() at time zone 'America/Mexico_City')::time;
begin
  if new.origen <> 'web' then return new; end if;
  select * into a from public.ajustes where id = 1;
  new.estado := 'pendiente';           -- el público no puede elegir estado
  new.empleado_id := null;
  if new.fecha < hoy or new.fecha > hoy + a.dias_anticipacion
     or (new.fecha = hoy and new.hora <= ahora) then
    raise exception 'Fecha fuera de rango';
  end if;
  if not (extract(dow from new.fecha)::smallint = any (a.dias_abierto))
     or new.hora < a.hora_apertura or new.hora >= a.hora_cierre then
    raise exception 'Fuera del horario de atención';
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
create trigger citas_validar_web before insert on public.citas
  for each row execute function public.validar_cita_web();

-- Cuentas que se registraron pero aún no son empleados (para que el admin las apruebe)
create or replace function public.cuentas_pendientes()
returns table (user_id uuid, email text, creada timestamptz)
language sql stable security definer set search_path = public
as $$
  select u.id, u.email::text, u.created_at
  from auth.users u
  where public.es_admin()
    and not exists (select 1 from public.empleados e where e.user_id = u.id)
  order by u.created_at desc
$$;

-- =========================================================
-- Row Level Security
-- =========================================================
alter table public.ajustes   enable row level security;
alter table public.servicios enable row level security;
alter table public.empleados enable row level security;
alter table public.horarios  enable row level security;
alter table public.citas     enable row level security;
alter table public.lavados   enable row level security;

-- Ajustes: cualquiera lee (el formulario necesita el horario); solo admin cambia
create policy ajustes_leer on public.ajustes for select using (true);
create policy ajustes_admin on public.ajustes for update to authenticated using (public.es_admin()) with check (public.es_admin());

-- Servicios: el público ve nombre (el precio está bloqueado por columna, abajo); admin edita
create policy servicios_leer on public.servicios for select using (activo or public.es_personal());
create policy servicios_admin_ins on public.servicios for insert to authenticated with check (public.es_admin());
create policy servicios_admin_upd on public.servicios for update to authenticated using (public.es_admin()) with check (public.es_admin());

-- Empleados: el personal ve la lista; solo admin administra
create policy empleados_leer on public.empleados for select to authenticated using (public.es_personal());
create policy empleados_admin_ins on public.empleados for insert to authenticated with check (public.es_admin());
create policy empleados_admin_upd on public.empleados for update to authenticated using (public.es_admin()) with check (public.es_admin());
create policy empleados_admin_del on public.empleados for delete to authenticated using (public.es_admin());

-- Horarios: el personal los ve; admin los define
create policy horarios_leer on public.horarios for select to authenticated using (public.es_personal());
create policy horarios_admin_all on public.horarios for all to authenticated using (public.es_admin()) with check (public.es_admin());

-- Citas: el público solo puede CREAR (de la web); el personal ve y actualiza; admin borra
create policy citas_web_crear on public.citas for insert to anon with check (origen = 'web' and estado = 'pendiente');
create policy citas_personal_crear on public.citas for insert to authenticated with check (public.es_personal());
create policy citas_personal_leer on public.citas for select to authenticated using (public.es_personal());
create policy citas_personal_upd on public.citas for update to authenticated using (public.es_personal()) with check (public.es_personal());
create policy citas_admin_del on public.citas for delete to authenticated using (public.es_admin());

-- Lavados: el personal registra y ve; solo admin corrige o borra
create policy lavados_personal_crear on public.lavados for insert to authenticated with check (public.es_personal());
create policy lavados_personal_leer on public.lavados for select to authenticated
  using (public.es_admin() or (public.es_personal() and (empleado_id = (public.mi_empleado()).id or registrado_por = auth.uid())));
create policy lavados_admin_upd on public.lavados for update to authenticated using (public.es_admin()) with check (public.es_admin());
create policy lavados_admin_del on public.lavados for delete to authenticated using (public.es_admin());

-- ---------- Permisos por columna para el público ----------
revoke all on public.servicios from anon;
grant select (id, nombre, duracion_min, activo, orden) on public.servicios to anon;   -- sin precios
revoke all on public.citas from anon;
grant insert (origen, cliente_nombre, cliente_telefono, vehiculo, tipo_vehiculo, servicio_id, fecha, hora, notas)
  on public.citas to anon;
revoke all on public.empleados, public.horarios, public.lavados from anon;
grant select on public.ajustes to anon;
grant execute on function public.horarios_disponibles(date) to anon, authenticated;
revoke execute on function public.cuentas_pendientes() from public, anon;
grant execute on function public.cuentas_pendientes() to authenticated;

-- =========================================================
-- Primer administrador: después de que Freddy cree su cuenta en /sistema,
-- ejecutar (cambiando el correo):
--   insert into public.empleados (user_id, nombre, rol)
--   select id, 'Freddy', 'admin' from auth.users where email = 'CORREO_DE_FREDDY';
-- =========================================================
