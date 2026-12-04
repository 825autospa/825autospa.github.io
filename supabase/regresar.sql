-- =========================================================
-- 825 AutoSpa · "Que regresen": invitar a clientes que no han vuelto
-- Pégalo completo en Supabase > SQL Editor > Run (se puede correr más de una vez).
-- Guarda a quién se invitó y quién pidió que no le escriban.
-- =========================================================
create table if not exists public.regresos (
  id               bigint generated always as identity primary key,
  cliente_telefono text not null check (cliente_telefono ~ '^[0-9]{10}$'),
  cliente_nombre   text check (char_length(cliente_nombre) <= 80),
  tipo             text not null default 'invitado' check (tipo in ('invitado', 'no_molestar')),
  creado           timestamptz not null default now(),
  por              uuid default auth.uid() references auth.users (id) on delete set null
);
create index if not exists regresos_tel on public.regresos (cliente_telefono, creado desc);
alter table public.regresos enable row level security;

drop policy if exists regresos_personal on public.regresos;
create policy regresos_personal on public.regresos for all to authenticated
  using (public.es_personal()) with check (public.es_personal());

grant select, insert, delete on public.regresos to authenticated;
grant usage, select on all sequences in schema public to authenticated;
