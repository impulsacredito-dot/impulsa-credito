-- =====================================================================
-- IMPULSA CRÉDITO — Puestos del equipo con permisos (estilo fintech)
-- =====================================================================
-- Cada puesto tiene SOLO los permisos de su función (separación de
-- funciones: quien aprueba identidades no es quien libera pagos).
--
--   Administrador ......... todo (dueño)
--   Supervisor ............ todo, MENOS manejar al equipo y eliminar
--                           clientes (segundo al mando)
--   Verificación (KYC) .... aprueba o rechaza identidades y tarjetas,
--                           ve fotos y contacto, notas, reclamos
--   Tesorería ............. marca depósitos y cancela operaciones, ve
--                           cuentas completas y contacto, descarga Excel
--   Atención al cliente ... ve contacto para responder, notas, reclamos
--                           (sin fotos de documentos ni cuentas)
--   Cumplimiento .......... ve todo (fotos, cuentas, auditoría,
--                           reclamos) y descarga reportes, sin cambiar nada
--   Consulta .............. solo lectura con datos ocultos
--
-- Los valores internos de siempre se mantienen: 'soporte' ahora es
-- "Atención al cliente" (ve el contacto en vez de las fotos) y
-- 'verificador' es "Verificación". Las demás escrituras directas siguen
-- bloqueadas para todo el equipo: cada cambio pasa por una función que
-- revisa el permiso en el servidor y queda en la Auditoría.
--
-- CÓMO USARLO: Supabase → SQL Editor → New query → pega TODO → Run
-- Ejecútalo DESPUÉS de supabase-equipo-verificador.sql. Es seguro repetirlo.
-- =====================================================================


-- ---------- 1. PUESTOS VÁLIDOS ----------
alter table public.consultores drop constraint if exists consultores_rol_valido;
alter table public.consultores
  add constraint consultores_rol_valido
  check (rol in ('consulta', 'soporte', 'verificador', 'supervisor', 'tesoreria', 'cumplimiento'));


-- ---------- 2. PERMISOS DE CADA PUESTO ----------
create or replace function public.ic_permisos_de(p_rol text)
returns text[]
language sql
immutable
as $$
  select case p_rol
    when 'supervisor'   then array['ver_fotos','ver_contacto','ver_cuentas','revisar','pagar','notas','ver_reclamos','gestionar_reclamos','auditoria','exportar']
    when 'verificador'  then array['ver_fotos','ver_contacto','revisar','notas','ver_reclamos','gestionar_reclamos']
    when 'tesoreria'    then array['ver_contacto','ver_cuentas','pagar','notas','exportar']
    when 'soporte'      then array['ver_contacto','notas','ver_reclamos','gestionar_reclamos']
    when 'cumplimiento' then array['ver_fotos','ver_contacto','ver_cuentas','ver_reclamos','auditoria','exportar']
    else array[]::text[]
  end;
$$;
revoke all on function public.ic_permisos_de(text) from public, anon;

-- ¿El que pregunta tiene este permiso? (el administrador los tiene todos)
create or replace function public.tiene_permiso(p text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.es_admin()
      or exists (select 1 from public.consultores c
                  where c.id = auth.uid() and p = any (public.ic_permisos_de(c.rol)));
$$;
revoke all on function public.tiene_permiso(text) from public, anon;
grant execute on function public.tiene_permiso(text) to authenticated;

-- La lista de permisos propios: el panel la usa para mostrar solo lo que corresponde
create or replace function public.mi_permisos()
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select case
    when public.es_admin() then array['ver_fotos','ver_contacto','ver_cuentas','revisar','pagar','notas','ver_reclamos','gestionar_reclamos','auditoria','exportar','equipo','eliminar']
    else coalesce((select public.ic_permisos_de(c.rol) from public.consultores c where c.id = auth.uid()), array[]::text[])
  end;
$$;
revoke all on function public.mi_permisos() from public, anon;
grant execute on function public.mi_permisos() to authenticated;

-- (compatibilidad con archivos anteriores)
create or replace function public.es_verificador()
returns boolean language sql stable security definer set search_path = public as $$
  select public.tiene_permiso('revisar') and not public.es_admin();
$$;


-- ---------- 3. FOTOS DE DOCUMENTOS: solo quien tiene ver_fotos ----------
drop policy if exists "soporte: ver fotos"      on storage.objects;
drop policy if exists "verificador: ver fotos"  on storage.objects;
drop policy if exists "equipo: ver fotos"       on storage.objects;
create policy "equipo: ver fotos"
  on storage.objects for select to authenticated
  using (bucket_id = 'documentos' and public.tiene_permiso('ver_fotos') and not public.es_admin());
-- (el administrador ya las ve con "admin: ver todas las fotos")


-- ---------- 4. LO QUE VE CADA PUESTO ----------
create or replace function public.consulta_datos()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  con_fotos    boolean;
  con_contacto boolean;
  con_cuentas  boolean;
begin
  if not (public.es_consulta() or public.es_admin()) then
    raise exception 'Sin permiso para consultar' using errcode = '42501';
  end if;
  con_fotos    := public.tiene_permiso('ver_fotos');
  con_contacto := public.tiene_permiso('ver_contacto');
  con_cuentas  := public.tiene_permiso('ver_cuentas');

  return jsonb_build_object(
    'perfiles', coalesce((
      select jsonb_agg(
        case when con_contacto then to_jsonb(p)
             else to_jsonb(p) || jsonb_build_object(
               'celular', public.ic_ocultar(p.celular, 3),
               'email',   public.ic_ocultar_correo(p.email)) end
        order by p.creado_en desc)
      from public.perfiles p), '[]'::jsonb),

    'documentos', coalesce((
      select jsonb_agg(
        (case when con_fotos then to_jsonb(d) - 'revisado_por'
              else to_jsonb(d) - 'dni_frontal' - 'dni_posterior' - 'selfie' - 'revisado_por' end)
        || jsonb_build_object(
          'tiene_dni_frontal',   d.dni_frontal   is not null,
          'tiene_dni_posterior', d.dni_posterior is not null,
          'tiene_selfie',        d.selfie        is not null,
          'fotos_ocultas',       not con_fotos)
        order by d.creado_en desc)
      from public.documentos d), '[]'::jsonb),

    'tarjetas', coalesce((
      select jsonb_agg(
        (case when con_fotos then to_jsonb(t) - 'revisado_por'
              else to_jsonb(t) - 'foto_frontal' - 'foto_posterior' - 'revisado_por' end)
        || jsonb_build_object(
          'tiene_foto_frontal',   t.foto_frontal   is not null,
          'tiene_foto_posterior', t.foto_posterior is not null,
          'fotos_ocultas',        not con_fotos)
        order by t.creado_en desc)
      from public.tarjetas t), '[]'::jsonb),

    'cuentas', coalesce((
      select jsonb_agg(
        case when con_cuentas then to_jsonb(c)
             else (to_jsonb(c) - 'cci') || jsonb_build_object('numero', public.ic_ocultar(c.numero, 4)) end
        order by c.creado_en desc)
      from public.cuentas c), '[]'::jsonb),

    'operaciones', coalesce((
      select jsonb_agg(
        (to_jsonb(o) - 'revisado_por') || jsonb_build_object(
          'numero_cuenta', case when con_cuentas then o.numero_cuenta else public.ic_ocultar(o.numero_cuenta, 4) end,
          'celular',       case when con_contacto then o.celular else public.ic_ocultar(o.celular, 3) end)
        order by o.creado_en desc)
      from public.operaciones o), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.consulta_datos() from public, anon;
grant execute on function public.consulta_datos() to authenticated;


-- ---------- 5. APROBAR O RECHAZAR: permiso "revisar" ----------
create or replace function public.verificar_decidir(p_tabla text, p_id bigint, p_aprobar boolean, p_motivo text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid;
  v_banco   text;
  v_ult4    text;
  v_motivo  text := nullif(left(trim(coalesce(p_motivo, '')), 300), '');
begin
  if not public.tiene_permiso('revisar') then
    raise exception 'Tu puesto no permite aprobar ni rechazar' using errcode = '42501';
  end if;
  if not p_aprobar and v_motivo is null then
    raise exception 'Escribe el motivo del rechazo: el cliente lo verá para corregirlo' using errcode = 'P0001';
  end if;

  if p_tabla = 'documentos' then
    update public.documentos
       set estado = case when p_aprobar then 'verificado' else 'rechazado' end,
           motivo = case when p_aprobar then null else v_motivo end
     where id = p_id and estado = 'en_revision'
    returning user_id into v_uid;
    if not found then
      raise exception 'Esa identidad ya fue revisada por otra persona. Pulsa Actualizar' using errcode = 'P0001';
    end if;
    insert into public.avisos (user_id, titulo, texto, tipo)
    values (v_uid,
            case when p_aprobar then 'Identidad verificada' else 'Identidad rechazada' end,
            case when p_aprobar then 'Ya validamos tu DNI y tu selfie con DNI. Puedes registrar tu tarjeta y crear tu operación.'
                 else 'No pudimos validar tus documentos. ' || v_motivo end,
            case when p_aprobar then 'ok' else 'alerta' end);

  elsif p_tabla = 'tarjetas' then
    update public.tarjetas
       set estado = case when p_aprobar then 'verificada' else 'rechazado' end,
           motivo = case when p_aprobar then null else v_motivo end
     where id = p_id and estado = 'en_revision'
    returning user_id, tarjetas.banco, tarjetas.ultimos4 into v_uid, v_banco, v_ult4;
    if not found then
      raise exception 'Esa tarjeta ya fue revisada por otra persona. Pulsa Actualizar' using errcode = 'P0001';
    end if;
    insert into public.avisos (user_id, titulo, texto, tipo)
    values (v_uid,
            case when p_aprobar then 'Tarjeta verificada' else 'Tarjeta rechazada' end,
            case when p_aprobar then 'Tu tarjeta ' || coalesce(v_banco, '') || ' terminada en ' || coalesce(v_ult4, '') || ' quedó habilitada.'
                 else 'No pudimos validar tu tarjeta. ' || v_motivo end,
            case when p_aprobar then 'ok' else 'alerta' end);
  else
    raise exception 'Solicitud no válida' using errcode = 'P0001';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.verificar_decidir(text, bigint, boolean, text) from public, anon;
grant execute on function public.verificar_decidir(text, bigint, boolean, text) to authenticated;


-- ---------- 6. MARCAR DEPÓSITO O CANCELAR: permiso "pagar" ----------
create or replace function public.operacion_cambiar(p_id bigint, p_estado text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid;
  v_codigo text;
  v_neto   numeric;
  v_banco  text;
begin
  if not public.tiene_permiso('pagar') then
    raise exception 'Tu puesto no permite marcar depósitos ni cancelar operaciones' using errcode = '42501';
  end if;
  if p_estado not in ('completada', 'cancelada') then
    raise exception 'Estado no válido' using errcode = 'P0001';
  end if;
  update public.operaciones
     set estado = p_estado
   where id = p_id and estado in ('pend_pago', 'activa')
  returning user_id, codigo, neto, banco_cuenta into v_uid, v_codigo, v_neto, v_banco;
  if not found then
    raise exception 'Esa operación ya no está por pagar. Pulsa Actualizar' using errcode = 'P0001';
  end if;
  insert into public.avisos (user_id, titulo, texto, tipo)
  values (v_uid,
          case when p_estado = 'completada' then '¡Depósito realizado!' else 'Operación cancelada' end,
          case when p_estado = 'completada'
               then 'Ya depositamos S/ ' || to_char(coalesce(v_neto, 0), 'FM999G999G990D00') || ' en tu cuenta ' || coalesce(v_banco, '') ||
                    '. Tu comprobante de la operación ' || coalesce(v_codigo, '') || ' ya está disponible.'
               else 'La operación ' || coalesce(v_codigo, '') || ' fue cancelada. Si crees que es un error, escríbenos por WhatsApp.' end,
          case when p_estado = 'completada' then 'ok' else 'alerta' end);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.operacion_cambiar(bigint, text) from public, anon;
grant execute on function public.operacion_cambiar(bigint, text) to authenticated;


-- ---------- 7. NOTAS: permiso "notas" ----------
drop policy if exists "verificador: escribir notas" on public.notas_cliente;
drop policy if exists "equipo: escribir notas"      on public.notas_cliente;
create policy "equipo: escribir notas" on public.notas_cliente
  for insert to authenticated with check (public.tiene_permiso('notas'));


-- ---------- 8. RECLAMOS: ver y gestionar ----------
create or replace function public.reclamos_listar()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.tiene_permiso('ver_reclamos') then
    raise exception 'Sin permiso para ver reclamos' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(r) order by r.creado_en desc)
    from (select * from public.reclamos order by creado_en desc limit 1000) r), '[]'::jsonb);
end;
$$;

create or replace function public.reclamo_marcar(p_id bigint, p_atendido boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cod text;
begin
  if not public.tiene_permiso('gestionar_reclamos') then
    raise exception 'Sin permiso para cambiar reclamos' using errcode = '42501';
  end if;
  update public.reclamos
     set atendido_en  = case when p_atendido then now() else null end,
         atendido_por = case when p_atendido then auth.jwt() ->> 'email' else null end
   where id = p_id
  returning codigo into v_cod;
  if not found then
    raise exception 'Ese reclamo no existe' using errcode = 'P0001';
  end if;
  insert into public.auditoria (actor, actor_email, actor_rol, accion, tabla, registro_id, detalle)
  values (auth.uid(), auth.jwt() ->> 'email', public.mi_rol(),
          case when p_atendido then 'reclamo_atendido' else 'reclamo_reabierto' end,
          'reclamos', p_id::text, jsonb_build_object('codigo', v_cod));
end;
$$;
revoke all on function public.reclamos_listar()               from public, anon;
revoke all on function public.reclamo_marcar(bigint, boolean)  from public, anon;
grant execute on function public.reclamos_listar()              to authenticated;
grant execute on function public.reclamo_marcar(bigint, boolean) to authenticated;


-- ---------- 9. AUDITORÍA: permiso "auditoria" (solo lectura) ----------
drop policy if exists "equipo: ver historial" on public.auditoria;
create policy "equipo: ver historial" on public.auditoria
  for select to authenticated using (public.tiene_permiso('auditoria'));


-- ---------- 10. AGREGAR O EDITAR PERSONAS CON LOS NUEVOS PUESTOS ----------
create or replace function public.equipo_agregar(p_email text, p_nombre text, p_puesto text default null, p_rol text default 'consulta')
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  uid uuid;
  r   text := coalesce(nullif(trim(p_rol), ''), 'consulta');
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede agregar personas al equipo' using errcode = '42501';
  end if;
  if r not in ('consulta', 'soporte', 'verificador', 'supervisor', 'tesoreria', 'cumplimiento') then
    raise exception 'Tipo de acceso no válido' using errcode = 'P0001';
  end if;
  select u.id into uid from auth.users u where lower(u.email) = lower(trim(p_email)) limit 1;
  if uid is null then
    raise exception 'No existe una cuenta con ese correo' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.admins a where a.id = uid) then
    raise exception 'Esa cuenta ya es de administrador' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.perfiles p where p.id = uid) then
    raise exception 'Ese correo es de un cliente registrado. Usa otro correo para el trabajador' using errcode = 'P0001';
  end if;
  insert into public.consultores (id, nombre, puesto, rol)
  values (uid, nullif(trim(p_nombre), ''), nullif(trim(p_puesto), ''), r)
  on conflict (id) do update set nombre = excluded.nombre, puesto = excluded.puesto, rol = excluded.rol;
  insert into public.auditoria (actor, actor_email, actor_rol, accion, registro_id, detalle)
  values (auth.uid(), auth.jwt() ->> 'email', 'admin', 'equipo_alta', uid::text,
          jsonb_build_object('email', lower(trim(p_email)), 'nombre', p_nombre, 'puesto', p_puesto, 'rol', r));
  return jsonb_build_object('id', uid);
end;
$$;

create or replace function public.equipo_guardar(p_id uuid, p_nombre text, p_puesto text, p_avatar text default null, p_rol text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  rol_previo text;
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede editar al equipo' using errcode = '42501';
  end if;
  if not public.ic_avatar_valido(p_avatar) then
    raise exception 'La foto no es válida o pesa demasiado' using errcode = 'P0001';
  end if;
  if p_rol is not null and p_rol not in ('consulta', 'soporte', 'verificador', 'supervisor', 'tesoreria', 'cumplimiento') then
    raise exception 'Tipo de acceso no válido' using errcode = 'P0001';
  end if;
  select rol into rol_previo from public.consultores where id = p_id;
  update public.consultores
     set nombre = coalesce(nullif(trim(p_nombre), ''), nombre),
         puesto = nullif(trim(p_puesto), ''),
         avatar = case when p_avatar is null then avatar else nullif(p_avatar, '') end,
         rol    = coalesce(p_rol, rol)
   where id = p_id;
  if not found then
    raise exception 'Esa persona ya no está en el equipo' using errcode = 'P0001';
  end if;
  insert into public.auditoria (actor, actor_email, actor_rol, accion, registro_id, detalle)
  values (auth.uid(), auth.jwt() ->> 'email', 'admin', 'equipo_edicion', p_id::text,
          jsonb_strip_nulls(jsonb_build_object('nombre', p_nombre, 'puesto', p_puesto,
            'rol', coalesce(p_rol, rol_previo), 'rol_antes', rol_previo)));
end;
$$;
revoke all on function public.equipo_agregar(text, text, text, text)       from public, anon;
revoke all on function public.equipo_guardar(uuid, text, text, text, text) from public, anon;
grant execute on function public.equipo_agregar(text, text, text, text)      to authenticated;
grant execute on function public.equipo_guardar(uuid, text, text, text, text) to authenticated;


notify pgrst, 'reload schema';


-- ---------- COMPROBACIÓN (solo lectura): todo en true ----------
select
  to_regprocedure('public.tiene_permiso(text)') is not null                    as permisos,
  to_regprocedure('public.mi_permisos()') is not null                          as lista_de_permisos,
  to_regprocedure('public.operacion_cambiar(bigint,text)') is not null         as depositos_por_permiso,
  exists (select 1 from pg_policies where policyname = 'equipo: ver fotos')    as fotos_por_permiso,
  exists (select 1 from pg_policies where policyname = 'equipo: ver historial') as auditoria_por_permiso;
