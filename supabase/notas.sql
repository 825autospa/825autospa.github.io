-- =========================================================
-- 825 AutoSpa · Notas del equipo
-- Pégalo completo en Supabase > SQL Editor > Run (se puede correr más de una vez).
--   · Compartidas (las ve todo el personal) o "solo para mí".
--   · Cualquiera del personal puede marcar una nota compartida como hecha o fijarla.
--   · Solo quien la escribió (o el administrador) puede cambiar el texto o borrarla.
-- =========================================================
create table if not exists public.notas (
  id       bigint generated always as identity primary key,
  creado   timestamptz not null default now(),
  editado  timestamptz,
  autor    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  texto    text not null check (char_length(btrim(texto)) between 1 and 2000),
  color    text not null default '' check (color in ('', 'amarillo', 'verde', 'azul', 'rosa')),
  privada  boolean not null default false,
  fijada   boolean not null default false,
  hecha    boolean not null default false
);
create index if not exists notas_orden on public.notas (fijada desc, creado desc);
alter table public.notas enable row level security;

drop policy if exists notas_leer on public.notas;
create policy notas_leer on public.notas for select to authenticated
  using (public.es_personal() and (not privada or autor = auth.uid()));
drop policy if exists notas_crear on public.notas;
create policy notas_crear on public.notas for insert to authenticated
  with check (public.es_personal() and autor = auth.uid());
drop policy if exists notas_cambiar on public.notas;
create policy notas_cambiar on public.notas for update to authenticated
  using (public.es_personal() and (not privada or autor = auth.uid()))
  with check (public.es_personal() and (not privada or autor = auth.uid()));
drop policy if exists notas_borrar on public.notas;
create policy notas_borrar on public.notas for delete to authenticated
  using (autor = auth.uid() or public.es_admin());

-- Los demás solo pueden marcarla como hecha o fijarla; el texto es de quien la escribió
create or replace function public.notas_cuidar()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  new.autor := old.autor; new.creado := old.creado;
  if auth.uid() is not null and auth.uid() <> old.autor and not public.es_admin() then
    new.texto := old.texto; new.color := old.color; new.privada := old.privada;
  end if;
  if new.texto is distinct from old.texto then new.editado := now(); else new.editado := old.editado; end if;
  return new;
end $$;
drop trigger if exists notas_cuidar on public.notas;
create trigger notas_cuidar before update on public.notas
  for each row execute function public.notas_cuidar();

grant select, insert, update, delete on public.notas to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on public.notas from anon;

notify pgrst, 'reload schema';
