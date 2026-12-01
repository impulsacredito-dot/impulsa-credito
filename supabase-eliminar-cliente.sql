-- =====================================================================
-- IMPULSA CRÉDITO — Eliminar clientes desde el panel
-- =====================================================================
-- Activa el botón "Eliminar cliente" de la Ficha 360° del panel.
-- Con un clic se borran, para siempre:
--   · las fotos del cliente (DNI, selfie, tarjetas) en Storage
--   · su cuenta y, en cascada, su perfil, documentos, tarjetas,
--     cuentas, operaciones, avisos y notas internas
--
-- SEGURIDAD (la revisa el servidor, no solo la pantalla):
--   · solo el ADMINISTRADOR puede hacerlo (Soporte y Consulta no)
--   · hay que escribir el DNI del cliente para confirmar
--   · no borra a nadie de tu equipo ni a un administrador
--   · no borra a un cliente con operaciones por pagar
--   · no borra la cuenta mientras queden fotos suyas en Storage
--   · cada borrado queda en la Auditoría (quién, cuándo y a quién)
--   · los reclamos del Libro de Reclamaciones NO se tocan
--
-- CÓMO USARLO (una sola vez):
--   Supabase → SQL Editor → New query → pega TODO → Run
-- Ejecútalo DESPUÉS de supabase-equipo-consulta.sql.
-- Es seguro ejecutarlo más de una vez.
-- =====================================================================


-- ---------- 1. EL ADMINISTRADOR PUEDE BORRAR FOTOS ----------
-- Hasta ahora nadie podía borrar archivos de la carpeta "documentos".
-- Esto le permite borrarlas SOLO al administrador.
drop policy if exists "admin: borrar fotos" on storage.objects;
create policy "admin: borrar fotos"
  on storage.objects for delete to authenticated
  using (bucket_id = 'documentos' and public.es_admin());


-- ---------- 2. REVISAR Y ELIMINAR A UN CLIENTE ----------
-- p_solo_revisar = true  -> solo comprueba y cuenta; no borra nada
-- p_solo_revisar = false -> borra la cuenta (las fotos ya deben estar borradas)
create or replace function public.admin_eliminar_cliente(
  p_id uuid,
  p_documento text,
  p_solo_revisar boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_perfil   public.perfiles%rowtype;
  v_nombre   text;
  v_fotos    int;
  v_ops      int;
  v_comp     int;
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede eliminar clientes.' using errcode = '42501';
  end if;

  if p_id is null or p_id = auth.uid() then
    raise exception 'No puedes eliminar tu propia cuenta.' using errcode = '22023';
  end if;

  if exists (select 1 from public.admins a where a.id = p_id) then
    raise exception 'Esa cuenta es de un administrador: no se puede eliminar desde aquí.' using errcode = '22023';
  end if;

  if to_regclass('public.consultores') is not null
     and exists (select 1 from public.consultores c where c.id = p_id) then
    raise exception 'Esa persona es parte de tu equipo. Primero quítale el acceso en Equipo y accesos.' using errcode = '22023';
  end if;

  select * into v_perfil from public.perfiles where id = p_id;
  if not found then
    raise exception 'No encontramos a ese cliente. Pulsa Actualizar.' using errcode = '22023';
  end if;

  if trim(coalesce(v_perfil.documento, '')) <> trim(coalesce(p_documento, '')) then
    raise exception 'El documento escrito no coincide con el del cliente.' using errcode = '22023';
  end if;

  if exists (select 1 from public.operaciones o
             where o.user_id = p_id and o.estado in ('pend_pago', 'activa')) then
    raise exception 'Tiene operaciones por pagar. Cancélalas o márcalas como pagadas antes de eliminarlo.' using errcode = '22023';
  end if;

  select count(*) into v_fotos from storage.objects
   where bucket_id = 'documentos' and name like p_id::text || '/%';
  select count(*), count(*) filter (where estado = 'completada')
    into v_ops, v_comp
    from public.operaciones where user_id = p_id;

  v_nombre := trim(coalesce(v_perfil.nombres, '') || ' ' || coalesce(v_perfil.apellidos, ''));

  if p_solo_revisar then
    return jsonb_build_object('ok', true, 'fotos', v_fotos, 'operaciones', v_ops, 'completadas', v_comp);
  end if;

  if v_fotos > 0 then
    raise exception 'Todavía quedan % fotos de este cliente en Storage. Vuelve a intentarlo.', v_fotos using errcode = '22023';
  end if;

  insert into public.auditoria (actor, actor_email, actor_rol, accion, tabla, registro_id, cliente_id, detalle)
  values (auth.uid(), auth.jwt() ->> 'email', 'admin', 'cliente_eliminado', 'perfiles', p_id::text, p_id,
          jsonb_build_object('nombre', v_nombre,
                             'dni_final', right(coalesce(v_perfil.documento, ''), 3),
                             'operaciones', v_ops,
                             'completadas', v_comp));

  -- Borra la cuenta: en cascada se van su perfil, documentos, tarjetas,
  -- cuentas, operaciones, avisos y notas internas.
  delete from auth.users where id = p_id;

  return jsonb_build_object('ok', true, 'eliminado', v_nombre);
end;
$$;

revoke all on function public.admin_eliminar_cliente(uuid, text, boolean) from public;
revoke all on function public.admin_eliminar_cliente(uuid, text, boolean) from anon;
grant execute on function public.admin_eliminar_cliente(uuid, text, boolean) to authenticated;


-- ---------- 3. COMPROBACIÓN ----------
-- Debe devolver una fila con: politica_fotos = 1 y funcion = 1
select
  (select count(*) from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'admin: borrar fotos')                   as politica_fotos,
  (select count(*) from pg_proc
    where proname = 'admin_eliminar_cliente')                    as funcion;
