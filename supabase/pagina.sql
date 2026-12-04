-- =========================================================
-- 825 AutoSpa · Editor de la página principal
-- Pégalo completo en Supabase > SQL Editor > Run (se puede correr más de una vez).
-- Agrega: aviso destacado, publicaciones (avisos y promociones con foto)
-- y una carpeta pública para las fotos.
-- =========================================================

-- Aviso destacado que sale en todas las páginas
alter table public.ajustes add column if not exists aviso text check (char_length(aviso) <= 200);
alter table public.ajustes add column if not exists aviso_activo boolean not null default false;

-- Publicaciones de la página principal
create table if not exists public.publicaciones (
  id          bigint generated always as identity primary key,
  titulo      text not null check (char_length(titulo) between 1 and 120),
  texto       text check (char_length(texto) <= 1000),
  etiqueta    text check (char_length(etiqueta) <= 30),
  imagen_url  text,
  boton_texto text check (char_length(boton_texto) <= 40),
  boton_url   text check (char_length(boton_url) <= 300),
  activo      boolean not null default true,
  fijado      boolean not null default false,
  vence       date,
  creado      timestamptz not null default now()
);
alter table public.publicaciones enable row level security;

drop policy if exists publicaciones_leer on public.publicaciones;
create policy publicaciones_leer on public.publicaciones for select
  using ((activo and (vence is null or vence >= (now() at time zone 'America/Mexico_City')::date)) or public.es_personal());

drop policy if exists publicaciones_admin on public.publicaciones;
create policy publicaciones_admin on public.publicaciones for all to authenticated
  using (public.es_admin()) with check (public.es_admin());

grant select on public.publicaciones to anon;
grant select, insert, update, delete on public.publicaciones to authenticated;

-- Carpeta pública para las fotos de las publicaciones
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pagina', 'pagina', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists pagina_subir on storage.objects;
create policy pagina_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'pagina' and public.es_admin());

drop policy if exists pagina_ver on storage.objects;
create policy pagina_ver on storage.objects for select to authenticated
  using (bucket_id = 'pagina');

drop policy if exists pagina_borrar on storage.objects;
create policy pagina_borrar on storage.objects for delete to authenticated
  using (bucket_id = 'pagina' and public.es_admin());
