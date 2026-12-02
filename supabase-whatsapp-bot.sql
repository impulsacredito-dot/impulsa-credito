-- =====================================================================
-- IMPULSA CRÉDITO — Asistente de WhatsApp (tablas y permisos)
-- =====================================================================
-- Guarda las conversaciones de WhatsApp y el interruptor del asistente.
--
--   wa_config          una sola fila: el interruptor del asistente
--                        bot_activo  -> true: contesta / false: apagado
--                        modo        -> 'fuera_de_horario' (recomendado):
--                                       contesta de noche, los domingos y
--                                       fuera de 10:00 a 19:00
--                                       'siempre': contesta a toda hora,
--                                       salvo en chats que atiende el equipo
--                        pausa_tras_humano_horas -> cuando alguien del
--                                       equipo responde un chat, el asistente
--                                       se calla ahí durante estas horas
--   wa_conversaciones  una fila por número; requiere_humano = true cuando
--                      el asistente pasó el chat a un asesor
--   wa_mensajes        cada mensaje (cliente, asistente o equipo)
--
-- SEGURIDAD: la función del asistente escribe con la llave de servicio.
-- Desde la web solo el administrador y Soporte pueden leer; nadie más.
--
-- CÓMO USARLO: Supabase → SQL Editor → New query → pega TODO → Run
-- Ejecútalo DESPUÉS de supabase-equipo-soporte.sql. Es seguro repetirlo.
-- =====================================================================

create table if not exists public.wa_config (
  id                       int primary key default 1 check (id = 1),
  bot_activo               boolean not null default true,
  modo                     text not null default 'fuera_de_horario'
                           check (modo in ('fuera_de_horario', 'siempre')),
  pausa_tras_humano_horas  int not null default 12 check (pausa_tras_humano_horas between 1 and 72),
  actualizado_en           timestamptz not null default now()
);
insert into public.wa_config (id) values (1) on conflict (id) do nothing;

create table if not exists public.wa_conversaciones (
  telefono           text primary key,
  nombre             text,
  requiere_humano    boolean not null default false,
  motivo             text,
  bot_pausado_hasta  timestamptz,
  ultimo_mensaje_en  timestamptz not null default now(),
  creado_en          timestamptz not null default now()
);

create table if not exists public.wa_mensajes (
  id         bigint generated always as identity primary key,
  wa_id      text unique,
  telefono   text not null references public.wa_conversaciones (telefono) on delete cascade,
  autor      text not null check (autor in ('cliente', 'bot', 'equipo')),
  texto      text,
  creado_en  timestamptz not null default now()
);
create index if not exists idx_wa_mensajes_chat on public.wa_mensajes (telefono, creado_en desc);
create index if not exists idx_wa_conv_humano on public.wa_conversaciones (requiere_humano, ultimo_mensaje_en desc);

alter table public.wa_config         enable row level security;
alter table public.wa_conversaciones enable row level security;
alter table public.wa_mensajes       enable row level security;

-- leer: administrador y Soporte
drop policy if exists "equipo: ver config bot"      on public.wa_config;
drop policy if exists "equipo: ver conversaciones"  on public.wa_conversaciones;
drop policy if exists "equipo: ver mensajes"        on public.wa_mensajes;
create policy "equipo: ver config bot"     on public.wa_config         for select to authenticated using (public.es_admin() or public.es_soporte());
create policy "equipo: ver conversaciones" on public.wa_conversaciones for select to authenticated using (public.es_admin() or public.es_soporte());
create policy "equipo: ver mensajes"       on public.wa_mensajes       for select to authenticated using (public.es_admin() or public.es_soporte());

-- cambiar: solo el administrador (prender/apagar el asistente, marcar un chat como atendido)
drop policy if exists "admin: cambiar config bot"      on public.wa_config;
drop policy if exists "admin: cambiar conversaciones"  on public.wa_conversaciones;
create policy "admin: cambiar config bot"     on public.wa_config         for update to authenticated using (public.es_admin()) with check (public.es_admin());
create policy "admin: cambiar conversaciones" on public.wa_conversaciones for update to authenticated using (public.es_admin()) with check (public.es_admin());

-- ---------- limpieza: borra mensajes de más de 90 días ----------
-- Úsala cuando quieras (SQL Editor → select public.wa_limpiar();)
create or replace function public.wa_limpiar()
returns int language sql security definer set search_path = public as $$
  with b as (delete from public.wa_mensajes where creado_en < now() - interval '90 days' returning 1)
  select count(*)::int from b;
$$;
revoke all on function public.wa_limpiar() from public, anon, authenticated;

-- ---------- comprobación: debe mostrar tablas = 3 y config = 1 ----------
select
  (select count(*) from information_schema.tables
    where table_schema = 'public' and table_name in ('wa_config', 'wa_conversaciones', 'wa_mensajes')) as tablas,
  (select count(*) from public.wa_config) as config;
