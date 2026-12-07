-- =========================================================
-- Apariencia de la página pública (se elige en el sistema > Mi página)
-- estilo: 'apple' o 'clasico' · color: nombre de la paleta · modo: 'oscuro' o 'claro'
-- Correr una sola vez en Supabase > SQL Editor > Run.
-- =========================================================
alter table public.ajustes add column if not exists sitio_estilo text not null default 'apple';
alter table public.ajustes add column if not exists sitio_color  text not null default 'dorado';
alter table public.ajustes add column if not exists sitio_modo   text not null default 'oscuro';

alter table public.ajustes drop constraint if exists ajustes_sitio_estilo_chk;
alter table public.ajustes add constraint ajustes_sitio_estilo_chk check (sitio_estilo in ('apple', 'clasico'));
alter table public.ajustes drop constraint if exists ajustes_sitio_modo_chk;
alter table public.ajustes add constraint ajustes_sitio_modo_chk check (sitio_modo in ('oscuro', 'claro'));
alter table public.ajustes drop constraint if exists ajustes_sitio_color_chk;
alter table public.ajustes add constraint ajustes_sitio_color_chk check (sitio_color in
  ('dorado', 'naranja', 'rojo', 'rosa', 'morado', 'indigo', 'azul', 'cian', 'menta', 'verde', 'grafito'));

notify pgrst, 'reload schema';
