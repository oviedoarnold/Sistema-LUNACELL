-- Saldos iniciales de cuentas por cobrar: lo que cada cliente ya debía antes de LUNACELL.
--
-- Decisión del propietario (FASE B, 2026-12-09). El cliente llevaba sus créditos en
-- libros de control; esas deudas se registran como un saldo inicial por cliente y
-- ubicación, sin volver a emitir facturas. Registrarlo NO crea ventas, facturas,
-- correlativos, movimientos de inventario ni de caja, ni ISV: no toca ningún
-- documento ni reporte de ventas. Cobrarlo sí es dinero real: entra por el motor de
-- cobros de siempre, con sus medios de pago, y aparece en caja como abono.
--
-- Tres tablas propias, porque abonos.venta_id es obligatorio y todo lo que lee
-- abonos lo une con ventas: un saldo inicial guardado ahí desaparecería en silencio.
--   saldos_iniciales_cliente  el saldo; el pendiente se calcula (monto − abonado),
--                             igual que el de una factura. Uno vigente por cliente
--                             y ubicación. Se corrige o se anula, nunca se borra.
--   abonos_saldo_inicial      lo que cada pago le aplicó. Inmutable.
--   cambios_saldo_inicial     correcciones y anulaciones: antes, después, motivo,
--                             quién y cuándo. Inmutable.
--
-- Quién: solo el administrador registra, corrige o anula. Ven y cobran los mismos que
-- ven y cobran las facturas de esa ubicación (la política de ventas, copiada). El
-- contador solo consulta. Nadie escribe las tablas directo: solo estas funciones.
--
-- El cobro: registrar_pago_cliente() reparte primero los saldos iniciales (por fecha
-- de corte e id) y después las facturas (la más antigua primero), dentro del alcance
-- del usuario, con el mismo candado del cliente. guardar_cobros_de_pago() atribuye a
-- la ubicación del saldo la parte que le toca. Los reportes de caja suman esos abonos
-- sin reescribir los reportes: se renombra la versión anterior y la nueva la envuelve.
--
-- Devoluciones: registrar_devolucion_de_venta() es la de la 0052 con un solo cambio, la
-- deuda anterior y posterior que guarda el pago «ajuste» incluye los saldos iniciales
-- pendientes. El ajuste sigue yendo solo a la factura devuelta: nunca toca un saldo inicial.
--
-- Va antes que su frontend. Sin saldos iniciales registrados todo responde igual que
-- antes. Con saldos, la versión anterior no los muestra, así que no puede cobrarle a
-- ese cliente (LS010): el cobro con saldos entra solo por registrar_abono_de_cuenta(),
-- que usa la versión nueva.

-- ─────────────────────────────────────────────────────────
-- TABLAS
-- ─────────────────────────────────────────────────────────

create table if not exists public.saldos_iniciales_cliente (
  id                    uuid primary key default gen_random_uuid(),
  empresa_id            uuid not null references public.empresas (id),
  cliente_id            uuid not null,
  ubicacion_id          uuid not null,
  monto_original        numeric(12,2) not null check (monto_original > 0),
  monto                 numeric(12,2) not null check (monto > 0),
  fecha_corte           date not null check (fecha_corte >= date '2000-01-01'),
  referencia            text not null default '' check (char_length(referencia) <= 200),
  estado                text not null default 'vigente' check (estado in ('vigente', 'anulado')),
  clave_idempotencia    text not null check (btrim(clave_idempotencia) <> ''),
  registrado_por        uuid not null,
  registrado_por_nombre text not null,
  registrado_en         timestamptz not null default now(),
  anulado_por           uuid,
  anulado_por_nombre    text,
  anulado_en            timestamptz,
  motivo_anulacion      text,
  constraint saldos_iniciales_cliente_de_la_empresa foreign key (cliente_id, empresa_id) references public.clientes (id, empresa_id),
  constraint saldos_iniciales_ubicacion_de_la_empresa foreign key (ubicacion_id, empresa_id) references public.ubicaciones (id, empresa_id),
  constraint saldos_iniciales_registrador_de_la_empresa foreign key (registrado_por, empresa_id) references public.usuarios (id, empresa_id),
  constraint saldos_iniciales_anulador_de_la_empresa foreign key (anulado_por, empresa_id) references public.usuarios (id, empresa_id),
  constraint saldos_iniciales_clave_unica unique (empresa_id, clave_idempotencia),
  constraint saldos_iniciales_anulacion_completa check (
    (estado = 'anulado') = (anulado_en is not null and anulado_por is not null and motivo_anulacion is not null)
  )
);

create unique index if not exists saldos_iniciales_cliente_id_empresa on public.saldos_iniciales_cliente (id, empresa_id);
create index if not exists saldos_iniciales_cliente_cliente on public.saldos_iniciales_cliente (empresa_id, cliente_id);

-- Uno vigente por cliente y ubicación; los anulados quedan como historial.
create unique index if not exists saldos_iniciales_uno_vigente
  on public.saldos_iniciales_cliente (empresa_id, cliente_id, ubicacion_id) where estado = 'vigente';

create table if not exists public.abonos_saldo_inicial (
  id               uuid primary key default gen_random_uuid(),
  empresa_id       uuid not null references public.empresas (id),
  saldo_inicial_id uuid not null,
  pago_id          uuid not null,
  usuario_id       uuid,
  monto            numeric(12,2) not null check (monto > 0),
  saldo_anterior   numeric(12,2) not null,
  saldo_posterior  numeric(12,2) not null check (saldo_posterior >= 0),
  fecha            timestamptz not null default now(),
  nota             text not null default '',
  constraint abonos_saldo_inicial_del_saldo foreign key (saldo_inicial_id, empresa_id) references public.saldos_iniciales_cliente (id, empresa_id),
  constraint abonos_saldo_inicial_del_pago foreign key (pago_id, empresa_id) references public.pagos (id, empresa_id),
  constraint abonos_saldo_inicial_del_usuario foreign key (usuario_id, empresa_id) references public.usuarios (id, empresa_id),
  constraint abonos_saldo_inicial_una_vez unique (pago_id, saldo_inicial_id),
  constraint abonos_saldo_inicial_cuadran check (saldo_posterior = saldo_anterior - monto)
);

create index if not exists abonos_saldo_inicial_saldo on public.abonos_saldo_inicial (saldo_inicial_id);
create index if not exists abonos_saldo_inicial_fecha on public.abonos_saldo_inicial (empresa_id, fecha);

create table if not exists public.cambios_saldo_inicial (
  id                 uuid primary key default gen_random_uuid(),
  empresa_id         uuid not null references public.empresas (id),
  saldo_inicial_id   uuid not null,
  tipo               text not null check (tipo in ('correccion', 'anulacion')),
  monto_anterior     numeric(12,2) not null check (monto_anterior > 0),
  monto_nuevo        numeric(12,2) not null,
  motivo             text not null check (char_length(btrim(motivo)) between 5 and 500),
  usuario_id         uuid not null,
  usuario_nombre     text not null,
  cambiado_en        timestamptz not null default now(),
  clave_idempotencia text not null check (btrim(clave_idempotencia) <> ''),
  constraint cambios_saldo_inicial_del_saldo foreign key (saldo_inicial_id, empresa_id) references public.saldos_iniciales_cliente (id, empresa_id),
  constraint cambios_saldo_inicial_del_usuario foreign key (usuario_id, empresa_id) references public.usuarios (id, empresa_id),
  constraint cambios_saldo_inicial_clave_unica unique (empresa_id, clave_idempotencia),
  constraint cambios_saldo_inicial_montos check (
    (tipo = 'anulacion' and monto_nuevo = 0) or (tipo = 'correccion' and monto_nuevo > 0 and monto_nuevo <> monto_anterior)
  )
);

create index if not exists cambios_saldo_inicial_saldo on public.cambios_saldo_inicial (saldo_inicial_id);

-- ─────────────────────────────────────────────────────────
-- REGLAS QUE LA BASE HACE CUMPLIR
-- ─────────────────────────────────────────────────────────

create or replace function public.historial_de_saldo_inicial_inmutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'El historial de un saldo inicial no se modifica ni se borra'
    using errcode = '42501';
end $$;

/*
  Un saldo solo cambia por corrección (el monto) o anulación (estado y quién). Lo
  demás es el registro original. Nunca por debajo de lo abonado; no se anula si ya
  recibió abonos; anulado, ya no cambia.
*/
create or replace function public.cambio_de_saldo_inicial_valido()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_abonado numeric;
begin
  if (new.id, new.empresa_id, new.cliente_id, new.ubicacion_id, new.monto_original, new.fecha_corte, new.referencia,
      new.clave_idempotencia, new.registrado_por, new.registrado_por_nombre, new.registrado_en)
     is distinct from
     (old.id, old.empresa_id, old.cliente_id, old.ubicacion_id, old.monto_original, old.fecha_corte, old.referencia,
      old.clave_idempotencia, old.registrado_por, old.registrado_por_nombre, old.registrado_en) then
    raise exception 'El registro original de un saldo inicial no se modifica' using errcode = '42501';
  end if;

  if old.estado = 'anulado' then
    raise exception 'Un saldo inicial anulado ya no cambia' using errcode = 'LS008';
  end if;

  select coalesce(sum(a.monto), 0) into v_abonado
    from public.abonos_saldo_inicial a
   where a.saldo_inicial_id = old.id;

  if new.estado = 'anulado' and v_abonado > 0 then
    raise exception 'Este saldo inicial ya recibió abonos: no se anula. Corrige su monto' using errcode = 'LS007';
  end if;

  if new.monto < v_abonado then
    raise exception 'El monto no puede quedar por debajo de lo ya abonado (%)', to_char(v_abonado, 'FM999999990.00')
      using errcode = 'LS005';
  end if;

  return new;
end $$;

/*
  Cada abono: a un saldo vigente, de un pago aplicado del mismo cliente, sin pasar
  del monto vigente y con el saldo anterior que de verdad tenía.
*/
create or replace function public.abono_de_saldo_inicial_valido()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_saldo   public.saldos_iniciales_cliente;
  v_pago    public.pagos;
  v_abonado numeric;
begin
  select s.* into v_saldo from public.saldos_iniciales_cliente s where s.id = new.saldo_inicial_id;
  select p.* into v_pago from public.pagos p where p.id = new.pago_id;

  if v_saldo.estado is distinct from 'vigente' or v_pago.estado is distinct from 'aplicado'
     or v_pago.cliente_id is distinct from v_saldo.cliente_id then
    raise exception 'El abono no corresponde a un saldo inicial vigente de ese cliente' using errcode = '42501';
  end if;

  select coalesce(sum(a.monto), 0) into v_abonado
    from public.abonos_saldo_inicial a
   where a.saldo_inicial_id = new.saldo_inicial_id;

  if new.saldo_anterior <> v_saldo.monto - v_abonado or new.saldo_posterior < 0 then
    raise exception 'El abono supera el saldo pendiente del saldo inicial' using errcode = 'LC001';
  end if;

  return new;
end $$;

revoke execute on function
  public.historial_de_saldo_inicial_inmutable(),
  public.cambio_de_saldo_inicial_valido(),
  public.abono_de_saldo_inicial_valido()
from public, anon, authenticated;

drop trigger if exists saldos_iniciales_cambio_valido on public.saldos_iniciales_cliente;
create trigger saldos_iniciales_cambio_valido before update on public.saldos_iniciales_cliente
  for each row execute function public.cambio_de_saldo_inicial_valido();

drop trigger if exists abonos_saldo_inicial_valido on public.abonos_saldo_inicial;
create trigger abonos_saldo_inicial_valido before insert on public.abonos_saldo_inicial
  for each row execute function public.abono_de_saldo_inicial_valido();

/*
  Ninguna se borra ni se vacía; los abonos y los cambios tampoco se modifican. El
  contador no escribe. Solo lectura para la aplicación: escriben las funciones.
*/
do $$
declare
  v_tabla text;
begin
  foreach v_tabla in array array['saldos_iniciales_cliente', 'abonos_saldo_inicial', 'cambios_saldo_inicial'] loop
    execute format('alter table public.%I enable row level security', v_tabla);
    execute format('revoke all on public.%I from public, anon, authenticated', v_tabla);
    execute format('grant select on public.%I to authenticated', v_tabla);

    execute format('drop trigger if exists %1$s_no_se_borra on public.%1$I', v_tabla);
    execute format('create trigger %1$s_no_se_borra before delete on public.%1$I for each row execute function public.historial_de_saldo_inicial_inmutable()', v_tabla);
    execute format('drop trigger if exists %1$s_no_se_vacia on public.%1$I', v_tabla);
    execute format('create trigger %1$s_no_se_vacia before truncate on public.%1$I for each statement execute function public.historial_de_saldo_inicial_inmutable()', v_tabla);
    execute format('drop trigger if exists impedir_escritura_del_contador on public.%I', v_tabla);
    execute format('create trigger impedir_escritura_del_contador before insert or update or delete or truncate on public.%I for each statement execute function public.impedir_escritura_del_contador()', v_tabla);
  end loop;

  foreach v_tabla in array array['abonos_saldo_inicial', 'cambios_saldo_inicial'] loop
    execute format('drop trigger if exists %1$s_no_cambia on public.%1$I', v_tabla);
    execute format('create trigger %1$s_no_cambia before update on public.%1$I for each row execute function public.historial_de_saldo_inicial_inmutable()', v_tabla);
  end loop;
end $$;

-- Se leen con la misma regla que las facturas: administrador, su ubicación, o el contador con historial.
drop policy if exists saldos_iniciales_cliente_lectura on public.saldos_iniciales_cliente;
create policy saldos_iniciales_cliente_lectura on public.saldos_iniciales_cliente for select to authenticated
  using (
    empresa_id = (select public.empresa_del_usuario())
    and (
      (select public.usuario_es_admin())
      or ubicacion_id = (select public.ubicacion_del_usuario())
      or ((select public.usuario_es_contador()) and (select public.usuario_tiene_permiso('sales-history')))
    )
  );

drop policy if exists abonos_saldo_inicial_lectura on public.abonos_saldo_inicial;
create policy abonos_saldo_inicial_lectura on public.abonos_saldo_inicial for select to authenticated
  using (empresa_id = (select public.empresa_del_usuario())
         and exists (select 1 from public.saldos_iniciales_cliente s where s.id = abonos_saldo_inicial.saldo_inicial_id));

drop policy if exists cambios_saldo_inicial_lectura on public.cambios_saldo_inicial;
create policy cambios_saldo_inicial_lectura on public.cambios_saldo_inicial for select to authenticated
  using (empresa_id = (select public.empresa_del_usuario())
         and exists (select 1 from public.saldos_iniciales_cliente s where s.id = cambios_saldo_inicial.saldo_inicial_id));

-- ─────────────────────────────────────────────────────────
-- REGISTRAR, CORREGIR, ANULAR (solo el administrador)
-- ─────────────────────────────────────────────────────────

-- El administrador de la sesión, activo y sin cambio de contraseña pendiente; si no, 42501.
create or replace function public.administrador_de_saldos_iniciales()
returns public.usuarios
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_usuario public.usuarios;
begin
  select u.* into v_usuario
    from public.usuarios u
   where u.auth_id = auth.uid()
     and u.activo
     and not u.debe_cambiar_contrasena
     and u.rol = 'admin'
   limit 1;

  if v_usuario.id is null then
    raise exception 'Solo un administrador registra, corrige o anula saldos iniciales' using errcode = '42501';
  end if;

  return v_usuario;
end $$;

-- Un importe de dinero válido: mayor que cero, hasta dos decimales, dentro de numeric(12,2).
create or replace function public.importe_de_saldo_inicial(p_monto numeric)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_monto is null or p_monto <= 0 or p_monto <> round(p_monto, 2) or p_monto >= 10000000000 then
    raise exception 'El monto debe ser mayor que cero y tener hasta dos decimales' using errcode = 'LS001';
  end if;

  return p_monto;
end $$;

-- El saldo con lo abonado y lo pendiente, como lo devuelven las tres funciones.
create or replace function public.saldo_inicial_en_json(p_saldo uuid, p_repetido boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select to_jsonb(s) - 'clave_idempotencia'
         || jsonb_build_object('abonado', x.abonado, 'pendiente', s.monto - x.abonado, 'repetido', p_repetido)
    from public.saldos_iniciales_cliente s
   cross join lateral (
     select coalesce(sum(a.monto), 0) as abonado from public.abonos_saldo_inicial a where a.saldo_inicial_id = s.id
   ) x
   where s.id = p_saldo
$$;

revoke execute on function
  public.administrador_de_saldos_iniciales(),
  public.importe_de_saldo_inicial(numeric),
  public.saldo_inicial_en_json(uuid, boolean)
from public, anon, authenticated;

/*
  Errores: LS001 datos no válidos; LS002 ubicación no válida; LS003 clave usada con
  otros datos; LS004 ya hay uno vigente en esa ubicación; LS006 monto alto sin
  confirmar; 42501 sin permiso o cliente de otra empresa.
*/
create or replace function public.registrar_saldo_inicial(
  p_cliente_id           uuid,
  p_ubicacion_id         uuid,
  p_monto                numeric,
  p_fecha_corte          date,
  p_referencia           text,
  p_clave_idempotencia   text,
  p_confirmar_monto_alto boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin      public.usuarios := public.administrador_de_saldos_iniciales();
  v_existente  public.saldos_iniciales_cliente;
  v_referencia text := btrim(coalesce(p_referencia, ''));
  v_id         uuid;
begin
  if btrim(coalesce(p_clave_idempotencia, '')) = '' then
    raise exception 'Falta la clave del registro' using errcode = 'LS001';
  end if;

  -- El mismo candado que el cobro: un registro y un cobro del cliente no se cruzan.
  perform 1
     from public.clientes c
    where c.id = p_cliente_id
      and c.empresa_id = v_admin.empresa_id
      for update;

  if not found then
    raise exception 'El cliente no existe en esta empresa' using errcode = '42501';
  end if;

  select s.* into v_existente
    from public.saldos_iniciales_cliente s
   where s.empresa_id = v_admin.empresa_id
     and s.clave_idempotencia = p_clave_idempotencia;

  if found then
    if (v_existente.cliente_id, v_existente.ubicacion_id, v_existente.monto_original, v_existente.fecha_corte, v_existente.referencia)
       is distinct from (p_cliente_id, p_ubicacion_id, p_monto, p_fecha_corte, v_referencia) then
      raise exception 'La clave % ya se usó para otro saldo inicial', p_clave_idempotencia using errcode = 'LS003';
    end if;

    return public.saldo_inicial_en_json(v_existente.id, true);
  end if;

  perform public.importe_de_saldo_inicial(p_monto);

  if p_fecha_corte is null or p_fecha_corte < date '2000-01-01'
     or p_fecha_corte > (now() at time zone 'America/Tegucigalpa')::date then
    raise exception 'La fecha de corte es obligatoria y no puede ser futura' using errcode = 'LS001';
  end if;

  if char_length(v_referencia) > 200 then
    raise exception 'La referencia admite hasta 200 caracteres' using errcode = 'LS001';
  end if;

  if not exists (
    select 1 from public.ubicaciones u where u.id = p_ubicacion_id and u.empresa_id = v_admin.empresa_id and u.activa
  ) then
    raise exception 'Elige una ubicación activa de la empresa' using errcode = 'LS002';
  end if;

  if exists (
    select 1 from public.saldos_iniciales_cliente s
     where s.empresa_id = v_admin.empresa_id and s.cliente_id = p_cliente_id
       and s.ubicacion_id = p_ubicacion_id and s.estado = 'vigente'
  ) then
    raise exception 'Este cliente ya tiene un saldo inicial vigente en esa ubicación: corrígelo en vez de registrar otro'
      using errcode = 'LS004';
  end if;

  if p_monto >= 50000 and not coalesce(p_confirmar_monto_alto, false) then
    raise exception 'Un saldo inicial de L 50,000.00 o más necesita confirmación' using errcode = 'LS006';
  end if;

  insert into public.saldos_iniciales_cliente (
    empresa_id, cliente_id, ubicacion_id, monto_original, monto, fecha_corte, referencia,
    clave_idempotencia, registrado_por, registrado_por_nombre
  )
  values (
    v_admin.empresa_id, p_cliente_id, p_ubicacion_id, p_monto, p_monto, p_fecha_corte, v_referencia,
    p_clave_idempotencia, v_admin.id, v_admin.nombre
  )
  returning id into v_id;

  return public.saldo_inicial_en_json(v_id, false);
end $$;

/*
  Toma el saldo para cambiarlo: primero el candado del cliente (el mismo orden que el
  cobro) y después el del saldo. Devuelve el saldo, o 42501 si no es de la empresa.
*/
create or replace function public.tomar_saldo_inicial(p_saldo uuid, p_empresa uuid)
returns public.saldos_iniciales_cliente
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cliente uuid;
  v_saldo   public.saldos_iniciales_cliente;
begin
  select s.cliente_id into v_cliente
    from public.saldos_iniciales_cliente s
   where s.id = p_saldo and s.empresa_id = p_empresa;

  if v_cliente is null then
    raise exception 'El saldo inicial no existe en esta empresa' using errcode = '42501';
  end if;

  perform 1 from public.clientes c where c.id = v_cliente for update;

  select s.* into v_saldo from public.saldos_iniciales_cliente s where s.id = p_saldo for update;

  return v_saldo;
end $$;

-- Un cambio ya registrado con esa clave: el mismo (se devuelve) u otro (LS003).
create or replace function public.cambio_de_saldo_repetido(
  p_empresa uuid, p_clave text, p_saldo uuid, p_tipo text, p_monto_nuevo numeric
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cambio public.cambios_saldo_inicial;
begin
  if btrim(coalesce(p_clave, '')) = '' then
    raise exception 'Falta la clave del cambio' using errcode = 'LS001';
  end if;

  select c.* into v_cambio
    from public.cambios_saldo_inicial c
   where c.empresa_id = p_empresa and c.clave_idempotencia = p_clave;

  if not found then
    return false;
  end if;

  if (v_cambio.saldo_inicial_id, v_cambio.tipo, v_cambio.monto_nuevo) is distinct from (p_saldo, p_tipo, p_monto_nuevo) then
    raise exception 'La clave % ya se usó para otro cambio', p_clave using errcode = 'LS003';
  end if;

  return true;
end $$;

create or replace function public.motivo_de_cambio(p_motivo text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if char_length(btrim(coalesce(p_motivo, ''))) not between 5 and 500 then
    raise exception 'Escribe el motivo (entre 5 y 500 caracteres)' using errcode = 'LS001';
  end if;

  return btrim(p_motivo);
end $$;

revoke execute on function
  public.tomar_saldo_inicial(uuid, uuid),
  public.cambio_de_saldo_repetido(uuid, text, uuid, text, numeric),
  public.motivo_de_cambio(text)
from public, anon, authenticated;

/*
  El monto vigente pasa a p_monto; el original no cambia. Errores: LS005 por debajo
  de lo abonado; LS006 monto alto sin confirmar; LS008 anulado; LS009 sin cambio.
*/
create or replace function public.corregir_saldo_inicial(
  p_saldo_id             uuid,
  p_monto                numeric,
  p_motivo               text,
  p_clave_idempotencia   text,
  p_confirmar_monto_alto boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  public.usuarios := public.administrador_de_saldos_iniciales();
  v_saldo  public.saldos_iniciales_cliente := public.tomar_saldo_inicial(p_saldo_id, v_admin.empresa_id);
  v_motivo text;
begin
  if public.cambio_de_saldo_repetido(v_admin.empresa_id, p_clave_idempotencia, p_saldo_id, 'correccion', p_monto) then
    return public.saldo_inicial_en_json(p_saldo_id, true);
  end if;

  v_motivo := public.motivo_de_cambio(p_motivo);
  perform public.importe_de_saldo_inicial(p_monto);

  if v_saldo.estado <> 'vigente' then
    raise exception 'Un saldo inicial anulado ya no cambia' using errcode = 'LS008';
  end if;

  if p_monto = v_saldo.monto then
    raise exception 'El monto nuevo es igual al vigente' using errcode = 'LS009';
  end if;

  if p_monto >= 50000 and not coalesce(p_confirmar_monto_alto, false) then
    raise exception 'Un saldo inicial de L 50,000.00 o más necesita confirmación' using errcode = 'LS006';
  end if;

  -- El disparador rechaza (LS005) un monto por debajo de lo ya abonado.
  update public.saldos_iniciales_cliente set monto = p_monto where id = p_saldo_id;

  insert into public.cambios_saldo_inicial (
    empresa_id, saldo_inicial_id, tipo, monto_anterior, monto_nuevo, motivo, usuario_id, usuario_nombre, clave_idempotencia
  )
  values (v_admin.empresa_id, p_saldo_id, 'correccion', v_saldo.monto, p_monto, v_motivo, v_admin.id, v_admin.nombre, p_clave_idempotencia);

  return public.saldo_inicial_en_json(p_saldo_id, false);
end $$;

-- Solo sin abonos (LS007). No se borra: queda anulado, con quién, cuándo y por qué.
create or replace function public.anular_saldo_inicial(
  p_saldo_id           uuid,
  p_motivo             text,
  p_clave_idempotencia text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  public.usuarios := public.administrador_de_saldos_iniciales();
  v_saldo  public.saldos_iniciales_cliente := public.tomar_saldo_inicial(p_saldo_id, v_admin.empresa_id);
  v_motivo text;
begin
  if public.cambio_de_saldo_repetido(v_admin.empresa_id, p_clave_idempotencia, p_saldo_id, 'anulacion', 0) then
    return public.saldo_inicial_en_json(p_saldo_id, true);
  end if;

  v_motivo := public.motivo_de_cambio(p_motivo);

  if v_saldo.estado <> 'vigente' then
    raise exception 'Este saldo inicial ya está anulado' using errcode = 'LS008';
  end if;

  update public.saldos_iniciales_cliente
     set estado = 'anulado', anulado_por = v_admin.id, anulado_por_nombre = v_admin.nombre,
         anulado_en = now(), motivo_anulacion = v_motivo
   where id = p_saldo_id;

  insert into public.cambios_saldo_inicial (
    empresa_id, saldo_inicial_id, tipo, monto_anterior, monto_nuevo, motivo, usuario_id, usuario_nombre, clave_idempotencia
  )
  values (v_admin.empresa_id, p_saldo_id, 'anulacion', v_saldo.monto, 0, v_motivo, v_admin.id, v_admin.nombre, p_clave_idempotencia);

  return public.saldo_inicial_en_json(p_saldo_id, false);
end $$;

revoke execute on function
  public.registrar_saldo_inicial(uuid, uuid, numeric, date, text, text, boolean),
  public.corregir_saldo_inicial(uuid, numeric, text, text, boolean),
  public.anular_saldo_inicial(uuid, text, text)
from public, anon;

grant execute on function
  public.registrar_saldo_inicial(uuid, uuid, numeric, date, text, text, boolean),
  public.corregir_saldo_inicial(uuid, numeric, text, text, boolean),
  public.anular_saldo_inicial(uuid, text, text)
to authenticated;

-- ─────────────────────────────────────────────────────────
-- EL COBRO
-- ─────────────────────────────────────────────────────────

/*
  Lo que el cliente debe dentro de un alcance (null = todas las ubicaciones), en el
  orden en que se cobra: los saldos iniciales primero, por fecha de corte e id;
  después las facturas a crédito, la más antigua primero. Solo lo que tiene saldo.
*/
create or replace function public.obligaciones_de_cuenta(p_empresa uuid, p_cliente uuid, p_alcance uuid)
returns table (tipo text, id uuid, numero text, correlativo bigint, fecha timestamptz, prioridad integer, saldo numeric)
language sql
stable
set search_path = ''
as $$
  select o.tipo, o.id, o.numero, o.correlativo, o.fecha, o.prioridad, o.saldo
    from (
      select 'saldo_inicial'::text as tipo, s.id, 'Saldo inicial'::text as numero, 0::bigint as correlativo,
             s.fecha_corte::timestamptz as fecha, 0 as prioridad,
             round(s.monto - coalesce((select sum(a.monto) from public.abonos_saldo_inicial a where a.saldo_inicial_id = s.id), 0), 2) as saldo
        from public.saldos_iniciales_cliente s
       where s.empresa_id = p_empresa
         and s.cliente_id = p_cliente
         and s.estado = 'vigente'
         and (p_alcance is null or s.ubicacion_id = p_alcance)
      union all
      select 'factura', v.id, v.numero_factura, v.correlativo, v.fecha, 1,
             round(v.total - coalesce((select sum(a.monto) from public.abonos a where a.venta_id = v.id), 0), 2)
        from public.ventas v
       where v.empresa_id = p_empresa
         and v.cliente_id = p_cliente
         and v.forma_pago = 'credito'
         and v.estado <> 'anulada'
         and (p_alcance is null or v.ubicacion_id = p_alcance)
    ) o
   where o.saldo > 0
   order by o.prioridad, o.fecha, o.correlativo, o.id
$$;

/*
  El pago tal como lo devuelve registrar_pago_cliente(): las aplicaciones salen de lo
  guardado, saldos iniciales primero. Cada una dice su tipo; la de un saldo inicial
  lleva venta_id nulo y «Saldo inicial» donde va el número de factura.
*/
create or replace function public.respuesta_de_pago(p_pago uuid, p_repetido boolean)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'pago_id',         p.id,
    'cliente_id',      p.cliente_id,
    'monto',           p.monto,
    'saldo_anterior',  p.saldo_anterior,
    'saldo_posterior', p.saldo_posterior,
    'fecha',           p.fecha,
    'repetido',        p_repetido,
    'aplicaciones',    coalesce((
      select jsonb_agg(x.fila order by x.prioridad, x.fecha, x.correlativo, x.id)
        from (
          select 0 as prioridad, s.fecha_corte::timestamptz as fecha, 0::bigint as correlativo, a.id,
                 jsonb_build_object(
                   'tipo', 'saldo_inicial', 'saldo_inicial_id', s.id, 'venta_id', null,
                   'numero_factura', 'Saldo inicial', 'correlativo', null, 'fecha_corte', s.fecha_corte,
                   'referencia', s.referencia, 'ubicacion_id', s.ubicacion_id,
                   'monto_aplicado', a.monto, 'saldo_anterior_factura', a.saldo_anterior,
                   'saldo_posterior_factura', a.saldo_posterior
                 ) as fila
            from public.abonos_saldo_inicial a
            join public.saldos_iniciales_cliente s on s.id = a.saldo_inicial_id
           where a.pago_id = p.id
          union all
          select 1, v.fecha, v.correlativo, a.id,
                 jsonb_build_object(
                   'tipo', 'factura', 'venta_id', a.venta_id, 'numero_factura', v.numero_factura,
                   'correlativo', v.correlativo, 'monto_aplicado', a.monto,
                   'saldo_anterior_factura', a.saldo_anterior, 'saldo_posterior_factura', a.saldo_posterior
                 )
            from public.abonos a
            join public.ventas v on v.id = a.venta_id
           where a.pago_id = p.id
        ) x
    ), '[]'::jsonb)
  )
    from public.pagos p
   where p.id = p_pago
$$;

revoke execute on function
  public.obligaciones_de_cuenta(uuid, uuid, uuid),
  public.respuesta_de_pago(uuid, boolean)
from public, anon, authenticated;

/*
  La misma firma y la misma respuesta de siempre, con los saldos iniciales en la
  deuda. Todo lo demás se conserva: permiso de historial, alcance de la ubicación,
  candado del cliente antes de mirar la deuda, clave de idempotencia, rechazo
  completo del sobrepago y reparto exacto (LC001 a LC004).

  Candados, siempre en este orden: el cliente, sus saldos iniciales, sus facturas.
  Registrar, corregir y anular un saldo toman también primero el del cliente.

  LS010: la versión anterior de la aplicación no ve los saldos iniciales. Si el
  cliente tiene uno pendiente en el alcance, cobrarle desde ella enseñaría una deuda
  y un reparto que no son los que ocurren; solo cobra registrar_abono_de_cuenta().
*/
create or replace function public.registrar_pago_cliente(
  p_cliente_id          uuid,
  p_monto               numeric,
  p_clave_idempotencia  text default null,
  p_nota                text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_empresa  uuid := public.empresa_del_usuario();
  v_usuario  uuid;
  v_alcance  uuid;
  v_monto    numeric(12,2);
  v_deuda    numeric(12,2);
  v_restante numeric(12,2);
  v_aplicado numeric(12,2);
  v_pago     public.pagos;
  v_ob       record;
begin
  if v_empresa is null then
    raise exception 'Solo un usuario activo de una empresa puede registrar pagos' using errcode = '42501';
  end if;

  v_usuario := public.usuario_actual();

  if not public.usuario_tiene_permiso('sales-history') then
    raise exception 'No tienes permiso para registrar cobros' using errcode = '42501';
  end if;

  if not public.usuario_es_admin() then
    v_alcance := public.ubicacion_del_usuario();

    if v_alcance is null then
      raise exception 'No tienes una ubicación operativa asignada: pide que te asignen una antes de cobrar'
        using errcode = 'LC005';
    end if;
  end if;

  if p_monto is null then
    raise exception 'El monto del pago es obligatorio' using errcode = '22023';
  end if;

  v_monto := round(p_monto, 2);

  if v_monto <= 0 then
    raise exception 'El monto del pago debe ser mayor que cero' using errcode = '22023';
  end if;

  perform 1
     from public.clientes c
    where c.id = p_cliente_id
      and c.empresa_id = v_empresa
      for update;

  if not found then
    raise exception 'El cliente no existe en esta empresa' using errcode = '42501';
  end if;

  if p_clave_idempotencia is not null then
    select g.* into v_pago
      from public.pagos g
     where g.empresa_id = v_empresa
       and g.clave_idempotencia = p_clave_idempotencia;

    if found then
      if v_pago.cliente_id <> p_cliente_id or v_pago.monto <> v_monto then
        raise exception 'La clave % ya se usó para un pago distinto de esta empresa', p_clave_idempotencia
          using errcode = 'LC003';
      end if;

      return public.respuesta_de_pago(v_pago.id, true);
    end if;
  end if;

  perform 1
     from public.saldos_iniciales_cliente s
    where s.empresa_id = v_empresa
      and s.cliente_id = p_cliente_id
      and s.estado = 'vigente'
      and (v_alcance is null or s.ubicacion_id = v_alcance)
      for update;

  perform 1
     from public.ventas v
    where v.empresa_id = v_empresa
      and v.cliente_id = p_cliente_id
      and v.forma_pago = 'credito'
      and v.estado <> 'anulada'
      and (v_alcance is null or v.ubicacion_id = v_alcance)
      for update;

  if current_setting('lunacell.cobro_con_saldos_iniciales', true) is distinct from 'si'
     and exists (select 1 from public.obligaciones_de_cuenta(v_empresa, p_cliente_id, v_alcance) o where o.tipo = 'saldo_inicial') then
    raise exception 'Este cliente tiene un saldo inicial que esta versión de LUNACELL no muestra. Actualiza la aplicación para cobrarle'
      using errcode = 'LS010';
  end if;

  select coalesce(sum(o.saldo), 0) into v_deuda
    from public.obligaciones_de_cuenta(v_empresa, p_cliente_id, v_alcance) o;

  if v_deuda <= 0 then
    raise exception 'El cliente no tiene deuda pendiente' using errcode = 'LC002';
  end if;

  if v_monto > v_deuda then
    raise exception 'El pago de % supera la deuda del cliente, que es de %',
      to_char(v_monto, 'FM999999990.00'), to_char(v_deuda, 'FM999999990.00')
      using errcode = 'LC001';
  end if;

  insert into public.pagos (
    empresa_id, cliente_id, usuario_id, ubicacion_id, monto, saldo_anterior, saldo_posterior, nota, clave_idempotencia
  )
  values (
    v_empresa, p_cliente_id, v_usuario, v_alcance, v_monto, v_deuda, round(v_deuda - v_monto, 2),
    coalesce(p_nota, ''), p_clave_idempotencia
  )
  returning * into v_pago;

  v_restante := v_monto;

  for v_ob in
    select o.* from public.obligaciones_de_cuenta(v_empresa, p_cliente_id, v_alcance) o
     order by o.prioridad, o.fecha, o.correlativo, o.id
  loop
    exit when v_restante <= 0;

    v_aplicado := least(v_restante, v_ob.saldo);

    if v_ob.tipo = 'saldo_inicial' then
      insert into public.abonos_saldo_inicial (
        empresa_id, saldo_inicial_id, pago_id, usuario_id, monto, saldo_anterior, saldo_posterior, fecha, nota
      )
      values (
        v_empresa, v_ob.id, v_pago.id, v_usuario, v_aplicado, v_ob.saldo, round(v_ob.saldo - v_aplicado, 2),
        v_pago.fecha, coalesce(p_nota, '')
      );
    else
      insert into public.abonos (
        empresa_id, venta_id, usuario_id, monto, nota, pago_id, saldo_anterior, saldo_posterior
      )
      values (
        v_empresa, v_ob.id, v_usuario, v_aplicado, coalesce(p_nota, ''), v_pago.id, v_ob.saldo, round(v_ob.saldo - v_aplicado, 2)
      );

      if round(v_ob.saldo - v_aplicado, 2) <= 0 then
        update public.ventas set estado = 'pagada' where id = v_ob.id;
      end if;
    end if;

    v_restante := round(v_restante - v_aplicado, 2);
  end loop;

  if v_restante > 0 then
    raise exception 'Quedaron % sin aplicar de un pago de %; la operación se deshace',
      to_char(v_restante, 'FM999999990.00'), to_char(v_monto, 'FM999999990.00')
      using errcode = 'LC004';
  end if;

  return public.respuesta_de_pago(v_pago.id, false);
end $$;

/*
  El cobro de la versión nueva: el mismo registrar_pago_con_medios() (medios, cargo,
  porcentaje vigente, idempotencia), avisando que esta versión sí muestra los saldos
  iniciales. El aviso dura solo esta transacción.
*/
create or replace function public.registrar_abono_de_cuenta(
  p_cliente_id         uuid,
  p_monto              numeric,
  p_cobros             jsonb,
  p_clave_idempotencia text default null,
  p_nota               text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('lunacell.cobro_con_saldos_iniciales', 'si', true);

  return public.registrar_pago_con_medios(p_cliente_id, p_monto, p_cobros, p_clave_idempotencia, p_nota);
end $$;

revoke execute on function public.registrar_abono_de_cuenta(uuid, numeric, jsonb, text, text) from public, anon;
grant execute on function public.registrar_abono_de_cuenta(uuid, numeric, jsonb, text, text) to authenticated;

/*
  Los medios de un pago, repartidos por la ubicación de lo que cubrió: primero la de
  los saldos iniciales y después la de las facturas, la más antigua primero. El
  vendedor cobra en su ubicación (pagos.ubicacion_id); el administrador, en la de cada
  obligación. Fuera de eso, igual que la 0044.
*/
create or replace function public.guardar_cobros_de_pago(p_pago uuid, p_cobros jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pago        public.pagos;
  v_ubicacion   uuid[];
  v_disponible  numeric[];
  v_cobro       jsonb;
  v_monto       numeric;
  v_cargo       numeric;
  v_tasa        numeric;
  v_resto       numeric;
  v_resto_cargo numeric;
  v_toma        numeric;
  v_toma_cargo  numeric;
  v_i           integer := 1;
begin
  select p.* into v_pago from public.pagos p where p.id = p_pago;

  select array_agg(t.ubicacion order by t.prioridad, t.primera, t.ubicacion),
         array_agg(t.monto order by t.prioridad, t.primera, t.ubicacion)
    into v_ubicacion, v_disponible
    from (
      select coalesce(v_pago.ubicacion_id, o.ubicacion) as ubicacion, sum(o.monto) as monto,
             min(o.prioridad) as prioridad, min(o.primera) as primera
        from (
          select s.ubicacion_id as ubicacion, a.monto, 0 as prioridad, s.fecha_corte::timestamptz as primera
            from public.abonos_saldo_inicial a
            join public.saldos_iniciales_cliente s on s.id = a.saldo_inicial_id
           where a.pago_id = p_pago
          union all
          select v.ubicacion_id, a.monto, 1, v.fecha
            from public.abonos a
            join public.ventas v on v.id = a.venta_id
           where a.pago_id = p_pago
        ) o
       group by 1
    ) t;

  for v_cobro in select c from jsonb_array_elements(p_cobros) c order by c->>'medio' loop
    v_monto       := round((v_cobro->>'monto')::numeric, 2);
    v_cargo       := round(coalesce((v_cobro->>'cargo')::numeric, 0), 2);
    v_tasa        := round((v_cobro->>'tasa')::numeric, 2);
    v_resto       := v_monto;
    v_resto_cargo := v_cargo;

    while v_resto > 0 loop
      v_toma := least(v_resto, v_disponible[v_i]);

      if v_toma > 0 then
        v_toma_cargo := case when v_toma = v_resto then v_resto_cargo
                             else least(round(v_cargo * v_toma / v_monto, 2), v_resto_cargo) end;

        insert into public.cobros_por_medio (empresa_id, pago_id, medio, monto, cargo, tasa_cargo, referencia, ubicacion_id, usuario_id, fecha)
        values (v_pago.empresa_id, v_pago.id, v_cobro->>'medio', v_toma, v_toma_cargo, v_tasa,
                btrim(coalesce(v_cobro->>'referencia', '')), v_ubicacion[v_i], v_pago.usuario_id, v_pago.fecha);

        v_resto_cargo := v_resto_cargo - v_toma_cargo;
      end if;

      v_disponible[v_i] := v_disponible[v_i] - v_toma;
      v_resto := v_resto - v_toma;

      if v_disponible[v_i] = 0 then
        v_i := v_i + 1;
      end if;
    end loop;
  end loop;

  update public.pagos
     set cargo_por_medio = (select coalesce(sum(c.cargo), 0) from public.cobros_por_medio c where c.pago_id = p_pago),
         tasa_cargo = public.tasa_de_cargo_de(null, p_pago)
   where id = p_pago;
end $$;

-- ─────────────────────────────────────────────────────────
-- DEVOLUCIONES: LA DEUDA QUE REGISTRA EL AJUSTE
-- ─────────────────────────────────────────────────────────

/*
  registrar_devolucion_de_venta() es la de la 0052, idéntica salvo un punto: la deuda
  anterior y posterior que guarda el pago «ajuste» suma también lo pendiente de los
  saldos iniciales del cliente. Sin esto el ajuste guardaba solo la deuda de las
  facturas (con 12,000 de saldo inicial y 5,000 de factura, 5,000 → 3,000 en vez de
  17,000 → 15,000) y la cadena de pagos dejaba de cuadrar con la deuda real.

  Regla del propietario: el saldo inicial es deuda histórica, independiente de las
  facturas. Una devolución solo ajusta la factura devuelta: no rebaja, abona, corrige
  ni anula un saldo inicial, ni cambia el orden de cobro. Aquí solo se LEE.

  Mismos candados que antes: el cliente (FOR KEY SHARE) choca con el FOR UPDATE que
  toman el registro, la corrección, la anulación y el cobro de un saldo, así que lo
  pendiente que se lee no cambia hasta confirmar. Misma firma, SECURITY DEFINER,
  search_path, permisos e idempotencia (CREATE OR REPLACE conserva dueño y permisos).
*/
create or replace function public.registrar_devolucion_de_venta(
  p_venta              uuid,
  p_motivo             text,
  p_productos          jsonb,
  p_ubicacion          uuid default null,
  p_clave_idempotencia text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_venta    ventas;
  v_usuario  usuarios;
  v_motivo   text := btrim(coalesce(p_motivo, ''));
  v_huella   text;
  v_previa   devoluciones_de_venta;
  v_registro devoluciones_de_venta;
  v_recibe   uuid;
  v_lineas   jsonb;
  v_linea    jsonb;
  v_valor    numeric(12,2);
  v_cargo    numeric(12,2) := 0;
  v_ajuste   numeric(12,2) := 0;
  v_saldo    numeric(12,2);
  v_deuda    numeric(12,2);
  v_pago     uuid;
begin
  perform exigir_clave(p_clave_idempotencia);

  if char_length(v_motivo) not between 5 and 500
     or jsonb_typeof(p_productos) is distinct from 'array' or jsonb_array_length(p_productos) = 0 then
    raise exception 'Escribe el motivo (de 5 a 500 caracteres) e indica los productos devueltos' using errcode = 'DV001';
  end if;

  v_venta := tomar_venta_para_devolver(p_venta);
  v_huella := concat_ws('|', 'devolver', p_venta::text, v_motivo, p_productos::text, coalesce(p_ubicacion::text, '-'));

  select d.* into v_previa from devoluciones_de_venta d where d.empresa_id = v_venta.empresa_id and d.clave_idempotencia = p_clave_idempotencia;

  if found then
    if v_previa.huella <> v_huella then
      raise exception 'La clave % ya se usó para otra devolución', p_clave_idempotencia using errcode = 'DV006';
    end if;

    return to_jsonb(v_previa) - 'huella' - 'clave_idempotencia' || jsonb_build_object('repetido', true);
  end if;

  v_usuario := quien_devuelve(v_venta);
  v_recibe := case when v_usuario.rol = 'admin' then coalesce(p_ubicacion, v_venta.ubicacion_id) else v_usuario.ubicacion_id end;

  if p_ubicacion is not null and p_ubicacion is distinct from v_recibe then
    raise exception 'Solo recibes devoluciones en tu ubicación' using errcode = '42501';
  end if;

  if v_recibe is null or not exists (select 1 from ubicaciones u where u.id = v_recibe and u.empresa_id = v_venta.empresa_id and u.activa) then
    raise exception 'Elige una ubicación activa donde se recibieron los productos' using errcode = 'DV001';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_productos) e
     where coalesce(e->>'cantidad', '') !~ '^[1-9][0-9]{0,5}$' or coalesce(e->>'condicion', '') not in ('buen_estado', 'danado')
        or coalesce(e->>'producto_id', '') !~ '^[0-9a-fA-F-]{36}$'
  ) then
    raise exception 'Cada producto lleva una cantidad entera mayor que cero y su estado (buen_estado o danado)' using errcode = 'DV001';
  end if;

  /*
    Las líneas, agrupadas por producto y estado, con su valor: su parte del
    subtotal más su ISV (la proporción total/subtotal de la factura). `queda`
    es lo que seguiría por devolver de ese producto después de esta.
  */
  select jsonb_agg(to_jsonb(z) order by z.producto_id, z.condicion)
    into v_lineas
    from (
      select l.producto_id, l.condicion, l.cantidad,
             round(p.subtotal * l.cantidad / p.vendido * case when v_venta.subtotal > 0 then v_venta.total / v_venta.subtotal else 1 end, 2) as valor,
             p.disponible - sum(l.cantidad) over (partition by l.producto_id) as queda
        from (
          select (e->>'producto_id')::uuid as producto_id, e->>'condicion' as condicion, sum((e->>'cantidad')::integer) as cantidad
            from jsonb_array_elements(p_productos) e
           group by 1, 2
        ) l
        left join productos_de_la_venta(v_venta.id) p on p.producto_id = l.producto_id
    ) z;

  if exists (select 1 from jsonb_array_elements(v_lineas) x where x->>'valor' is null or (x->>'queda')::integer < 0) then
    raise exception 'Un producto no es de esta venta o se devuelve más de lo que queda por devolver' using errcode = 'DV005';
  end if;

  v_valor := (select sum((x->>'valor')::numeric) from jsonb_array_elements(v_lineas) x);

  -- Si con esto vuelve todo, esta devolución cierra el céntimo (en su última línea) y devuelve el cargo.
  if not exists (
    select 1 from productos_de_la_venta(v_venta.id) p
     where p.disponible > coalesce((select sum((x->>'cantidad')::integer) from jsonb_array_elements(v_lineas) x
                                     where (x->>'producto_id')::uuid = p.producto_id), 0)
  ) then
    v_cargo := v_venta.cargo_por_medio;
    v_lineas := jsonb_set(v_lineas, array[(jsonb_array_length(v_lineas) - 1)::text, 'valor'],
                  to_jsonb((v_lineas->-1->>'valor')::numeric
                           + v_venta.total - coalesce((select sum(d.valor) from devoluciones_de_venta d where d.venta_id = v_venta.id), 0) - v_valor));
    v_valor := v_venta.total - coalesce((select sum(d.valor) from devoluciones_de_venta d where d.venta_id = v_venta.id), 0);
  end if;

  -- El crédito: primero rebaja el saldo de esta factura; lo que sobre queda a favor del cliente.
  if v_venta.forma_pago = 'credito' then
    v_saldo := greatest(round(v_venta.total - coalesce((select sum(a.monto) from abonos a where a.venta_id = v_venta.id), 0), 2), 0);
    v_ajuste := least(v_valor + v_cargo, v_saldo);
  end if;

  insert into devoluciones_de_venta (
    empresa_id, venta_id, motivo, valor, cargo, ajuste_credito, a_favor, ubicacion_id,
    usuario_id, usuario_nombre, usuario_rol, clave_idempotencia, huella
  ) values (
    v_venta.empresa_id, v_venta.id, v_motivo, v_valor, v_cargo, v_ajuste, v_valor + v_cargo - v_ajuste, v_recibe,
    v_usuario.id, v_usuario.nombre, v_usuario.rol, p_clave_idempotencia, v_huella
  )
  returning * into v_registro;

  for v_linea in select x from jsonb_array_elements(v_lineas) x loop
    insert into devolucion_venta_detalle (empresa_id, devolucion_id, producto_id, cantidad, condicion, valor)
    values (v_venta.empresa_id, v_registro.id, (v_linea->>'producto_id')::uuid, (v_linea->>'cantidad')::integer,
            v_linea->>'condicion', (v_linea->>'valor')::numeric);

    -- Solo lo bueno suma, y solo donde se recibió.
    if v_linea->>'condicion' = 'buen_estado' then
      insert into inventario_ubicacion (empresa_id, ubicacion_id, producto_id, cantidad)
      values (v_venta.empresa_id, v_recibe, (v_linea->>'producto_id')::uuid, 0)
      on conflict (ubicacion_id, producto_id) do nothing;

      update inventario_ubicacion set cantidad = cantidad + (v_linea->>'cantidad')::integer, actualizado_en = now()
       where ubicacion_id = v_recibe and producto_id = (v_linea->>'producto_id')::uuid;

      insert into movimientos_inventario (empresa_id, producto_id, usuario_id, venta_id, ubicacion_id, tipo, cantidad, motivo, devolucion_venta_id)
      values (v_venta.empresa_id, (v_linea->>'producto_id')::uuid, v_usuario.id, v_venta.id, v_recibe, 'devolucion',
              (v_linea->>'cantidad')::integer, 'Devolución de ' || v_venta.numero_factura || ': ' || v_motivo, v_registro.id);
    end if;
  end loop;

  -- El ajuste: un pago «ajuste» (no es dinero) y su abono a esta factura, nunca a otra.
  if v_ajuste > 0 then
    select coalesce(sum(greatest(round(x.total - coalesce((select sum(a.monto) from abonos a where a.venta_id = x.id), 0), 2), 0)), 0)
      into v_deuda
      from ventas x
     where x.empresa_id = v_venta.empresa_id and x.cliente_id = v_venta.cliente_id and x.forma_pago = 'credito' and x.estado <> 'anulada';

    -- 0058: la deuda de la cuenta incluye lo pendiente de los saldos iniciales vigentes del
    -- cliente, en todas sus ubicaciones como las facturas. Solo se lee: el ajuste va a esta
    -- factura y nunca a un saldo inicial.
    v_deuda := v_deuda + coalesce((
      select sum(greatest(round(s.monto - coalesce((select sum(b.monto) from public.abonos_saldo_inicial b where b.saldo_inicial_id = s.id), 0), 2), 0))
        from public.saldos_iniciales_cliente s
       where s.empresa_id = v_venta.empresa_id and s.cliente_id = v_venta.cliente_id and s.estado = 'vigente'), 0);

    insert into pagos (empresa_id, cliente_id, usuario_id, ubicacion_id, monto, saldo_anterior, saldo_posterior, nota, clave_idempotencia, estado)
    values (v_venta.empresa_id, v_venta.cliente_id, v_usuario.id, v_venta.ubicacion_id, v_ajuste, v_deuda, v_deuda - v_ajuste,
            'Ajuste por devolución de ' || v_venta.numero_factura, p_clave_idempotencia || '|ajuste', 'ajuste')
    returning id into v_pago;

    insert into abonos (empresa_id, venta_id, usuario_id, monto, nota, pago_id, saldo_anterior, saldo_posterior, devolucion_id)
    values (v_venta.empresa_id, v_venta.id, v_usuario.id, v_ajuste, 'Ajuste por devolución', v_pago, v_saldo, v_saldo - v_ajuste, v_registro.id);

    if v_saldo - v_ajuste <= 0 then
      update ventas set estado = 'pagada' where id = v_venta.id;
    end if;
  end if;

  return to_jsonb(v_registro) - 'huella' - 'clave_idempotencia' || jsonb_build_object('repetido', false);
end $$;

-- ─────────────────────────────────────────────────────────
-- REPORTES DE CAJA
-- ─────────────────────────────────────────────────────────

/*
  Los abonos a saldos iniciales de un día, con la forma de los abonos del reporte
  diario: la ubicación es la del pago (o la del saldo, si cobró el administrador).
  `medios` son los del pago entero, como los muestra el reporte para cada abono.
  `cargo_aparte` es el porcentaje adicional de un pago que el reporte base todavía
  no cuenta porque no tocó ninguna factura ese día en ese alcance; va una sola vez.
*/
create or replace function public.abonos_de_saldos_iniciales_del_dia(p_desde timestamptz, p_hasta timestamptz, p_ubicacion uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.fecha, x.id), '[]'::jsonb)
    from (
      select a.id, a.fecha, a.monto, a.pago_id, a.usuario_id,
             coalesce(p.ubicacion_id, s.ubicacion_id) as ubicacion_id,
             coalesce(u.nombre, 'Sin ubicación') as ubicacion,
             coalesce(us.nombre, 'Sin usuario') as cobrador,
             c.nombre as cliente,
             'Saldo inicial'::text as numero,
             'saldo_inicial'::text as tipo,
             s.fecha_corte,
             -- La fecha de corte, a mediodía en Honduras: el reporte la muestra como fecha.
             (s.fecha_corte + time '12:00') at time zone 'America/Tegucigalpa' as fecha_venta,
             s.referencia,
             case
               when row_number() over (partition by a.pago_id order by a.id) = 1
                    and not exists (
                      select 1
                        from public.abonos f
                        join public.ventas v on v.id = f.venta_id
                       where f.pago_id = a.pago_id
                         and f.fecha >= p_desde and f.fecha < p_hasta
                         and (p_ubicacion is null or coalesce(p.ubicacion_id, v.ubicacion_id) = p_ubicacion)
                    )
               then p.cargo_por_medio else 0
             end as cargo_aparte,
             (
               select coalesce(jsonb_agg(jsonb_build_object('medio', m.medio, 'monto', m.monto, 'cargo', m.cargo, 'tasa', m.tasa, 'referencia', m.referencia) order by m.medio), '[]'::jsonb)
                 from (
                   select k.medio, k.referencia, k.tasa_cargo as tasa, sum(k.monto) as monto, sum(k.cargo) as cargo
                     from public.cobros_por_medio k
                    where k.pago_id = a.pago_id
                    group by k.medio, k.referencia, k.tasa_cargo
                 ) m
             ) as medios
        from public.abonos_saldo_inicial a
        join public.saldos_iniciales_cliente s on s.id = a.saldo_inicial_id
        join public.pagos p on p.id = a.pago_id
        join public.clientes c on c.id = s.cliente_id
        left join public.ubicaciones u on u.id = coalesce(p.ubicacion_id, s.ubicacion_id)
        left join public.usuarios us on us.id = a.usuario_id
       where a.empresa_id = public.empresa_del_usuario()
         and a.fecha >= p_desde and a.fecha < p_hasta
         and p.estado = 'aplicado'
         and (p_ubicacion is null or coalesce(p.ubicacion_id, s.ubicacion_id) = p_ubicacion)
    ) x
$$;

-- Los reportes son de quien consulta (y exigen administrador): la capa nueva llama a la anterior.
revoke execute on function public.abonos_de_saldos_iniciales_del_dia(timestamptz, timestamptz, uuid) from public, anon;
grant execute on function public.abonos_de_saldos_iniciales_del_dia(timestamptz, timestamptz, uuid) to authenticated;

do $$
declare
  v_firma text;
begin
  foreach v_firma in array array['reporte_diario(date, uuid)', 'reporte_medios_de_pago(date, uuid)']
  loop
    if to_regprocedure('public.' || replace(v_firma, '(', '_sin_saldos_iniciales(')) is null then
      execute format('alter function public.%s rename to %I', v_firma, split_part(v_firma, '(', 1) || '_sin_saldos_iniciales');
    end if;
  end loop;
end $$;

/*
  El reporte diario con los abonos a saldos iniciales: suman en abonos, cobros, cargos
  y total cobrado, por ubicación y por vendedor, y aparecen en la lista de abonos con
  «Saldo inicial» donde va la factura. No tocan ventas, contado, crédito ni anuladas.
*/
create or replace function public.reporte_diario(p_dia date default null, p_ubicacion uuid default null)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_base   jsonb := public.reporte_diario_sin_saldos_iniciales(p_dia, p_ubicacion);
  v_dia    date := (v_base->>'dia')::date;
  v_lista  jsonb;
  v_monto  numeric;
  v_cargo  numeric;
  v_i      jsonb := v_base->'indicadores';
begin
  v_lista := public.abonos_de_saldos_iniciales_del_dia(
    v_dia::timestamp at time zone 'America/Tegucigalpa', (v_dia + 1)::timestamp at time zone 'America/Tegucigalpa', p_ubicacion);

  if jsonb_array_length(v_lista) = 0 then
    return v_base;
  end if;

  v_monto := public.sumar_de(v_lista, 'monto');
  v_cargo := public.sumar_de(v_lista, 'cargo_aparte');

  return v_base || jsonb_build_object(
    'indicadores', v_i || jsonb_build_object(
      'abonos_total', (v_i->>'abonos_total')::numeric + v_monto,
      'abonos_cantidad', (v_i->>'abonos_cantidad')::int + jsonb_array_length(v_lista),
      'cobros_total', (v_i->>'cobros_total')::numeric + v_monto,
      'cargos_total', (v_i->>'cargos_total')::numeric + v_cargo,
      'total_cobrado', (v_i->>'total_cobrado')::numeric + v_monto + v_cargo
    ),

    'por_ubicacion', (
      select coalesce(jsonb_agg(f.fila order by (f.fila->>'ventas_total')::numeric desc, f.fila->>'ubicacion'), '[]'::jsonb)
        from (
          select coalesce(b.fila, jsonb_build_object(
                   'ubicacion_id', s.ubicacion_id, 'ubicacion', s.ubicacion, 'ventas_total', 0, 'ventas_cantidad', 0,
                   'ticket_promedio', 0, 'contado_total', 0, 'credito_total', 0, 'abonos_total', 0, 'cobros_total', 0,
                   'anuladas_total', 0))
                 || case when s.monto is null then '{}'::jsonb else jsonb_build_object(
                      'abonos_total', coalesce((b.fila->>'abonos_total')::numeric, 0) + s.monto,
                      'cobros_total', coalesce((b.fila->>'cobros_total')::numeric, 0) + s.monto) end as fila
            from (select e as fila from jsonb_array_elements(v_base->'por_ubicacion') e) b
            full join (
              select x->>'ubicacion_id' as ubicacion_id, min(x->>'ubicacion') as ubicacion, sum((x->>'monto')::numeric) as monto
                from jsonb_array_elements(v_lista) x
               group by 1
            ) s on b.fila->>'ubicacion_id' = s.ubicacion_id
        ) f
    ),

    'por_vendedor', (
      select coalesce(jsonb_agg(f.fila order by (f.fila->>'ventas_total')::numeric desc, f.fila->>'vendedor'), '[]'::jsonb)
        from (
          select coalesce(b.fila, jsonb_build_object(
                   'usuario_id', s.usuario_id, 'vendedor', s.vendedor, 'ventas_total', 0, 'ventas_cantidad', 0,
                   'ticket_promedio', 0, 'contado_total', 0, 'credito_total', 0, 'abonos_total', 0))
                 || case when s.monto is null then '{}'::jsonb else jsonb_build_object(
                      'abonos_total', coalesce((b.fila->>'abonos_total')::numeric, 0) + s.monto) end as fila
            from (select e as fila from jsonb_array_elements(v_base->'por_vendedor') e) b
            full join (
              select coalesce(x->>'usuario_id', '') as clave, x->>'usuario_id' as usuario_id, min(x->>'cobrador') as vendedor,
                     sum((x->>'monto')::numeric) as monto
                from jsonb_array_elements(v_lista) x
               group by 1, 2
            ) s on coalesce(b.fila->>'usuario_id', '') = s.clave
        ) f
    ),

    'abonos', (
      select coalesce(jsonb_agg(a.fila order by a.fila->>'fecha', a.fila->>'id'), '[]'::jsonb)
        from (
          select e as fila from jsonb_array_elements(v_base->'abonos') e
          union all
          select x - 'pago_id' - 'usuario_id' - 'ubicacion_id' - 'cargo_aparte' - 'medios' from jsonb_array_elements(v_lista) x
        ) a
    )
  );
end $$;

/*
  El reporte de medios ya suma el dinero de esos pagos (sale de cobros_por_medio).
  Aquí se añade lo que el base mira desde los abonos: los medios de cada abono y, si
  un pago no guardó medios, su importe como «sin registrar».
*/
create or replace function public.reporte_medios_de_pago(p_dia date default null, p_ubicacion uuid default null)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_base  jsonb := public.reporte_medios_de_pago_sin_saldos_iniciales(p_dia, p_ubicacion);
  v_dia   date := coalesce(p_dia, (now() at time zone 'America/Tegucigalpa')::date);
  v_lista jsonb;
  v_sin   jsonb;
  v_monto numeric;
  v_t     jsonb := v_base->'totales';
begin
  v_lista := public.abonos_de_saldos_iniciales_del_dia(
    v_dia::timestamp at time zone 'America/Tegucigalpa', (v_dia + 1)::timestamp at time zone 'America/Tegucigalpa', p_ubicacion);

  if jsonb_array_length(v_lista) = 0 then
    return v_base;
  end if;

  v_sin := jsonb_path_query_array(v_lista, '$[*] ? (@.medios.size() == 0)');
  v_monto := public.sumar_de(v_sin, 'monto');

  return v_base || jsonb_build_object(
    'totales', v_t || jsonb_build_object(
      'total', (v_t->>'total')::numeric + v_monto,
      'sin_registrar', (v_t->>'sin_registrar')::numeric + v_monto,
      'total_cobrado', (v_t->>'total_cobrado')::numeric + v_monto
    ),

    'por_medio', case when v_monto = 0 then v_base->'por_medio' else (
      select coalesce(jsonb_agg(m.fila order by array_position(array['efectivo', 'transferencia', 'tarjeta', 'enlace', 'sin_registrar'], m.fila->>'medio')), '[]'::jsonb)
        from (
          select e || case when e->>'medio' = 'sin_registrar' then jsonb_build_object(
                   'operaciones', (e->>'operaciones')::int + jsonb_array_length(v_sin),
                   'monto', (e->>'monto')::numeric + v_monto,
                   'total_cobrado', (e->>'total_cobrado')::numeric + v_monto) else '{}'::jsonb end as fila
            from jsonb_array_elements(v_base->'por_medio') e
          union all
          select jsonb_build_object('medio', 'sin_registrar', 'operaciones', jsonb_array_length(v_sin), 'monto', v_monto,
                                    'cargo', 0, 'total_cobrado', v_monto, 'orden', 5)
           where not exists (select 1 from jsonb_array_elements(v_base->'por_medio') e where e->>'medio' = 'sin_registrar')
        ) m
    ) end,

    'por_ubicacion', case when v_monto = 0 then v_base->'por_ubicacion' else (
      select coalesce(jsonb_agg(f.fila order by (f.fila->>'total')::numeric desc, f.fila->>'ubicacion'), '[]'::jsonb)
        from (
          select coalesce(b.fila, jsonb_build_object(
                   'ubicacion_id', s.ubicacion_id, 'ubicacion', s.ubicacion, 'efectivo', 0, 'transferencia', 0, 'tarjeta', 0,
                   'enlace', 0, 'sin_registrar', 0, 'total', 0, 'cargo', 0))
                 || case when s.monto is null then '{}'::jsonb else jsonb_build_object(
                      'sin_registrar', coalesce((b.fila->>'sin_registrar')::numeric, 0) + s.monto,
                      'total', coalesce((b.fila->>'total')::numeric, 0) + s.monto) end as fila
            from (select e as fila from jsonb_array_elements(v_base->'por_ubicacion') e) b
            full join (
              select x->>'ubicacion_id' as ubicacion_id, min(x->>'ubicacion') as ubicacion, sum((x->>'monto')::numeric) as monto
                from jsonb_array_elements(v_sin) x
               group by 1
            ) s on b.fila->>'ubicacion_id' = s.ubicacion_id
        ) f
    ) end,

    'por_abono', (v_base->'por_abono') || coalesce((
      select jsonb_object_agg(x->>'id', x->'medios') from jsonb_array_elements(v_lista) x where jsonb_array_length(x->'medios') > 0
    ), '{}'::jsonb)
  );
end $$;

revoke execute on function
  public.reporte_diario(date, uuid),
  public.reporte_medios_de_pago(date, uuid)
from public, anon;

grant execute on function
  public.reporte_diario(date, uuid),
  public.reporte_medios_de_pago(date, uuid)
to authenticated;
