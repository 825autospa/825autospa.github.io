-- =========================================================
-- Control de placas: fotos del auto al llegar, daños que ya traía,
-- hora de entrada y de entrega, y buscador por placa.
-- Correr una sola vez en Supabase > SQL Editor > Run (se puede repetir sin problema).
-- =========================================================

-- 1) Columnas nuevas en lavados
--    La entrada es la hora en que se registró el lavado (columna "fecha").
do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'lavados' and column_name = 'entregado') then
    alter table public.lavados add column entregado timestamptz;
    -- Los lavados de antes ya se entregaron: se marcan con su misma hora
    update public.lavados set entregado = fecha;
  end if;
end $$;
alter table public.lavados add column if not exists entregado_por uuid references auth.users (id) on delete set null;
alter table public.lavados add column if not exists danos text check (char_length(danos) <= 500);
alter table public.lavados add column if not exists fotos text[] not null default '{}';
alter table public.lavados drop constraint if exists lavados_fotos_max;
alter table public.lavados add constraint lavados_fotos_max check (cardinality(fotos) <= 6);

-- Las placas se guardan sin guiones ni espacios (ABC-123-D → ABC123D) para que el buscador las encuentre
update public.lavados set placas = nullif(upper(regexp_replace(placas, '[^A-Za-z0-9]', '', 'g')), '')
 where placas is not null and placas <> upper(regexp_replace(placas, '[^A-Za-z0-9]', '', 'g'));

create index if not exists lavados_placas_idx on public.lavados (placas);
create index if not exists lavados_en_local_idx on public.lavados (fecha) where entregado is null;

-- 2) Autos que siguen en el local (todo el personal los ve, para poder entregarlos)
create or replace function public.autos_en_local()
returns table (id bigint, fecha timestamptz, placas text, vehiculo text, tipo_vehiculo text,
               servicio_id smallint, empleado_id uuid, cliente_nombre text, danos text, fotos text[])
language sql stable security definer set search_path = public
as $$
  select l.id, l.fecha, l.placas, l.vehiculo, l.tipo_vehiculo, l.servicio_id, l.empleado_id, l.cliente_nombre, l.danos, l.fotos
  from public.lavados l
  where public.es_personal() and l.entregado is null and l.fecha > now() - interval '3 days'
  order by l.fecha
$$;

-- 3) Entregar un auto (cualquiera del personal; queda quién y a qué hora)
create or replace function public.entregar_lavado(p_id bigint)
returns timestamptz language plpgsql security definer set search_path = public
as $$
declare t timestamptz;
begin
  if not public.es_personal() then raise exception 'No tienes permiso para esto.'; end if;
  update public.lavados set entregado = now(), entregado_por = auth.uid()
   where id = p_id and entregado is null
  returning entregado into t;
  if t is null then raise exception 'Ese auto ya se había entregado.'; end if;
  return t;
end $$;

revoke all on function public.autos_en_local() from public, anon;
revoke all on function public.entregar_lavado(bigint) from public, anon;
grant execute on function public.autos_en_local() to authenticated;
grant execute on function public.entregar_lavado(bigint) to authenticated;

-- 4) Carpeta PRIVADA para las fotos de los autos (solo el personal las ve)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('autos', 'autos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists autos_subir on storage.objects;
create policy autos_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'autos' and public.es_personal());

drop policy if exists autos_ver on storage.objects;
create policy autos_ver on storage.objects for select to authenticated
  using (bucket_id = 'autos' and public.es_personal());

drop policy if exists autos_borrar on storage.objects;
create policy autos_borrar on storage.objects for delete to authenticated
  using (bucket_id = 'autos' and (public.es_admin() or owner = auth.uid()));

notify pgrst, 'reload schema';
