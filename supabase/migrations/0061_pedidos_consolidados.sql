-- Pedidos consolidados: varios envíos, una sola factura del destino.
--
-- Caso: Bodega y Store mandan productos del mismo cliente a Ruta Gira 1, y Ruta Gira 1
-- emite UNA factura. Cada envío sigue siendo un pedido interubicación (PED-) con todo lo
-- suyo: origen, inventario descontado al entregarlo, precios, ISV y cargo congelados,
-- cobros en origen, liquidaciones, cancelación, rechazo y reenvío. Lo nuevo es el
-- agrupador «pedido consolidado» (PCO-000001), que reúne envíos del mismo cliente y el
-- mismo destino, y su factura única.
--
-- Decisiones del propietario (FASE B, 2026-12-13):
--   D3  El destino ve el consolidado completo; un origen ve de los demás envíos solo el
--       número, la fecha, la cantidad de envíos y los orígenes. El administrador conserva
--       sus permisos; el contador, su lectura.
--   D4  El destino puede cerrarlo (no factura); facturar lo cierra para siempre. No se
--       agregan envíos a uno cerrado, facturado o cancelado. No hay reapertura.
--   D5  Contado y crédito se combinan. Todo contado: factura de contado pagada. Con algún
--       envío a crédito: factura a crédito y lo cobrado en cada envío queda como abono (igual
--       que la prima de hoy). El vencimiento lo confirma el destino: se sugiere el más
--       próximo de los acordados y no se acepta uno posterior (no se extiende el crédito).
--       Un envío al contado siempre se cobra completo al entregarlo (LM002): no existe un
--       «contado pendiente» que convertir.
--   D6  Un envío se cancela con cancelar_pedido(), igual que hoy; cancelar todo el
--       consolidado cancela cada envío con ese mismo mecanismo, en una transacción.
--   D7  Un envío por resolver bloquea la facturación. Si se reenvía a otro destino (o se
--       factura en su origen), sale de la membresía activa y conserva la histórica.
--   D8  Cada renglón de la factura conserva su envío (detalle_venta.pedido_id). Si un
--       producto viene de más de un envío, la devolución pide elegir el renglón y se valora
--       a su precio exacto: nunca un promedio. Las ventas normales no cambian.
--   D9  Crean y agregan quienes tienen «pos»; factura una cuenta del destino con «pos» (o
--       el administrador). Todo se valida aquí.
--
-- La unicidad de pedidos_ubicacion.venta_id se sustituye por un disparador de restricción:
-- una factura normal de pedido sigue siendo de UN pedido (ventas.pedido_id), y solo los
-- envíos activos de un mismo consolidado comparten la factura de ese consolidado. Así todo
-- lo que va del pedido a su factura (resumen, bandeja, saldos, obligaciones, liquidaciones,
-- reembolsos) sigue funcionando por envío sin reescribirse.
--
-- Compatibilidad: las versiones anteriores de la aplicación siguen con los pedidos
-- individuales. Lo que no deben hacer con un envío consolidado lo rechaza la base con un
-- mensaje para actualizar: facturarlo solo (PC009) o devolver un producto ambiguo sin
-- indicar el envío (DV007). anular_venta() ya rechaza la factura consolidada como rechaza
-- la de un pedido (AV005 con abonos, AV007 sin ellos); si una anulación que no sea la de su
-- ruta llegara a registrarse, el disparador la detiene con PC009.
--
-- Errores nuevos: PC001 datos inválidos; PC002 no existe; PC003 incompatible; PC004 su
-- estado no lo permite; PC005 clave usada para otra operación; PC006 un envío bloquea la
-- facturación; PC007 vencimiento no válido; PC008 cambió mientras se operaba; PC009
-- actualizar la aplicación. DV007 devolución sin el envío del renglón.
--
-- No modifica filas existentes ni migraciones anteriores. Idempotente.

-- ─────────────────────────────────────────────────────────
-- LAS TABLAS
-- ─────────────────────────────────────────────────────────
create table if not exists public.pedidos_consolidados (
  id                    uuid primary key default gen_random_uuid(),
  empresa_id            uuid not null references public.empresas (id),
  numero                text not null,
  correlativo           bigint not null check (correlativo > 0),
  cliente_id            uuid not null,
  destino_id            uuid not null,
  estado                text not null default 'abierto' check (estado in ('abierto', 'cerrado', 'facturado', 'cancelado')),
  venta_id              uuid,
  creado_por            uuid not null references public.usuarios (id),
  creado_por_nombre     text not null,
  creado_en             timestamptz not null default now(),
  cerrado_por           uuid references public.usuarios (id),
  cerrado_en            timestamptz,
  facturado_por         uuid references public.usuarios (id),
  facturado_por_nombre  text,
  facturado_en          timestamptz,
  cancelado_en          timestamptz,
  clave_idempotencia    text not null check (btrim(clave_idempotencia) <> ''),
  huella                text not null,
  constraint consolidados_cliente_de_la_empresa foreign key (cliente_id, empresa_id) references public.clientes (id, empresa_id),
  constraint consolidados_destino_de_la_empresa foreign key (destino_id, empresa_id) references public.ubicaciones (id, empresa_id),
  constraint consolidados_numero_unico unique (empresa_id, numero),
  constraint consolidados_correlativo_unico unique (empresa_id, correlativo),
  constraint consolidados_clave_unica unique (empresa_id, clave_idempotencia),
  constraint consolidados_venta_unica unique (venta_id),
  constraint consolidados_facturado_con_su_factura
    check ((estado <> 'facturado' or venta_id is not null) and (venta_id is null or estado in ('facturado', 'cancelado'))),
  constraint consolidados_facturacion_completa
    check ((venta_id is null) = (facturado_en is null) and (venta_id is null) = (facturado_por_nombre is null)),
  constraint consolidados_cierre_completo check ((cerrado_en is null) = (cerrado_por is null)),
  constraint consolidados_cancelado_con_fecha check ((estado = 'cancelado') = (cancelado_en is not null))
);

create unique index if not exists consolidados_id_empresa on public.pedidos_consolidados (id, empresa_id);
create index if not exists idx_consolidados_destino_cliente on public.pedidos_consolidados (empresa_id, destino_id, cliente_id, estado);

-- La factura del consolidado es de la misma empresa (ventas no tenía (id, empresa_id) único).
create unique index if not exists ventas_id_empresa on public.ventas (id, empresa_id);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'consolidados_venta_de_la_empresa') then
    alter table public.pedidos_consolidados
      add constraint consolidados_venta_de_la_empresa foreign key (venta_id, empresa_id) references public.ventas (id, empresa_id);
  end if;
end $$;

/*
  Los envíos de cada consolidado. Una fila por envío y consolidado, para siempre: si el
  envío se cancela o se reenvía a otro destino deja de estar activo y la fila queda como
  historia. Un envío está activo en un solo consolidado a la vez.
*/
create table if not exists public.envios_de_consolidado (
  id                   uuid primary key default gen_random_uuid(),
  empresa_id           uuid not null references public.empresas (id),
  consolidado_id       uuid not null,
  pedido_id            uuid not null,
  activo               boolean not null default true,
  agregado_por         uuid not null references public.usuarios (id),
  agregado_por_nombre  text not null,
  agregado_en          timestamptz not null default now(),
  retirado_en          timestamptz,
  motivo_retiro        text check (motivo_retiro in ('cancelado', 'reenviado')),
  constraint envios_del_consolidado foreign key (consolidado_id, empresa_id) references public.pedidos_consolidados (id, empresa_id),
  constraint envios_del_pedido foreign key (pedido_id, empresa_id) references public.pedidos_ubicacion (id, empresa_id),
  constraint envios_sin_duplicados unique (consolidado_id, pedido_id),
  constraint envios_retiro_completo check (activo = (retirado_en is null) and activo = (motivo_retiro is null))
);

create unique index if not exists envios_un_consolidado_activo on public.envios_de_consolidado (pedido_id) where activo;
create index if not exists idx_envios_de_consolidado on public.envios_de_consolidado (consolidado_id);

-- ─────────────────────────────────────────────────────────
-- LAS COLUMNAS NUEVAS
-- ─────────────────────────────────────────────────────────
alter table public.ventas add column if not exists consolidado_id uuid;
alter table public.detalle_venta add column if not exists pedido_id uuid;
alter table public.devolucion_venta_detalle add column if not exists pedido_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ventas_consolidado_unico') then
    alter table public.ventas add constraint ventas_consolidado_unico unique (consolidado_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ventas_consolidado_de_la_empresa') then
    alter table public.ventas add constraint ventas_consolidado_de_la_empresa
      foreign key (consolidado_id, empresa_id) references public.pedidos_consolidados (id, empresa_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ventas_de_un_pedido_o_de_un_consolidado') then
    alter table public.ventas add constraint ventas_de_un_pedido_o_de_un_consolidado
      check (pedido_id is null or consolidado_id is null);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'detalle_venta_del_envio') then
    alter table public.detalle_venta add constraint detalle_venta_del_envio
      foreign key (pedido_id, empresa_id) references public.pedidos_ubicacion (id, empresa_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'devolucion_detalle_del_envio') then
    alter table public.devolucion_venta_detalle add constraint devolucion_detalle_del_envio
      foreign key (pedido_id, empresa_id) references public.pedidos_ubicacion (id, empresa_id);
  end if;
end $$;

create index if not exists idx_detalle_venta_pedido on public.detalle_venta (pedido_id) where pedido_id is not null;

/*
  La unicidad de pedidos_ubicacion.venta_id (0045) se sustituye por el disparador de
  abajo, que conserva la protección: sin consolidado, una factura sigue siendo de un solo
  pedido. El índice no único mantiene la búsqueda del pedido por su factura.
*/
alter table public.pedidos_ubicacion drop constraint if exists pedidos_ubicacion_venta_id_key;
create index if not exists idx_pedidos_venta on public.pedidos_ubicacion (venta_id) where venta_id is not null;

-- ─────────────────────────────────────────────────────────
-- LOS GUARDIANES
-- ─────────────────────────────────────────────────────────
/*
  Quién puede tener una factura:
  - una factura sin consolidado: solo su pedido (ventas.pedido_id), como siempre;
  - la factura de un consolidado: solo los envíos activos de ese consolidado.
  Además, un envío activo de un consolidado no se factura solo: así una versión anterior
  de la aplicación (facturar_pedido) no puede sacarlo de su consolidado.
*/
create or replace function public.factura_del_pedido_valida()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_venta public.ventas;
  v_pco   text;
begin
  if new.venta_id is null or (tg_op = 'UPDATE' and new.venta_id is not distinct from old.venta_id) then
    return null;
  end if;

  select v.* into v_venta from public.ventas v where v.id = new.venta_id;

  if v_venta.consolidado_id is null then
    if v_venta.pedido_id is distinct from new.id then
      raise exception 'Una factura de pedido es de un solo pedido' using errcode = '23505';
    end if;

    select c.numero into v_pco
      from public.envios_de_consolidado e
      join public.pedidos_consolidados c on c.id = e.consolidado_id
     where e.pedido_id = new.id and e.activo;

    if v_pco is not null then
      raise exception 'El envío % es parte del pedido consolidado %: actualiza la aplicación y factúralo desde el consolidado', new.numero, v_pco
        using errcode = 'PC009';
    end if;
  elsif not exists (
    select 1 from public.envios_de_consolidado e
     where e.pedido_id = new.id and e.consolidado_id = v_venta.consolidado_id and e.activo
  ) then
    raise exception 'Solo los envíos del mismo pedido consolidado comparten su factura' using errcode = '23505';
  end if;

  return null;
end $$;

revoke execute on function public.factura_del_pedido_valida() from public, anon, authenticated;

drop trigger if exists pedidos_factura_valida on public.pedidos_ubicacion;
create constraint trigger pedidos_factura_valida
  after insert or update of venta_id on public.pedidos_ubicacion
  for each row execute function public.factura_del_pedido_valida();

/* El consolidado solo avanza, y solo por estos caminos. */
create or replace function public.consolidado_solo_avanza()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_cambia text[];
begin
  if tg_op = 'DELETE' then
    raise exception 'Un pedido consolidado no se borra' using errcode = '42501';
  end if;

  select t.columnas into v_cambia
    from (values
      ('abierto', 'cerrado', true, array['estado', 'cerrado_por', 'cerrado_en']),
      ('abierto', 'facturado', new.venta_id is not null, array['estado', 'venta_id', 'facturado_por', 'facturado_por_nombre', 'facturado_en', 'cerrado_por', 'cerrado_en']),
      ('cerrado', 'facturado', new.venta_id is not null, array['estado', 'venta_id', 'facturado_por', 'facturado_por_nombre', 'facturado_en']),
      ('abierto', 'cancelado', not exists (select 1 from public.envios_de_consolidado e where e.consolidado_id = old.id and e.activo), array['estado', 'cancelado_en']),
      ('cerrado', 'cancelado', not exists (select 1 from public.envios_de_consolidado e where e.consolidado_id = old.id and e.activo), array['estado', 'cancelado_en']),
      ('facturado', 'cancelado', exists (select 1 from public.ventas v where v.id = old.venta_id and v.estado = 'anulada'), array['estado', 'cancelado_en'])
    ) as t (de, a, vale, columnas)
   where t.de = old.estado and t.a = new.estado and t.vale;

  if v_cambia is null then
    raise exception '%', case old.estado
        when 'abierto' then 'Un pedido consolidado abierto solo se cierra, se factura o se cancela con todos sus envíos'
        when 'cerrado' then 'Un pedido consolidado cerrado solo se factura o se cancela con todos sus envíos: no se reabre'
        when 'facturado' then 'Un pedido consolidado facturado solo se cancela con la anulación de su factura'
        else 'Un pedido consolidado ' || old.estado || ' ya no cambia'
      end
      using errcode = '42501';
  end if;

  if (to_jsonb(new) - v_cambia) <> (to_jsonb(old) - v_cambia) then
    raise exception 'Los datos de un pedido consolidado no se modifican' using errcode = '42501';
  end if;

  return new;
end $$;

revoke execute on function public.consolidado_solo_avanza() from public, anon, authenticated;

drop trigger if exists consolidados_solo_avanzan on public.pedidos_consolidados;
create trigger consolidados_solo_avanzan
  before update or delete on public.pedidos_consolidados
  for each row execute function public.consolidado_solo_avanza();

/* Un envío entra una vez y solo puede dejar de estar activo. */
create or replace function public.envio_de_consolidado_solo_se_retira()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'La historia de un pedido consolidado no se borra' using errcode = '42501';
  end if;

  if not (old.activo and not new.activo)
     or (to_jsonb(new) - array['activo', 'retirado_en', 'motivo_retiro']) <> (to_jsonb(old) - array['activo', 'retirado_en', 'motivo_retiro']) then
    raise exception 'Un envío solo puede salir de su pedido consolidado' using errcode = '42501';
  end if;

  return new;
end $$;

revoke execute on function public.envio_de_consolidado_solo_se_retira() from public, anon, authenticated;

drop trigger if exists envios_de_consolidado_solo_se_retiran on public.envios_de_consolidado;
create trigger envios_de_consolidado_solo_se_retiran
  before update or delete on public.envios_de_consolidado
  for each row execute function public.envio_de_consolidado_solo_se_retira();

do $$
declare
  v_tabla text;
begin
  foreach v_tabla in array array['pedidos_consolidados', 'envios_de_consolidado'] loop
    execute format('drop trigger if exists %1$s_sin_vaciar on public.%1$I', v_tabla);
    execute format('create trigger %1$s_sin_vaciar before truncate on public.%1$I
                    for each statement execute function public.registro_de_pedido_inmutable()', v_tabla);
    -- El contador solo lee (0036): como en cada tabla de public.
    execute format('drop trigger if exists impedir_escritura_del_contador on public.%I', v_tabla);
    execute format('create trigger impedir_escritura_del_contador before insert or update or delete or truncate on public.%I
                    for each statement execute function public.impedir_escritura_del_contador()', v_tabla);
  end loop;
end $$;

/*
  D6 y D7: cuando un envío se cancela (desde pendiente o por resolver) o cambia de destino,
  sale de la membresía activa; la fila queda como historia. Si su consolidado se queda sin
  envíos activos antes de facturarse, se cancela: ya no hay nada que facturar.
  Bloqueos: el pedido ya está tomado por quien lo cambia; después, el consolidado.
*/
create or replace function public.envio_sale_del_consolidado()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_motivo text;
  v_envio  public.envios_de_consolidado;
begin
  if new.estado = 'cancelado' and old.estado in ('pendiente', 'por_resolver') then
    v_motivo := 'cancelado';
  elsif new.destino_id is distinct from old.destino_id then
    v_motivo := 'reenviado';
  else
    return null;
  end if;

  select e.* into v_envio from public.envios_de_consolidado e where e.pedido_id = new.id and e.activo;

  if v_envio.id is null then
    return null;
  end if;

  perform 1 from public.pedidos_consolidados c where c.id = v_envio.consolidado_id for update;

  update public.envios_de_consolidado
     set activo = false, retirado_en = now(), motivo_retiro = v_motivo
   where id = v_envio.id;

  update public.pedidos_consolidados c
     set estado = 'cancelado', cancelado_en = now()
   where c.id = v_envio.consolidado_id
     and c.estado in ('abierto', 'cerrado')
     and not exists (select 1 from public.envios_de_consolidado e where e.consolidado_id = c.id and e.activo);

  return null;
end $$;

revoke execute on function public.envio_sale_del_consolidado() from public, anon, authenticated;

drop trigger if exists pedidos_salen_del_consolidado on public.pedidos_ubicacion;
create trigger pedidos_salen_del_consolidado
  after update of estado, destino_id on public.pedidos_ubicacion
  for each row execute function public.envio_sale_del_consolidado();

/*
  La factura de un consolidado se anula solo con anular_factura_de_consolidado(), que
  cancela cada envío (tratamiento «pedido»). «Anular venta» de una versión anterior no la
  toca; anular_factura_de_pedido() ya la rechaza porque no tiene pedido_id (AV002).
*/
create or replace function public.anulacion_de_consolidado_por_su_ruta()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.tratamiento_dinero is distinct from 'pedido'
     and exists (select 1 from public.ventas v where v.id = new.venta_id and v.consolidado_id is not null) then
    raise exception 'Esta factura es de un pedido consolidado: actualiza la aplicación y anúlala desde el consolidado'
      using errcode = 'PC009';
  end if;

  return new;
end $$;

revoke execute on function public.anulacion_de_consolidado_por_su_ruta() from public, anon, authenticated;

drop trigger if exists anulacion_de_consolidado_por_su_ruta on public.anulaciones_venta;
create trigger anulacion_de_consolidado_por_su_ruta
  before insert on public.anulaciones_venta
  for each row execute function public.anulacion_de_consolidado_por_su_ruta();

/*
  La venta de un consolidado se trata como la de un pedido: el cliente ya se validó contra
  la cartera del destino al entregar cada envío (PI004). Lo demás, igual que en la 0059.
*/
create or replace function public.venta_con_cliente_de_cartera()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.usuario_nombre := (select u.nombre from public.usuarios u where u.id = new.usuario_id);

  if auth.uid() is null or new.cliente_id is null or new.ubicacion_id is null or new.pedido_id is not null
     or new.consolidado_id is not null
     or public.cliente_asociado(new.cliente_id, new.ubicacion_id) then
    return new;
  end if;

  if coalesce(public.usuario_es_admin(), false) then
    perform public.asociar_a_cartera(new.empresa_id, new.cliente_id, new.ubicacion_id, 'venta_admin', public.usuario_actual());

    insert into public.cambios_de_cartera (empresa_id, cliente_id, ubicacion_id, accion, usuario_id, motivo)
    values (new.empresa_id, new.cliente_id, new.ubicacion_id, 'asociacion', public.usuario_actual(), 'Venta del administrador');

    return new;
  end if;

  raise exception 'El cliente no pertenece a la cartera de esta ubicación' using errcode = 'LV004';
end $$;

-- ─────────────────────────────────────────────────────────
-- LA LECTURA (RLS)
-- ─────────────────────────────────────────────────────────
/*
  D3: la fila completa la ven el administrador, el contador con historial y el destino.
  Un origen ve lo suyo por las funciones de abajo, que le muestran de los demás envíos
  solo número, fecha, cantidad y orígenes. Nadie escribe directamente: todo pasa por las
  funciones.
*/
create or replace function public.consolidado_visible(p_empresa uuid, p_destino uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    p_empresa = public.empresa_del_usuario()
    and (
      public.usuario_es_admin()
      or public.ubicacion_del_usuario() = p_destino
      or (public.usuario_es_contador() and public.usuario_tiene_permiso('sales-history'))
    ),
    false
  )
$$;

revoke execute on function public.consolidado_visible(uuid, uuid) from public, anon;
grant execute on function public.consolidado_visible(uuid, uuid) to authenticated;

alter table public.pedidos_consolidados enable row level security;
alter table public.envios_de_consolidado enable row level security;

drop policy if exists consolidados_lectura on public.pedidos_consolidados;
create policy consolidados_lectura on public.pedidos_consolidados
  for select to authenticated
  using (public.consolidado_visible(empresa_id, destino_id));

drop policy if exists envios_de_consolidado_lectura on public.envios_de_consolidado;
create policy envios_de_consolidado_lectura on public.envios_de_consolidado
  for select to authenticated
  using (
    empresa_id = (select public.empresa_del_usuario())
    and exists (select 1 from public.pedidos_consolidados c where c.id = envios_de_consolidado.consolidado_id)
  );

revoke all on public.pedidos_consolidados, public.envios_de_consolidado from public, anon, authenticated;
grant select on public.pedidos_consolidados, public.envios_de_consolidado to authenticated;

-- ─────────────────────────────────────────────────────────
-- LAS PIEZAS COMUNES
-- ─────────────────────────────────────────────────────────
/* El usuario que opera: activo, sin cambio de contraseña pendiente, no contador y con «pos». */
create or replace function public.usuario_de_consolidados(p_accion text)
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
   where u.auth_id = auth.uid() and u.activo and not u.debe_cambiar_contrasena
   limit 1;

  if v_usuario.id is null then
    raise exception 'Inicia sesión con un usuario activo para %', p_accion using errcode = '42501';
  end if;

  if v_usuario.rol = 'contador' or not public.usuario_tiene_permiso('pos') then
    raise exception 'No tienes permiso para %', p_accion using errcode = '42501';
  end if;

  return v_usuario;
end $$;

revoke execute on function public.usuario_de_consolidados(text) from public, anon, authenticated;

/*
  ¿Puede este envío estar en este consolidado? Mismo cliente y destino, el envío
  pendiente y el ISV igual al de los envíos que ya tiene (tasas distintas no caben en una
  misma factura). Devuelve el motivo, o null si cabe.
*/
create or replace function public.motivo_de_incompatibilidad(p_pedido public.pedidos_ubicacion, p_consolidado public.pedidos_consolidados)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_pedido.empresa_id <> p_consolidado.empresa_id then 'El pedido consolidado no existe en tu empresa'
    when p_pedido.estado <> 'pendiente' then 'El envío ' || p_pedido.numero || ' está ' || replace(p_pedido.estado, '_', ' ') || ': solo se agregan envíos pendientes'
    when p_pedido.cliente_id <> p_consolidado.cliente_id then 'El pedido consolidado ' || p_consolidado.numero || ' es de otro cliente'
    when p_pedido.destino_id <> p_consolidado.destino_id then 'El pedido consolidado ' || p_consolidado.numero || ' se factura en otra ubicación'
    when exists (
      select 1 from public.envios_de_consolidado e join public.pedidos_ubicacion p on p.id = e.pedido_id
       where e.consolidado_id = p_consolidado.id and e.activo and p.id <> p_pedido.id and p.tasa_isv <> p_pedido.tasa_isv
    ) then 'El pedido consolidado ' || p_consolidado.numero || ' lleva otro ISV: no se combinan envíos con ISV y sin ISV en una factura'
  end
$$;

revoke execute on function public.motivo_de_incompatibilidad(public.pedidos_ubicacion, public.pedidos_consolidados) from public, anon, authenticated;

/* Un envío más en su consolidado, con quién y cuándo. El consolidado ya está bloqueado. */
create or replace function public.agregar_envio(p_consolidado public.pedidos_consolidados, p_pedido uuid, p_usuario public.usuarios)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pedido public.pedidos_ubicacion;
  v_motivo text;
  v_otro   text;
begin
  select p.* into v_pedido from public.pedidos_ubicacion p where p.id = p_pedido;

  if p_consolidado.estado <> 'abierto' then
    raise exception 'El pedido consolidado % está %: ya no admite envíos. Elige otro o crea uno nuevo', p_consolidado.numero, p_consolidado.estado
      using errcode = 'PC004';
  end if;

  select c.numero into v_otro
    from public.envios_de_consolidado e join public.pedidos_consolidados c on c.id = e.consolidado_id
   where e.pedido_id = p_pedido and e.activo;

  if v_otro is not null then
    raise exception 'El envío % ya es parte del pedido consolidado %', v_pedido.numero, v_otro using errcode = 'PC003';
  end if;

  v_motivo := public.motivo_de_incompatibilidad(v_pedido, p_consolidado);

  if v_motivo is not null then
    raise exception '%', v_motivo using errcode = 'PC003';
  end if;

  insert into public.envios_de_consolidado (empresa_id, consolidado_id, pedido_id, agregado_por, agregado_por_nombre)
  values (p_consolidado.empresa_id, p_consolidado.id, p_pedido, p_usuario.id, p_usuario.nombre);
end $$;

revoke execute on function public.agregar_envio(public.pedidos_consolidados, uuid, public.usuarios) from public, anon, authenticated;

/* Un consolidado nuevo para este cliente y destino, con su número PCO- correlativo. */
create or replace function public.crear_consolidado(p_pedido public.pedidos_ubicacion, p_usuario public.usuarios, p_clave text, p_huella text)
returns public.pedidos_consolidados
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_correlativo bigint;
  v_nuevo       public.pedidos_consolidados;
begin
  perform pg_advisory_xact_lock(hashtextextended('consolidado-correlativo|' || p_pedido.empresa_id::text, 0));

  select coalesce(max(c.correlativo), 0) + 1 into v_correlativo
    from public.pedidos_consolidados c where c.empresa_id = p_pedido.empresa_id;

  insert into public.pedidos_consolidados (
    empresa_id, numero, correlativo, cliente_id, destino_id, creado_por, creado_por_nombre, clave_idempotencia, huella
  ) values (
    p_pedido.empresa_id, 'PCO-' || lpad(v_correlativo::text, 6, '0'), v_correlativo, p_pedido.cliente_id, p_pedido.destino_id,
    p_usuario.id, p_usuario.nombre, p_clave, p_huella
  )
  returning * into v_nuevo;

  return v_nuevo;
end $$;

revoke execute on function public.crear_consolidado(public.pedidos_ubicacion, public.usuarios, text, text) from public, anon, authenticated;

/* El consolidado activo de un envío (o null), para los resúmenes. */
create or replace function public.consolidado_del_envio(p_pedido uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('consolidado_id', c.id, 'consolidado', c.numero, 'estado_consolidado', c.estado, 'en_consolidado', e.activo)
    from public.envios_de_consolidado e join public.pedidos_consolidados c on c.id = e.consolidado_id
   where e.pedido_id = p_pedido
   order by e.activo desc, e.agregado_en desc
   limit 1
$$;

revoke execute on function public.consolidado_del_envio(uuid) from public, anon, authenticated;

