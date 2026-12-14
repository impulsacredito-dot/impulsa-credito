-- =====================================================================
-- IMPULSA CRÉDITO — Flujo de trabajo en orden: verificar → cobrar → depositar
-- =====================================================================
-- QUÉ HACE
--  1. Agrega el paso «Pago recibido» entre la solicitud y el depósito:
--       Solicitada (pend_pago) → Pago recibido (activa) → Depositada (completada)
--     Nadie puede marcar «depositada» una operación cuyo pago no se confirmó.
--  2. Permiso nuevo «cobrar» (confirmar que llegó el pago del cliente):
--     Supervisor, Verificación y Tesorería. Depositar sigue siendo «pagar».
--  3. Guarda quién y cuándo confirmó el pago, el número de operación del
--     depósito y el motivo de cada cancelación.
--  4. Una tarjeta solo se puede aprobar si la identidad del cliente ya está
--     verificada (el orden correcto: primero la persona, después la tarjeta).
--  5. Corrige un hueco de seguridad: el cliente solo puede cancelar mientras
--     su operación espera el pago. Antes podía «cancelar» una operación ya
--     depositada y borrarla de tus reportes.
--
-- CÓMO USARLO
--   Supabase → SQL Editor → New query → pega TODO → Run.
--   Es seguro ejecutarlo más de una vez.
--   Hazlo justo después de publicar la versión del panel que trae la
--   «Bandeja de trabajo».
-- =====================================================================


-- ---------- 1. COLUMNAS NUEVAS ----------
alter table public.operaciones add column if not exists pago_recibido_en  timestamptz;
alter table public.operaciones add column if not exists pago_recibido_por uuid references auth.users(id);
alter table public.operaciones add column if not exists deposito_ref      text;
alter table public.operaciones add column if not exists cancelada_motivo  text;


-- ---------- 2. PERMISO NUEVO: cobrar ----------
create or replace function public.ic_permisos_de(p_rol text)
returns text[]
language sql
immutable
as $$
  select case p_rol
    when 'supervisor'   then array['ver_fotos','ver_contacto','ver_cuentas','revisar','cobrar','pagar','notas','ver_reclamos','gestionar_reclamos','auditoria','exportar','registrar_ops']
    when 'verificador'  then array['ver_fotos','ver_contacto','revisar','cobrar','notas','ver_reclamos','gestionar_reclamos','registrar_ops']
    when 'tesoreria'    then array['ver_contacto','ver_cuentas','cobrar','pagar','notas','exportar','registrar_ops']
    when 'soporte'      then array['ver_contacto','notas','ver_reclamos','gestionar_reclamos','registrar_ops']
    when 'cumplimiento' then array['ver_fotos','ver_contacto','ver_cuentas','ver_reclamos','auditoria','exportar']
    else array[]::text[]
  end;
$$;
revoke all on function public.ic_permisos_de(text) from public, anon;

create or replace function public.mi_permisos()
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select case
    when public.es_admin() then array['ver_fotos','ver_contacto','ver_cuentas','revisar','cobrar','pagar','notas','ver_reclamos','gestionar_reclamos','auditoria','exportar','registrar_ops','equipo','eliminar']
    else coalesce((select public.ic_permisos_de(c.rol) from public.consultores c where c.id = auth.uid()), array[]::text[])
  end;
$$;
revoke all on function public.mi_permisos() from public, anon;
grant execute on function public.mi_permisos() to authenticated;


-- ---------- 3. EL ORDEN SE CUIDA EN EL SERVIDOR ----------
-- Operaciones: «Pago recibido» solo desde «Solicitada», y «Depositada»
-- solo desde «Pago recibido». Vale para todos, también para el administrador.
create or replace function public.ic_orden_operacion()
returns trigger
language plpgsql
as $$
begin
  if new.estado is distinct from old.estado then
    if new.estado = 'activa' and old.estado <> 'pend_pago' then
      raise exception 'Solo se confirma el pago de una operación que lo está esperando' using errcode = 'P0001';
    end if;
    if new.estado = 'completada' and old.estado <> 'activa' then
      raise exception 'Primero confirma que llegó el pago de esta operación (paso «Pago recibido»)' using errcode = 'P0001';
    end if;
    if old.estado in ('completada', 'cancelada') then
      raise exception 'Esta operación ya está cerrada' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists orden_operacion on public.operaciones;
create trigger orden_operacion before update on public.operaciones
  for each row execute function public.ic_orden_operacion();

-- Tarjetas: solo se aprueban si la identidad del cliente ya está verificada
create or replace function public.ic_orden_tarjeta()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.estado = 'verificada' and old.estado is distinct from 'verificada'
     and not exists (select 1 from public.documentos d
                      where d.user_id = new.user_id and d.estado = 'verificado'
                        and coalesce(d.archivada, false) = false) then
    raise exception 'Primero verifica la identidad de este cliente; después su tarjeta' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists orden_tarjeta on public.tarjetas;
create trigger orden_tarjeta before update on public.tarjetas
  for each row execute function public.ic_orden_tarjeta();


-- ---------- 4. AVANZAR UNA OPERACIÓN (lo usa la Bandeja de trabajo) ----------
-- p_paso: 'pago_recibido' | 'depositado' (p_dato = N° de operación del depósito)
--         | 'cancelar' (p_dato = motivo)
create or replace function public.operacion_avanzar(p_id bigint, p_paso text, p_dato text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v      public.operaciones%rowtype;
  v_dato text := nullif(btrim(coalesce(p_dato, '')), '');
  v_tit  text;
  v_txt  text;
  v_tipo text;
begin
  select * into v from public.operaciones where id = p_id for update;
  if not found then
    raise exception 'No encontramos esa operación. Pulsa Actualizar' using errcode = 'P0001';
  end if;

  if p_paso = 'pago_recibido' then
    if not public.tiene_permiso('cobrar') then
      raise exception 'Tu puesto no confirma pagos' using errcode = '42501';
    end if;
    if v.estado <> 'pend_pago' then
      raise exception 'Esa operación ya no espera el pago. Pulsa Actualizar' using errcode = 'P0001';
    end if;
    update public.operaciones
       set estado = 'activa', pago_recibido_en = now(), pago_recibido_por = auth.uid()
     where id = p_id;
    v_tit  := 'Recibimos tu pago';
    v_txt  := 'Confirmamos el pago de S/ ' || to_char(coalesce(v.monto, 0), 'FM999G999G990D00') ||
              ' de tu operación ' || coalesce(v.codigo, '') || '. Ahora depositamos S/ ' ||
              to_char(coalesce(v.neto, 0), 'FM999G999G990D00') || ' en tu cuenta ' || coalesce(v.banco_cuenta, '') || '.';
    v_tipo := 'info';

  elsif p_paso = 'depositado' then
    if not public.tiene_permiso('pagar') then
      raise exception 'Tu puesto no marca depósitos' using errcode = '42501';
    end if;
    if v.estado <> 'activa' then
      raise exception 'Primero confirma que llegó el pago de esta operación' using errcode = 'P0001';
    end if;
    if v_dato is null or length(v_dato) < 4 then
      raise exception 'Escribe el número de operación del depósito' using errcode = 'P0001';
    end if;
    update public.operaciones set estado = 'completada', deposito_ref = left(v_dato, 60) where id = p_id;
    v_tit  := '¡Depósito realizado!';
    v_txt  := 'Ya depositamos S/ ' || to_char(coalesce(v.neto, 0), 'FM999G999G990D00') || ' en tu cuenta ' ||
              coalesce(v.banco_cuenta, '') || ' (N° de operación ' || left(v_dato, 60) || '). Tu comprobante de la operación ' ||
              coalesce(v.codigo, '') || ' ya está disponible.';
    v_tipo := 'ok';

  elsif p_paso = 'cancelar' then
    if v.estado = 'pend_pago' then
      if not (public.tiene_permiso('cobrar') or public.tiene_permiso('pagar')) then
        raise exception 'Tu puesto no cancela operaciones' using errcode = '42501';
      end if;
    elsif v.estado = 'activa' then
      if not public.tiene_permiso('pagar') then
        raise exception 'El pago ya llegó: solo Tesorería o tu supervisor pueden cancelarla y devolver el dinero' using errcode = '42501';
      end if;
    else
      raise exception 'Esa operación ya está cerrada. Pulsa Actualizar' using errcode = 'P0001';
    end if;
    if v_dato is null or length(v_dato) < 5 then
      raise exception 'Escribe el motivo de la cancelación' using errcode = 'P0001';
    end if;
    update public.operaciones set estado = 'cancelada', cancelada_motivo = left(v_dato, 300) where id = p_id;
    v_tit  := 'Operación cancelada';
    v_txt  := 'La operación ' || coalesce(v.codigo, '') || ' fue cancelada: ' || left(v_dato, 300) ||
              '. Si tienes dudas, escríbenos por WhatsApp.';
    v_tipo := 'alerta';

  else
    raise exception 'Paso no válido' using errcode = 'P0001';
  end if;

  if v.user_id is not null then
    insert into public.avisos (user_id, titulo, texto, tipo) values (v.user_id, v_tit, v_txt, v_tipo);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.operacion_avanzar(bigint, text, text) from public, anon;
grant execute on function public.operacion_avanzar(bigint, text, text) to authenticated;


-- ---------- 5. EL CLIENTE SOLO CANCELA MIENTRAS ESPERA EL PAGO ----------
drop policy if exists "cliente: cancelar lo suyo" on public.operaciones;
create policy "cliente: cancelar lo suyo"
  on public.operaciones for update to authenticated
  using      (auth.uid() = user_id and estado = 'pend_pago')
  with check (auth.uid() = user_id and estado = 'cancelada');


-- =====================================================================
-- COMPROBACIÓN: las 4 columnas deben decir «true»
-- =====================================================================
select
  to_regprocedure('public.operacion_avanzar(bigint,text,text)') is not null as flujo_en_3_pasos,
  exists (select 1 from pg_trigger where tgname = 'orden_operacion')         as orden_de_operaciones,
  exists (select 1 from pg_trigger where tgname = 'orden_tarjeta')           as identidad_antes_que_tarjeta,
  'cobrar' = any (public.ic_permisos_de('tesoreria'))                         as permiso_cobrar;
