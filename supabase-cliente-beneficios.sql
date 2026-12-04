-- =====================================================================
-- IMPULSA CRÉDITO — Panel del cliente, operaciones por WhatsApp y
-- programa de beneficios
-- =====================================================================
-- Qué agrega:
--   1. El cliente puede ELIMINAR sus tarjetas y cuentas (se archivan:
--      desaparecen de su panel, pero el historial de sus operaciones se
--      conserva para el equipo).
--   2. El cliente puede volver a registrar una tarjeta rechazada y
--      retirar sus fotos de identidad para subirlas de nuevo.
--   3. Operaciones registradas por el equipo cuando el cliente atiende
--      SOLO por WhatsApp (sin cuenta en la web).
--   4. Programa de beneficios: código para recomendar, niveles
--      Frecuente y VIP con menos comisión.
--   5. Candado en el servidor: el monto mínimo (S/ 1,000), el máximo y la
--      comisión se calculan aquí, no en el navegador del cliente. Además,
--      solo se puede operar con identidad y tarjeta verificadas.
--
-- CÓMO USARLO: Supabase → SQL Editor → New query → pega TODO → Run
-- Ejecútalo DESPUÉS de supabase-equipo-roles.sql. Es seguro repetirlo.
--
-- ⚙️ LOS NÚMEROS DEL PROGRAMA están en la función ic_beneficio (punto 3)
--    y el monto mínimo/máximo en ic_operacion_cliente (punto 4). Si los
--    cambias, cambia también "beneficios" y "platform" en js/config.js
--    para que la web muestre lo mismo.
-- =====================================================================


-- ---------- 1. COLUMNAS NUEVAS ----------
alter table public.tarjetas    add column if not exists archivada boolean not null default false;
alter table public.cuentas     add column if not exists archivada boolean not null default false;
alter table public.documentos  add column if not exists archivada boolean not null default false;

alter table public.operaciones add column if not exists canal          text not null default 'web';
alter table public.operaciones add column if not exists registrado_por text;
alter table public.operaciones add column if not exists nota           text;
alter table public.operaciones add column if not exists comision_pct   numeric;
alter table public.operaciones drop constraint if exists canal_operacion;
alter table public.operaciones add constraint canal_operacion check (canal in ('web', 'whatsapp'));

alter table public.perfiles add column if not exists codigo_referido text;
alter table public.perfiles add column if not exists referido_por    text;

create unique index if not exists perfiles_codigo_referido on public.perfiles (codigo_referido);
create index if not exists idx_perfiles_referido_por on public.perfiles (referido_por);
create index if not exists idx_operaciones_user      on public.operaciones (user_id, estado);


-- ---------- 2. CÓDIGO PARA RECOMENDAR (uno por cliente) ----------
create or replace function public.ic_nuevo_codigo()
returns text
language plpgsql
volatile
set search_path = public
as $$
declare
  abc text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   -- sin 0/O ni 1/I para no confundir
  c   text;
  i   int;
begin
  loop
    c := 'IC';
    for i in 1..6 loop
      c := c || substr(abc, 1 + floor(random() * length(abc))::int, 1);
    end loop;
    exit when not exists (select 1 from public.perfiles where codigo_referido = c);
  end loop;
  return c;
end;
$$;
revoke all on function public.ic_nuevo_codigo() from public, anon, authenticated;

-- los clientes que ya existen reciben su código
update public.perfiles set codigo_referido = public.ic_nuevo_codigo() where codigo_referido is null;

-- el código se crea solo; quién te recomendó se fija al registrarte y
-- después solo el administrador lo puede corregir
create or replace function public.ic_perfil_codigos()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.codigo_referido := public.ic_nuevo_codigo();
    new.referido_por := upper(nullif(trim(coalesce(new.referido_por, '')), ''));
  else
    new.codigo_referido := coalesce(old.codigo_referido, new.codigo_referido, public.ic_nuevo_codigo());
    if not public.es_admin() then
      new.referido_por := old.referido_por;
    else
      new.referido_por := upper(nullif(trim(coalesce(new.referido_por, '')), ''));
    end if;
  end if;
  -- el código tiene que existir y no puede ser el suyo propio
  if new.referido_por is not null and not exists (
       select 1 from public.perfiles p
        where p.codigo_referido = new.referido_por
          and p.id <> new.id
          and p.documento is distinct from new.documento) then
    new.referido_por := null;
  end if;
  return new;
end;
$$;
drop trigger if exists perfil_codigos on public.perfiles;
create trigger perfil_codigos before insert or update on public.perfiles
  for each row execute function public.ic_perfil_codigos();


-- ---------- 3. PROGRAMA DE BENEFICIOS ----------
-- Nivel según operaciones completadas o amigos recomendados que ya
-- operaron. La comisión más baja que le corresponda es la que paga.
create or replace function public.ic_beneficio(p_uid uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  -- ⚙️ REGLAS DEL PROGRAMA (comisión en %)
  BASE       constant numeric := 1.0;   -- todos
  FRECUENTE  constant numeric := 0.9;   -- cliente frecuente
  VIP        constant numeric := 0.8;   -- cliente VIP
  BIENVENIDA constant numeric := 0.9;   -- 1.ª operación de quien llegó recomendado
  FREC_OPS   constant int := 3;         -- operaciones completadas para ser Frecuente
  VIP_OPS    constant int := 10;        -- operaciones completadas para ser VIP
  FREC_REF   constant int := 1;         -- o amigos recomendados que ya operaron
  VIP_REF    constant int := 3;

  v_cod   text;
  v_por   text;
  v_ops   int;
  v_ref   int;
  v_nivel text;
  v_pct   numeric;
  v_bienv boolean := false;
begin
  select codigo_referido, referido_por into v_cod, v_por from public.perfiles where id = p_uid;
  select count(*) into v_ops from public.operaciones where user_id = p_uid and estado = 'completada';
  select count(*) into v_ref
    from public.perfiles r
   where v_cod is not null and r.referido_por = v_cod
     and exists (select 1 from public.operaciones o where o.user_id = r.id and o.estado = 'completada');

  if v_ops >= VIP_OPS or v_ref >= VIP_REF then
    v_nivel := 'vip'; v_pct := VIP;
  elsif v_ops >= FREC_OPS or v_ref >= FREC_REF then
    v_nivel := 'frecuente'; v_pct := FRECUENTE;
  else
    v_nivel := 'basico'; v_pct := BASE;
  end if;
  if v_por is not null and v_ops = 0 and BIENVENIDA < v_pct then
    v_pct := BIENVENIDA; v_bienv := true;
  end if;

  return jsonb_build_object(
    'nivel', v_nivel, 'pct', v_pct, 'ops', v_ops, 'referidos', v_ref,
    'codigo', v_cod, 'bienvenida', v_bienv,
    'reglas', jsonb_build_object('base', BASE, 'frecuente', FRECUENTE, 'vip', VIP, 'bienvenida', BIENVENIDA,
                                 'frec_ops', FREC_OPS, 'vip_ops', VIP_OPS, 'frec_ref', FREC_REF, 'vip_ref', VIP_REF));
end;
$$;
revoke all on function public.ic_beneficio(uuid) from public, anon, authenticated;

-- lo que ve el cliente en "Mis beneficios"
create or replace function public.mi_beneficio()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select public.ic_beneficio(auth.uid());
$$;
revoke all on function public.mi_beneficio() from public, anon;
grant execute on function public.mi_beneficio() to authenticated;


-- ---------- 4. CANDADO AL CREAR UNA OPERACIÓN DESDE LA WEB ----------
create or replace function public.ic_operacion_cliente()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  MINIMO constant numeric := 1000;    -- ⚙️ monto mínimo por operación (S/)
  MAXIMO constant numeric := 30000;   -- ⚙️ monto máximo por operación (S/)
  v_pct  numeric;
begin
  -- solo cuando la crea el propio cliente (el equipo usa su propia función)
  if auth.uid() is null or new.user_id is distinct from auth.uid() or public.es_admin() or public.es_consulta() then
    return new;
  end if;
  if new.monto is null or new.monto < MINIMO or new.monto > MAXIMO then
    raise exception 'El monto debe ser de S/ % a S/ %.', to_char(MINIMO, 'FM999G999'), to_char(MAXIMO, 'FM999G999') using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.documentos d where d.user_id = new.user_id and d.estado = 'verificado' and not d.archivada) then
    raise exception 'Aún no puedes operar: falta verificar tu identidad.' using errcode = 'P0001';
  end if;
  if new.tarjeta_id is null or not exists (select 1 from public.tarjetas t where t.id = new.tarjeta_id and t.user_id = new.user_id and t.estado = 'verificada' and not t.archivada) then
    raise exception 'Aún no puedes operar: tu tarjeta no está verificada.' using errcode = 'P0001';
  end if;
  if new.cuenta_id is null or not exists (select 1 from public.cuentas c where c.id = new.cuenta_id and c.user_id = new.user_id and not c.archivada) then
    raise exception 'Elige una de tus cuentas registradas.' using errcode = 'P0001';
  end if;

  v_pct := (public.ic_beneficio(new.user_id) ->> 'pct')::numeric;
  new.comision_pct   := v_pct;
  new.comision       := round(new.monto * v_pct / 100, 2);
  new.neto           := new.monto - new.comision;
  new.canal          := 'web';
  new.registrado_por := null;
  new.completada_en  := null;
  if new.estado is null or new.estado not in ('activa', 'pend_pago') then
    new.estado := 'pend_pago';
  end if;
  return new;
end;
$$;
drop trigger if exists operacion_cliente on public.operaciones;
create trigger operacion_cliente before insert on public.operaciones
  for each row execute function public.ic_operacion_cliente();


-- ---------- 5. EL CLIENTE ELIMINA (ARCHIVA) TARJETAS Y CUENTAS ----------
create or replace function public.cliente_archivar_tarjeta(p_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.tarjetas where id = p_id and user_id = auth.uid() and not archivada) then
    raise exception 'Esa tarjeta ya no está en tu cuenta.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.operaciones where tarjeta_id = p_id and user_id = auth.uid() and estado in ('activa', 'pend_pago')) then
    raise exception 'Tienes una operación en curso con esta tarjeta. Espera a que termine o cancélala primero.' using errcode = 'P0001';
  end if;
  update public.tarjetas set archivada = true, principal = false where id = p_id and user_id = auth.uid();
end;
$$;

create or replace function public.cliente_archivar_cuenta(p_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.cuentas where id = p_id and user_id = auth.uid() and not archivada) then
    raise exception 'Esa cuenta ya no está en tu perfil.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.operaciones where cuenta_id = p_id and user_id = auth.uid() and estado in ('activa', 'pend_pago')) then
    raise exception 'Tienes una operación en curso que se depositará en esta cuenta. Espera a que termine o cancélala primero.' using errcode = 'P0001';
  end if;
  update public.cuentas set archivada = true, principal = false where id = p_id and user_id = auth.uid();
end;
$$;

-- Registrar una tarjeta. Si es la misma que tenía rechazada o eliminada
-- (mismo banco y últimos 4), se vuelve a enviar a revisión con la foto nueva.
create or replace function public.cliente_registrar_tarjeta(
  p_banco text, p_marca text, p_ultimos4 text, p_titular text, p_dia_pago text,
  p_principal boolean, p_foto_frontal text, p_foto_posterior text default null)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_id     bigint;
  v_estado text;
  v_arch   boolean;
  v_doc    text;
  v_nom    text;
begin
  if v_uid is null then
    raise exception 'Inicia sesión para registrar tu tarjeta.' using errcode = '42501';
  end if;
  if coalesce(trim(p_banco), '') = '' or coalesce(p_ultimos4, '') !~ '^[0-9]{4}$' or length(trim(coalesce(p_titular, ''))) < 3 then
    raise exception 'Revisa el banco, los últimos 4 dígitos y el titular.' using errcode = 'P0001';
  end if;
  if p_foto_frontal is null or position(v_uid::text || '/' in p_foto_frontal) <> 1
     or (p_foto_posterior is not null and position(v_uid::text || '/' in p_foto_posterior) <> 1) then
    raise exception 'Falta la foto de tu tarjeta.' using errcode = 'P0001';
  end if;
  if (select count(*) from public.tarjetas where user_id = v_uid and not archivada) >= 30 then
    raise exception 'Llegaste al máximo de tarjetas registradas.' using errcode = 'P0001';
  end if;

  select documento, trim(coalesce(nombres, '') || ' ' || coalesce(apellidos, '')) into v_doc, v_nom
    from public.perfiles where id = v_uid;
  select id, estado, archivada into v_id, v_estado, v_arch
    from public.tarjetas where user_id = v_uid and banco = p_banco and ultimos4 = p_ultimos4;

  if v_id is not null and not v_arch and v_estado <> 'rechazado' then
    raise exception 'Ya registraste esta tarjeta (mismo banco y últimos 4 dígitos).' using errcode = 'P0001';
  end if;
  if coalesce(p_principal, false) then
    update public.tarjetas set principal = false where user_id = v_uid;
  end if;

  if v_id is not null then
    update public.tarjetas
       set marca = p_marca, titular = trim(p_titular), dia_pago = nullif(trim(coalesce(p_dia_pago, '')), ''),
           principal = coalesce(p_principal, false), foto_frontal = p_foto_frontal, foto_posterior = p_foto_posterior,
           documento = v_doc, nombre = v_nom, estado = 'en_revision', motivo = null, archivada = false, creado_en = now()
     where id = v_id;
  else
    insert into public.tarjetas (user_id, documento, nombre, banco, marca, ultimos4, titular, dia_pago, principal, foto_frontal, foto_posterior, estado)
    values (v_uid, v_doc, v_nom, p_banco, p_marca, p_ultimos4, trim(p_titular), nullif(trim(coalesce(p_dia_pago, '')), ''),
            coalesce(p_principal, false), p_foto_frontal, p_foto_posterior, 'en_revision')
    returning id into v_id;
  end if;
  return v_id;
end;
$$;

-- Retirar las fotos de identidad (en revisión o rechazadas) para subirlas
-- de nuevo. Dejan de verse en su panel y en "Por revisar"; el equipo las
-- conserva como respaldo.
create or replace function public.cliente_retirar_identidad()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.documentos where user_id = auth.uid() and estado = 'verificado' and not archivada) then
    raise exception 'Tu identidad ya está verificada: no necesitas volver a enviar fotos.' using errcode = 'P0001';
  end if;
  update public.documentos set archivada = true
   where user_id = auth.uid() and not archivada and estado in ('en_revision', 'rechazado');
end;
$$;

revoke all on function public.cliente_archivar_tarjeta(bigint) from public, anon;
revoke all on function public.cliente_archivar_cuenta(bigint) from public, anon;
revoke all on function public.cliente_registrar_tarjeta(text, text, text, text, text, boolean, text, text) from public, anon;
revoke all on function public.cliente_retirar_identidad() from public, anon;
grant execute on function public.cliente_archivar_tarjeta(bigint) to authenticated;
grant execute on function public.cliente_archivar_cuenta(bigint) to authenticated;
grant execute on function public.cliente_registrar_tarjeta(text, text, text, text, text, boolean, text, text) to authenticated;
grant execute on function public.cliente_retirar_identidad() to authenticated;


-- ---------- 6. PERMISO NUEVO: registrar operaciones por WhatsApp ----------
create or replace function public.ic_permisos_de(p_rol text)
returns text[]
language sql
immutable
as $$
  select case p_rol
    when 'supervisor'   then array['ver_fotos','ver_contacto','ver_cuentas','revisar','pagar','notas','ver_reclamos','gestionar_reclamos','auditoria','exportar','registrar_ops']
    when 'verificador'  then array['ver_fotos','ver_contacto','revisar','notas','ver_reclamos','gestionar_reclamos','registrar_ops']
    when 'tesoreria'    then array['ver_contacto','ver_cuentas','pagar','notas','exportar','registrar_ops']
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
    when public.es_admin() then array['ver_fotos','ver_contacto','ver_cuentas','revisar','pagar','notas','ver_reclamos','gestionar_reclamos','auditoria','exportar','registrar_ops','equipo','eliminar']
    else coalesce((select public.ic_permisos_de(c.rol) from public.consultores c where c.id = auth.uid()), array[]::text[])
  end;
$$;
revoke all on function public.mi_permisos() from public, anon;
grant execute on function public.mi_permisos() to authenticated;


-- ---------- 7. OPERACIÓN ATENDIDA POR WHATSAPP ----------
-- Para quien no quiere registrarse en la web. Si su DNI ya es de un
-- cliente registrado, la operación se une a su ficha y le llega un aviso.
create or replace function public.operacion_whatsapp_crear(
  p_nombre text, p_documento text, p_celular text, p_tipo text, p_monto numeric, p_comision numeric,
  p_banco_tarjeta text, p_ultimos4 text, p_banco_cuenta text, p_numero_cuenta text,
  p_nota text default null, p_estado text default 'pend_pago')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  abc    text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_cod  text;
  v_id   bigint;
  v_uid  uuid;
  v_por  text := auth.jwt() ->> 'email';
  v_tipo text := case when p_tipo = 'autopago' then 'autopago' else 'efectivizar' end;
  i      int;
begin
  if not public.tiene_permiso('registrar_ops') then
    raise exception 'Tu puesto no registra operaciones' using errcode = '42501';
  end if;
  if coalesce(p_estado, '') not in ('pend_pago', 'completada') then
    raise exception 'Estado no válido' using errcode = 'P0001';
  end if;
  if p_estado = 'completada' and not public.tiene_permiso('pagar') then
    raise exception 'Tu puesto no puede registrarla como ya depositada' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_nombre, ''))) < 3 then
    raise exception 'Escribe el nombre del cliente' using errcode = 'P0001';
  end if;
  if p_monto is null or p_monto <= 0 or p_monto > 100000 then
    raise exception 'El monto no es válido' using errcode = 'P0001';
  end if;
  if p_comision is null or p_comision < 0 or p_comision >= p_monto then
    raise exception 'La comisión no es válida' using errcode = 'P0001';
  end if;

  select id into v_uid from public.perfiles where documento = nullif(trim(coalesce(p_documento, '')), '') limit 1;

  loop
    v_cod := 'WA-';
    for i in 1..6 loop
      v_cod := v_cod || substr(abc, 1 + floor(random() * length(abc))::int, 1);
    end loop;
    exit when not exists (select 1 from public.operaciones where codigo = v_cod);
  end loop;

  insert into public.operaciones
    (user_id, codigo, documento, nombre, celular, tipo, banco_tarjeta, ultimos4, banco_cuenta, numero_cuenta,
     monto, comision, neto, comision_pct, estado, canal, registrado_por, nota, completada_en)
  values
    (v_uid, v_cod, nullif(trim(coalesce(p_documento, '')), ''), trim(p_nombre), nullif(trim(coalesce(p_celular, '')), ''), v_tipo,
     nullif(trim(coalesce(p_banco_tarjeta, '')), ''), nullif(trim(coalesce(p_ultimos4, '')), ''),
     nullif(trim(coalesce(p_banco_cuenta, '')), ''), nullif(trim(coalesce(p_numero_cuenta, '')), ''),
     p_monto, p_comision, p_monto - p_comision, round(p_comision * 100 / p_monto, 2), p_estado, 'whatsapp', v_por,
     nullif(left(trim(coalesce(p_nota, '')), 500), ''), case when p_estado = 'completada' then now() end)
  returning id into v_id;

  insert into public.auditoria (actor, actor_email, actor_rol, accion, tabla, registro_id, cliente_id, despues, detalle)
  values (auth.uid(), v_por, public.ic_rol_actual(), 'operacion_whatsapp', 'operaciones', v_id::text, v_uid, p_estado,
          jsonb_build_object('codigo', v_cod, 'monto', p_monto, 'nombre', trim(p_nombre)));

  if v_uid is not null then
    insert into public.avisos (user_id, titulo, texto, tipo)
    values (v_uid, 'Operación registrada por WhatsApp',
            'Registramos tu operación ' || v_cod || ' por S/ ' || to_char(p_monto, 'FM999G999G990D00') || '. Puedes seguirla en tu historial.', 'info');
  end if;
  return jsonb_build_object('id', v_id, 'codigo', v_cod, 'cliente', v_uid is not null);
end;
$$;
revoke all on function public.operacion_whatsapp_crear(text, text, text, text, numeric, numeric, text, text, text, text, text, text) from public, anon;
grant execute on function public.operacion_whatsapp_crear(text, text, text, text, numeric, numeric, text, text, text, text, text, text) to authenticated;


notify pgrst, 'reload schema';


-- ---------- COMPROBACIÓN (solo lectura): todo en true ----------
select
  to_regprocedure('public.mi_beneficio()') is not null                          as beneficios,
  to_regprocedure('public.cliente_archivar_tarjeta(bigint)') is not null         as eliminar_tarjeta,
  to_regprocedure('public.cliente_retirar_identidad()') is not null              as volver_a_subir_fotos,
  to_regprocedure('public.operacion_whatsapp_crear(text,text,text,text,numeric,numeric,text,text,text,text,text,text)') is not null as operacion_whatsapp,
  exists (select 1 from pg_trigger where tgname = 'operacion_cliente')           as candado_operaciones,
  (select count(*) = 0 from public.perfiles where codigo_referido is null)        as codigos_listos;
