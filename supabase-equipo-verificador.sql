-- =====================================================================
-- IMPULSA CRÉDITO — Acceso VERIFICADOR, "Lo atiendo yo" y Reclamos
-- =====================================================================
-- QUÉ HACE
--   1. Nuevo tipo de acceso VERIFICADOR, para quien atiende a los
--      clientes por WhatsApp y revisa sus documentos:
--        · aprueba o rechaza identidades y tarjetas (con motivo)
--        · ve las fotos del DNI, la selfie y las tarjetas
--        · ve el celular y el correo completos (para contactar)
--        · escribe notas internas
--      NO puede: marcar depósitos, cancelar operaciones, ver números de
--      cuenta completos, descargar Excel, ver la auditoría, manejar al
--      equipo ni eliminar clientes.
--      Aprueba y rechaza SOLO a través de verificar_decidir(), que
--      revisa el rol en el servidor. Todas sus demás escrituras siguen
--      bloqueadas por las reglas "consulta: no puede ..." (es_consulta()
--      también es verdadero para el Verificador).
--   2. "LO ATIENDO YO": marca qué persona del equipo está atendiendo a
--      cada cliente, para que dos no le escriban a la vez.
--   3. RECLAMOS EN EL PANEL: el administrador y el Verificador ven el
--      Libro de Reclamaciones y marcan cada reclamo como atendido.
--   Cada aprobación, rechazo y reclamo atendido queda en la Auditoría.
--
-- No borra ni cambia datos de clientes. Se puede ejecutar más de una vez.
--
-- CÓMO USARLO
--   Supabase → SQL Editor → New query → pega TODO → Run. Recarga el panel.
-- Ejecútalo DESPUÉS de supabase-equipo-soporte.sql. Si vuelves a
-- ejecutar ese archivo o supabase-equipo-consulta.sql, ejecuta este otra vez.
-- =====================================================================


-- ---------- 1. EL NUEVO TIPO DE ACCESO ----------
alter table public.consultores drop constraint if exists consultores_rol_valido;
alter table public.consultores
  add constraint consultores_rol_valido check (rol in ('consulta', 'soporte', 'verificador'));

create or replace function public.es_verificador()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.consultores c where c.id = auth.uid() and c.rol = 'verificador')
     and not exists (select 1 from public.admins a where a.id = auth.uid());
$$;
revoke all on function public.es_verificador() from public, anon;
grant execute on function public.es_verificador() to authenticated;


-- ---------- 2. VE LAS FOTOS (solo ver; subir y borrar siguen prohibidos) ----------
drop policy if exists "verificador: ver fotos" on storage.objects;
create policy "verificador: ver fotos"
  on storage.objects for select to authenticated
  using (bucket_id = 'documentos' and public.es_verificador());


-- ---------- 3. LO QUE VE EL EQUIPO ----------
-- Igual que antes; el Verificador recibe además las fotos y el celular y
-- correo completos. Los números de cuenta siguen ocultos para todo el equipo.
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
begin
  if not (public.es_consulta() or public.es_admin()) then
    raise exception 'Sin permiso para consultar' using errcode = '42501';
  end if;
  con_fotos    := public.es_soporte() or public.es_verificador() or public.es_admin();
  con_contacto := public.es_verificador() or public.es_admin();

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
        (to_jsonb(c) - 'cci') || jsonb_build_object('numero', public.ic_ocultar(c.numero, 4))
        order by c.creado_en desc)
      from public.cuentas c), '[]'::jsonb),

    'operaciones', coalesce((
      select jsonb_agg(
        (to_jsonb(o) - 'revisado_por') || jsonb_build_object(
          'numero_cuenta', public.ic_ocultar(o.numero_cuenta, 4),
          'celular',       case when con_contacto then o.celular else public.ic_ocultar(o.celular, 3) end)
        order by o.creado_en desc)
      from public.operaciones o), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.consulta_datos() from public, anon;
grant execute on function public.consulta_datos() to authenticated;


-- ---------- 4. APROBAR O RECHAZAR (administrador o Verificador) ----------
-- Solo cambia solicitudes que siguen "en revisión", exige motivo al
-- rechazar y avisa al cliente. La Auditoría lo registra sola.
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
  if not (public.es_admin() or public.es_verificador()) then
    raise exception 'Solo el administrador o el Verificador pueden aprobar o rechazar' using errcode = '42501';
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


-- ---------- 5. NOTAS INTERNAS: el Verificador también escribe ----------
drop policy if exists "verificador: escribir notas" on public.notas_cliente;
create policy "verificador: escribir notas" on public.notas_cliente
  for insert to authenticated with check (public.es_verificador());


-- ---------- 6. "LO ATIENDO YO" ----------
create table if not exists public.atencion (
  cliente_id  uuid primary key references auth.users(id) on delete cascade,
  por         uuid references auth.users(id) on delete cascade,
  por_nombre  text,
  desde       timestamptz not null default now()
);
alter table public.atencion enable row level security;
drop policy if exists "equipo: ver quien atiende" on public.atencion;
create policy "equipo: ver quien atiende" on public.atencion
  for select to authenticated using (public.es_admin() or public.es_consulta());
-- Sin políticas de escribir: solo cambia con las dos funciones de abajo.

create or replace function public.atencion_tomar(p_cliente uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actual    public.atencion%rowtype;
  v_nombre  text;
begin
  if not (public.es_admin() or public.es_consulta()) then
    raise exception 'Solo el equipo puede atender clientes' using errcode = '42501';
  end if;
  select * into actual from public.atencion where cliente_id = p_cliente;
  if found and actual.por <> auth.uid() and actual.desde > now() - interval '2 hours' and not public.es_admin() then
    raise exception 'A este cliente ya lo atiende %', coalesce(actual.por_nombre, 'otra persona') using errcode = 'P0001';
  end if;
  select coalesce(
           (select a.nombre from public.admins a where a.id = auth.uid()),
           (select c.nombre from public.consultores c where c.id = auth.uid()),
           auth.jwt() ->> 'email')
    into v_nombre;
  insert into public.atencion (cliente_id, por, por_nombre, desde)
  values (p_cliente, auth.uid(), v_nombre, now())
  on conflict (cliente_id) do update set por = excluded.por, por_nombre = excluded.por_nombre, desde = excluded.desde;
  return jsonb_build_object('cliente_id', p_cliente, 'por', auth.uid(), 'por_nombre', v_nombre, 'desde', now());
end;
$$;

create or replace function public.atencion_soltar(p_cliente uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not (public.es_admin() or public.es_consulta()) then
    raise exception 'Solo el equipo puede atender clientes' using errcode = '42501';
  end if;
  delete from public.atencion
   where cliente_id = p_cliente and (por = auth.uid() or public.es_admin());
end;
$$;
revoke all on function public.atencion_tomar(uuid)  from public, anon;
revoke all on function public.atencion_soltar(uuid) from public, anon;
grant execute on function public.atencion_tomar(uuid)  to authenticated;
grant execute on function public.atencion_soltar(uuid) to authenticated;


-- ---------- 7. RECLAMOS EN EL PANEL ----------
alter table public.reclamos add column if not exists atendido_en  timestamptz;
alter table public.reclamos add column if not exists atendido_por text;

create or replace function public.reclamos_listar()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not (public.es_admin() or public.es_verificador()) then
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
  if not (public.es_admin() or public.es_verificador()) then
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


-- ---------- 8. AGREGAR O EDITAR TRABAJADORES CON EL NUEVO ACCESO ----------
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
  if r not in ('consulta', 'soporte', 'verificador') then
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
  if p_rol is not null and p_rol not in ('consulta', 'soporte', 'verificador') then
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


-- que el panel vea los cambios de inmediato
notify pgrst, 'reload schema';


-- ---------- COMPROBACIÓN (solo lectura) ----------
-- Debe mostrar todo en true.
select
  to_regprocedure('public.es_verificador()') is not null                               as rol_verificador,
  to_regprocedure('public.verificar_decidir(text,bigint,boolean,text)') is not null    as aprobar_rechazar,
  exists (select 1 from pg_policies where policyname = 'verificador: ver fotos')       as ve_fotos,
  to_regclass('public.atencion') is not null                                           as lo_atiendo_yo,
  to_regprocedure('public.reclamos_listar()') is not null                              as reclamos_en_panel;
