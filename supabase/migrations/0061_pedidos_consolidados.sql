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

-- ─────────────────────────────────────────────────────────
-- AL ENVIAR: ¿A QUÉ PEDIDO SE AGREGA?
-- ─────────────────────────────────────────────────────────
/*
  Para el selector del POS: los pedidos consolidados abiertos del cliente en ese destino y
  los envíos individuales pendientes que todavía no están en ninguno. Solo número, fecha,
  cantidad de envíos, orígenes y si llevan ISV (D3): ni importes ni productos.
  Mismas validaciones que clientes_para_pedido() (0060) y el cliente en la cartera activa
  del destino.
*/
create or replace function public.consolidados_abiertos(p_destino uuid, p_cliente uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_empresa uuid := public.empresa_para_pedido_a(p_destino);
begin
  if not public.cliente_asociado(p_cliente, p_destino) then
    raise exception 'El cliente no pertenece a la cartera de la ubicación que factura el pedido' using errcode = 'PI004';
  end if;

  return jsonb_build_object(
    'consolidados', coalesce((
      select jsonb_agg(jsonb_build_object(
               'consolidado_id', c.id, 'numero', c.numero, 'creado_en', c.creado_en,
               'envios', (select count(*) from public.envios_de_consolidado e where e.consolidado_id = c.id and e.activo),
               'origenes', (select jsonb_agg(distinct o.nombre) from public.envios_de_consolidado e
                              join public.pedidos_ubicacion p on p.id = e.pedido_id
                              join public.ubicaciones o on o.id = p.origen_id
                             where e.consolidado_id = c.id and e.activo),
               'con_isv', (select bool_or(p.tasa_isv > 0) from public.envios_de_consolidado e
                             join public.pedidos_ubicacion p on p.id = e.pedido_id
                            where e.consolidado_id = c.id and e.activo))
             order by c.creado_en desc)
        from public.pedidos_consolidados c
       where c.empresa_id = v_empresa and c.destino_id = p_destino and c.cliente_id = p_cliente and c.estado = 'abierto'
    ), '[]'::jsonb),
    'pedidos', coalesce((
      select jsonb_agg(jsonb_build_object(
               'pedido_id', p.id, 'numero', p.numero, 'entregado_en', p.entregado_en, 'origen', o.nombre, 'con_isv', p.tasa_isv > 0)
             order by p.entregado_en desc)
        from public.pedidos_ubicacion p
        join public.ubicaciones o on o.id = p.origen_id
       where p.empresa_id = v_empresa and p.destino_id = p_destino and p.cliente_id = p_cliente and p.estado = 'pendiente'
         and not exists (select 1 from public.envios_de_consolidado e where e.pedido_id = p.id and e.activo)
    ), '[]'::jsonb)
  );
end $$;

revoke execute on function public.consolidados_abiertos(uuid, uuid) from public, anon;
grant execute on function public.consolidados_abiertos(uuid, uuid) to authenticated;

/*
  Entrega un envío (entregar_pedido de siempre: inventario, precios, cobros y número PED-)
  y, en la misma transacción, lo agrega a un pedido existente:
  - p_consolidado: un consolidado abierto del mismo cliente y destino;
  - p_pedido_base: un envío individual pendiente; se crea el consolidado con los dos.
  Exactamente uno de los dos. Sin ninguno, se usa entregar_pedido() como siempre.
  Si algo falla, no queda nada: ni el envío, ni el inventario descontado, ni el cobro.
  La misma clave devuelve lo mismo; con otro destino para el envío, PC005.
*/
create or replace function public.entregar_envio(
  p_destino            uuid,
  p_cliente_id         uuid,
  p_items              jsonb,
  p_forma_pago         text,
  p_cobros             jsonb default '[]'::jsonb,
  p_con_isv            boolean default true,
  p_fecha_vencimiento  date default null,
  p_rtn_comprador      text default null,
  p_nota               text default '',
  p_clave_idempotencia text default null,
  p_consolidado        uuid default null,
  p_pedido_base        uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_usuario     public.usuarios := public.usuario_de_consolidados('entregar pedidos');
  v_resumen     jsonb;
  v_pedido      public.pedidos_ubicacion;
  v_base        public.pedidos_ubicacion;
  v_consolidado public.pedidos_consolidados;
  v_huella      text;
begin
  perform public.exigir_clave(p_clave_idempotencia);

  if num_nonnulls(p_consolidado, p_pedido_base) <> 1 then
    raise exception 'Elige el pedido al que se agrega el envío' using errcode = 'PC001';
  end if;

  v_huella := concat_ws('|', 'consolidar', coalesce(p_consolidado::text, '-'), coalesce(p_pedido_base::text, '-'));

  v_resumen := public.entregar_pedido(
    p_destino, p_cliente_id, p_items, p_forma_pago, p_cobros, p_con_isv,
    p_fecha_vencimiento, p_rtn_comprador, p_nota, p_clave_idempotencia
  );

  select p.* into v_pedido from public.pedidos_ubicacion p where p.id = (v_resumen->>'pedido_id')::uuid;

  -- ¿Repetido? Debe estar ya donde se pidió.
  if (v_resumen->>'repetido')::boolean then
    select c.* into v_consolidado
      from public.envios_de_consolidado e join public.pedidos_consolidados c on c.id = e.consolidado_id
     where e.pedido_id = v_pedido.id
     order by e.agregado_en
     limit 1;

    if v_consolidado.id is null
       or (p_consolidado is not null and v_consolidado.id <> p_consolidado)
       or (p_pedido_base is not null and not exists (
             select 1 from public.envios_de_consolidado e where e.consolidado_id = v_consolidado.id and e.pedido_id = p_pedido_base)) then
      raise exception 'La clave % ya se usó para otro envío', p_clave_idempotencia using errcode = 'PC005';
    end if;

    return v_resumen || public.consolidado_del_envio(v_pedido.id) || jsonb_build_object('repetido', true);
  end if;

  if p_pedido_base is not null then
    -- El envío individual que se convierte en consolidado: primero los pedidos, después el consolidado.
    select p.* into v_base
      from public.pedidos_ubicacion p
     where p.id = p_pedido_base and p.empresa_id = v_usuario.empresa_id
       for update;

    if v_base.id is null then
      raise exception 'El pedido al que agregas el envío no existe en tu empresa' using errcode = 'PC002';
    end if;

    if exists (select 1 from public.envios_de_consolidado e where e.pedido_id = v_base.id and e.activo) then
      raise exception 'El envío % ya es parte de un pedido consolidado: actualiza la lista y elígelo', v_base.numero using errcode = 'PC008';
    end if;

    v_consolidado := public.crear_consolidado(v_base, v_usuario, p_clave_idempotencia || '|consolidado', v_huella);
    perform public.agregar_envio(v_consolidado, v_base.id, v_usuario);
  else
    select c.* into v_consolidado
      from public.pedidos_consolidados c
     where c.id = p_consolidado and c.empresa_id = v_usuario.empresa_id
       for update;

    if v_consolidado.id is null then
      raise exception 'El pedido consolidado no existe en tu empresa' using errcode = 'PC002';
    end if;
  end if;

  perform public.agregar_envio(v_consolidado, v_pedido.id, v_usuario);

  return v_resumen || public.consolidado_del_envio(v_pedido.id) || jsonb_build_object('repetido', false);
end $$;

revoke execute on function public.entregar_envio(uuid, uuid, jsonb, text, jsonb, boolean, date, text, text, text, uuid, uuid) from public, anon;
grant execute on function public.entregar_envio(uuid, uuid, jsonb, text, jsonb, boolean, date, text, text, text, uuid, uuid) to authenticated;

/*
  Agrega a un consolidado abierto (o junta con otro envío individual) un envío que ya se
  entregó y sigue pendiente. No lo vuelve a entregar: no toca inventario, precios ni
  cobros. Lo hace quien tiene «pos» en el origen o el destino de ese envío, o el
  administrador.
*/
create or replace function public.incorporar_pedido_a_consolidado(
  p_pedido             uuid,
  p_consolidado        uuid default null,
  p_pedido_base        uuid default null,
  p_clave_idempotencia text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_usuario     public.usuarios := public.usuario_de_consolidados('agregar envíos a un pedido consolidado');
  v_pedido      public.pedidos_ubicacion;
  v_base        public.pedidos_ubicacion;
  v_consolidado public.pedidos_consolidados;
  v_huella      text;
  v_primero     uuid;
  v_segundo     uuid;
begin
  perform public.exigir_clave(p_clave_idempotencia);

  if num_nonnulls(p_consolidado, p_pedido_base) <> 1 or p_pedido is null or p_pedido = p_pedido_base then
    raise exception 'Elige el pedido al que se agrega el envío' using errcode = 'PC001';
  end if;

  v_huella := concat_ws('|', 'incorporar', p_pedido::text, coalesce(p_consolidado::text, '-'), coalesce(p_pedido_base::text, '-'));

  -- La misma clave: lo mismo, o PC005.
  select c.* into v_consolidado
    from public.pedidos_consolidados c
   where c.empresa_id = v_usuario.empresa_id and c.clave_idempotencia = p_clave_idempotencia || '|consolidado';

  if v_consolidado.id is not null then
    if v_consolidado.huella <> v_huella then
      raise exception 'La clave % ya se usó para otra operación', p_clave_idempotencia using errcode = 'PC005';
    end if;
    return public.resumen_de_pedido(p_pedido) || public.consolidado_del_envio(p_pedido) || jsonb_build_object('repetido', true);
  end if;

  if p_consolidado is not null and exists (
    select 1 from public.envios_de_consolidado e
     where e.pedido_id = p_pedido and e.consolidado_id = p_consolidado and e.empresa_id = v_usuario.empresa_id
  ) then
    return public.resumen_de_pedido(p_pedido) || public.consolidado_del_envio(p_pedido) || jsonb_build_object('repetido', true);
  end if;

  -- Los pedidos primero, en orden de id; después el consolidado.
  v_primero := least(p_pedido, coalesce(p_pedido_base, p_pedido));
  v_segundo := greatest(p_pedido, coalesce(p_pedido_base, p_pedido));
  perform 1 from public.pedidos_ubicacion p where p.id in (v_primero, v_segundo) and p.empresa_id = v_usuario.empresa_id
   order by p.id for update;

  select p.* into v_pedido from public.pedidos_ubicacion p where p.id = p_pedido and p.empresa_id = v_usuario.empresa_id;

  if v_pedido.id is null then
    raise exception 'El pedido no existe en tu empresa' using errcode = 'PI008';
  end if;

  if v_usuario.rol <> 'admin' and v_usuario.ubicacion_id is distinct from v_pedido.origen_id
     and v_usuario.ubicacion_id is distinct from v_pedido.destino_id then
    raise exception 'Solo el origen o el destino del envío lo agregan a un pedido consolidado' using errcode = '42501';
  end if;

  if p_pedido_base is not null then
    select p.* into v_base from public.pedidos_ubicacion p where p.id = p_pedido_base and p.empresa_id = v_usuario.empresa_id;

    if v_base.id is null then
      raise exception 'El pedido al que agregas el envío no existe en tu empresa' using errcode = 'PC002';
    end if;

    if exists (select 1 from public.envios_de_consolidado e where e.pedido_id = v_base.id and e.activo) then
      raise exception 'El envío % ya es parte de un pedido consolidado: actualiza la lista y elígelo', v_base.numero using errcode = 'PC008';
    end if;

    v_consolidado := public.crear_consolidado(v_base, v_usuario, p_clave_idempotencia || '|consolidado', v_huella);
    perform public.agregar_envio(v_consolidado, v_base.id, v_usuario);
  else
    select c.* into v_consolidado
      from public.pedidos_consolidados c
     where c.id = p_consolidado and c.empresa_id = v_usuario.empresa_id
       for update;

    if v_consolidado.id is null then
      raise exception 'El pedido consolidado no existe en tu empresa' using errcode = 'PC002';
    end if;
  end if;

  perform public.agregar_envio(v_consolidado, v_pedido.id, v_usuario);

  return public.resumen_de_pedido(p_pedido) || public.consolidado_del_envio(p_pedido) || jsonb_build_object('repetido', false);
end $$;

revoke execute on function public.incorporar_pedido_a_consolidado(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.incorporar_pedido_a_consolidado(uuid, uuid, uuid, text) to authenticated;

-- ─────────────────────────────────────────────────────────
-- LO QUE SE VE DE UN CONSOLIDADO
-- ─────────────────────────────────────────────────────────
/*
  Los importes de los envíos activos y lo que saldría al facturar: forma de pago, total,
  cobrado, saldo, vencimiento sugerido y lo que bloquea la facturación.
*/
create or replace function public.cuentas_de_consolidado(p_consolidado uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'envios', count(*),
    'subtotal', coalesce(sum(p.subtotal), 0),
    'isv', coalesce(sum(p.isv), 0),
    'total', coalesce(sum(p.total), 0),
    'cobrado', coalesce(sum(p.cobrado), 0),
    'saldo', coalesce(sum(p.total - p.cobrado), 0),
    'cargo', coalesce(sum(p.cargo_por_medio), 0),
    'forma_pago', case when bool_or(p.forma_pago = 'credito') then 'credito' else 'contado' end,
    'vencimiento_sugerido', min(p.fecha_vencimiento) filter (where p.forma_pago = 'credito'),
    'tasas_isv', coalesce(jsonb_agg(distinct p.tasa_isv) filter (where p.id is not null), '[]'::jsonb),
    'bloqueos', coalesce(jsonb_agg(jsonb_build_object('pedido_id', p.id, 'numero', p.numero, 'estado', p.estado))
                          filter (where p.estado <> 'pendiente' and p.estado <> 'facturado'), '[]'::jsonb),
    'origenes', coalesce(jsonb_agg(distinct o.nombre) filter (where o.id is not null), '[]'::jsonb)
  )
    from public.envios_de_consolidado e
    join public.pedidos_ubicacion p on p.id = e.pedido_id
    join public.ubicaciones o on o.id = p.origen_id
   where e.consolidado_id = p_consolidado and e.activo
$$;

revoke execute on function public.cuentas_de_consolidado(uuid) from public, anon, authenticated;

/*
  D3. El destino, el administrador y el contador con historial ven todo: cabecera,
  cuentas, cada envío con sus productos e importes, la historia y la factura. Un origen
  que tiene envíos en él ve la cabecera (número, estado, fecha, cantidad de envíos,
  orígenes) y solo sus propios envíos.
*/
create or replace function public.detalle_de_consolidado(p_consolidado uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_c        public.pedidos_consolidados;
  v_completo boolean;
  v_aqui     uuid := public.ubicacion_del_usuario();
  v_cuentas  jsonb;
  v_puede    boolean;
begin
  select c.* into v_c from public.pedidos_consolidados c where c.id = p_consolidado and c.empresa_id = public.empresa_del_usuario();

  v_completo := v_c.id is not null and public.consolidado_visible(v_c.empresa_id, v_c.destino_id);

  if v_c.id is null or not (v_completo or exists (
    select 1 from public.envios_de_consolidado e join public.pedidos_ubicacion p on p.id = e.pedido_id
     where e.consolidado_id = v_c.id and p.origen_id = v_aqui
  )) then
    raise exception 'El pedido consolidado no existe en tu empresa' using errcode = 'PC002';
  end if;

  v_cuentas := public.cuentas_de_consolidado(v_c.id);
  v_puede := not coalesce(public.usuario_es_contador(), false) and public.usuario_tiene_permiso('pos')
             and (coalesce(public.usuario_es_admin(), false) or v_aqui = v_c.destino_id);

  return jsonb_build_object(
    'consolidado_id', v_c.id,
    'numero', v_c.numero,
    'estado', v_c.estado,
    'creado_en', v_c.creado_en,
    'creado_por', v_c.creado_por_nombre,
    'envios', (v_cuentas->>'envios')::int,
    'origenes', v_cuentas->'origenes',
    'completo', v_completo,
    'lista', coalesce((
      select jsonb_agg(
               public.resumen_de_pedido(p.id)
               || jsonb_build_object('activo', e.activo, 'motivo_retiro', e.motivo_retiro, 'agregado_en', e.agregado_en,
                                     'agregado_por', e.agregado_por_nombre, 'retirado_en', e.retirado_en,
                                     'tasa_cargo', p.tasa_cargo, 'fecha_vencimiento', p.fecha_vencimiento,
                                     'productos', (select jsonb_agg(jsonb_build_object(
                                                            'producto_id', d.producto_id, 'nombre', d.nombre, 'codigo', d.codigo,
                                                            'cantidad', d.cantidad, 'precio', d.precio, 'subtotal', d.subtotal)
                                                          order by d.nombre)
                                                     from public.pedido_detalle d where d.pedido_id = p.id))
               order by e.activo desc, o.nombre, p.correlativo)
        from public.envios_de_consolidado e
        join public.pedidos_ubicacion p on p.id = e.pedido_id
        join public.ubicaciones o on o.id = p.origen_id
       where e.consolidado_id = v_c.id and (v_completo or p.origen_id = v_aqui)
    ), '[]'::jsonb)
  ) || case when not v_completo then '{}'::jsonb else jsonb_build_object(
    'cliente_id', v_c.cliente_id,
    'nombre_cliente', (select c.nombre from public.clientes c where c.id = v_c.cliente_id),
    'destino_id', v_c.destino_id,
    'destino', (select u.nombre from public.ubicaciones u where u.id = v_c.destino_id),
    'cerrado_en', v_c.cerrado_en,
    'facturado_en', v_c.facturado_en,
    'facturado_por', v_c.facturado_por_nombre,
    'cancelado_en', v_c.cancelado_en,
    'cuentas', v_cuentas,
    'venta_id', v_c.venta_id,
    'numero_factura', (select v.numero_factura from public.ventas v where v.id = v_c.venta_id),
    'estado_factura', (select v.estado from public.ventas v where v.id = v_c.venta_id),
    'dinero', case when v_c.venta_id is not null then public.dinero_de_la_venta(v_c.venta_id) end,
    'puede_cerrar', v_puede and v_c.estado = 'abierto',
    'puede_facturar', v_puede and v_c.estado in ('abierto', 'cerrado') and jsonb_array_length(v_cuentas->'bloqueos') = 0
                      and (v_cuentas->>'envios')::int > 0 and jsonb_array_length(v_cuentas->'tasas_isv') = 1,
    'puede_cancelar', v_c.estado in ('abierto', 'cerrado') and not coalesce(public.usuario_es_contador(), false)
                      and coalesce((select bool_and(public.usuario_puede_autorizar_cancelacion(e.pedido_id))
                                      from public.envios_de_consolidado e where e.consolidado_id = v_c.id and e.activo), false)
  ) end;
end $$;

revoke execute on function public.detalle_de_consolidado(uuid) from public, anon;
grant execute on function public.detalle_de_consolidado(uuid) to authenticated;

/*
  La lista del módulo Pedidos. Completa para quien ve el consolidado (D3); para un origen,
  los consolidados donde tiene envíos, sin cliente ni importes.
*/
create or replace function public.bandeja_de_consolidados(p_estado text default 'abierto')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_empresa uuid := public.empresa_del_usuario();
  v_aqui    uuid := public.ubicacion_del_usuario();
begin
  if coalesce(p_estado, '') not in ('abierto', 'cerrado', 'facturado', 'cancelado', 'todos') then
    raise exception 'Estado desconocido: %', p_estado using errcode = 'PC001';
  end if;

  if v_empresa is null then
    raise exception 'Inicia sesión con un usuario activo' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(x.fila order by x.creado_en desc)
      from (
        select c.creado_en,
               jsonb_build_object(
                 'consolidado_id', c.id, 'numero', c.numero, 'estado', c.estado, 'creado_en', c.creado_en,
                 'envios', (k.cuentas->>'envios')::int, 'origenes', k.cuentas->'origenes', 'completo', k.completo
               ) || case when not k.completo then '{}'::jsonb else jsonb_build_object(
                 'nombre_cliente', cl.nombre, 'destino_id', c.destino_id, 'destino', d.nombre,
                 'total', (k.cuentas->>'total')::numeric, 'cobrado', (k.cuentas->>'cobrado')::numeric,
                 'saldo', case when c.venta_id is not null then (public.dinero_de_la_venta(c.venta_id)->>'saldo')::numeric
                               else (k.cuentas->>'saldo')::numeric end,
                 'forma_pago', k.cuentas->>'forma_pago', 'bloqueado', jsonb_array_length(k.cuentas->'bloqueos') > 0,
                 'numero_factura', v.numero_factura
               ) end as fila
          from public.pedidos_consolidados c
          join public.clientes cl on cl.id = c.cliente_id
          join public.ubicaciones d on d.id = c.destino_id
          left join public.ventas v on v.id = c.venta_id
          cross join lateral (
            select public.cuentas_de_consolidado(c.id) as cuentas,
                   public.consolidado_visible(c.empresa_id, c.destino_id) as completo
          ) k
         where c.empresa_id = v_empresa
           and (p_estado = 'todos' or c.estado = p_estado)
           and (k.completo or exists (
                 select 1 from public.envios_de_consolidado e join public.pedidos_ubicacion p on p.id = e.pedido_id
                  where e.consolidado_id = c.id and p.origen_id = v_aqui))
           and (public.usuario_es_admin() or public.usuario_es_contador() or v_aqui is not null)
         order by c.creado_en desc
         limit 300
      ) x
  ), '[]'::jsonb);
end $$;

revoke execute on function public.bandeja_de_consolidados(text) from public, anon;
grant execute on function public.bandeja_de_consolidados(text) to authenticated;

-- ─────────────────────────────────────────────────────────
-- CERRAR Y FACTURAR
-- ─────────────────────────────────────────────────────────
/* D4: el destino lo cierra a mano. Cerrar no factura; no se reabre. */
create or replace function public.cerrar_consolidado(p_consolidado uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_usuario public.usuarios := public.usuario_de_consolidados('cerrar pedidos consolidados');
  v_c       public.pedidos_consolidados;
begin
  select c.* into v_c
    from public.pedidos_consolidados c
   where c.id = p_consolidado and c.empresa_id = v_usuario.empresa_id
     for update;

  if v_c.id is null then
    raise exception 'El pedido consolidado no existe en tu empresa' using errcode = 'PC002';
  end if;

  if v_usuario.rol <> 'admin' and v_usuario.ubicacion_id is distinct from v_c.destino_id then
    raise exception 'Solo la ubicación destino cierra este pedido consolidado' using errcode = '42501';
  end if;

  if v_c.estado = 'cerrado' then
    return public.detalle_de_consolidado(v_c.id) || jsonb_build_object('repetido', true);
  end if;

  if v_c.estado <> 'abierto' then
    raise exception 'El pedido consolidado % está %: no se puede cerrar', v_c.numero, v_c.estado using errcode = 'PC004';
  end if;

  update public.pedidos_consolidados
     set estado = 'cerrado', cerrado_por = v_usuario.id, cerrado_en = now()
   where id = v_c.id;

  return public.detalle_de_consolidado(v_c.id) || jsonb_build_object('repetido', false);
end $$;

revoke execute on function public.cerrar_consolidado(uuid) from public, anon;
grant execute on function public.cerrar_consolidado(uuid) to authenticated;

/*
  Una factura por los envíos activos del consolidado. No mueve inventario: cada envío ya
  lo descontó en su origen al entregarse. Copia los renglones de cada envío con su
  pedido_id, precio, negociación y nombre congelados, sin recalcular nada.
  - Todos al contado: factura de contado pagada, con la suma de los cargos.
  - Alguno a crédito: factura a crédito; lo cobrado en cada envío entra como su abono
    (pagos.pedido_id), con su ubicación, usuario, fecha y cargo, como la prima de hoy.
  - El vencimiento lo confirma el destino: no puede ser anterior a hoy ni posterior al más
    próximo de los acordados en los envíos.
  Bloqueos: los envíos en orden de id y después el consolidado (el mismo orden de
  cancelar_pedido). Facturarlo otra vez devuelve lo mismo.
*/
create or replace function public.facturar_consolidado(p_consolidado uuid, p_fecha_vencimiento date default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_usuario     public.usuarios := public.usuario_de_consolidados('facturar pedidos');
  v_empresa     uuid := v_usuario.empresa_id;
  v_c           public.pedidos_consolidados;
  v_ids         uuid[];
  v_ids_ahora   uuid[];
  v_bloqueo     record;
  v_destino     public.ubicaciones;
  v_emp         public.empresas;
  v_fiscal      boolean;
  v_tasa        numeric;
  v_correlativo bigint;
  v_numero      text;
  v_credito     boolean;
  v_min_venc    date;
  v_venc        date;
  v_hoy         date := (now() at time zone 'America/Tegucigalpa')::date;
  v_t           record;
  v_venta_id    uuid;
  v_pago_id     uuid;
  v_saldo       numeric;
  v_p           record;
  v_ahora       timestamptz := now();
begin
  select c.* into v_c from public.pedidos_consolidados c where c.id = p_consolidado and c.empresa_id = v_empresa;

  if v_c.id is null then
    raise exception 'El pedido consolidado no existe en tu empresa' using errcode = 'PC002';
  end if;

  if v_usuario.rol <> 'admin' and v_usuario.ubicacion_id is distinct from v_c.destino_id then
    raise exception 'Solo la ubicación destino puede facturar este pedido consolidado' using errcode = '42501';
  end if;

  if v_c.estado = 'facturado' then
    return public.detalle_de_consolidado(v_c.id) || jsonb_build_object('ya_facturado', true);
  end if;

  select array_agg(e.pedido_id order by e.pedido_id) into v_ids
    from public.envios_de_consolidado e where e.consolidado_id = v_c.id and e.activo;

  perform 1 from public.pedidos_ubicacion p where p.id = any (v_ids) order by p.id for update;

  select c.* into v_c from public.pedidos_consolidados c where c.id = p_consolidado for update;

  select array_agg(e.pedido_id order by e.pedido_id) into v_ids_ahora
    from public.envios_de_consolidado e where e.consolidado_id = v_c.id and e.activo;

  if v_c.estado = 'facturado' then
    return public.detalle_de_consolidado(v_c.id) || jsonb_build_object('ya_facturado', true);
  end if;

  if v_ids is distinct from v_ids_ahora then
    raise exception 'El pedido consolidado % cambió mientras lo facturabas: revísalo e inténtalo de nuevo', v_c.numero using errcode = 'PC008';
  end if;

  if v_c.estado not in ('abierto', 'cerrado') or v_ids is null then
    raise exception 'El pedido consolidado % está %: no se puede facturar', v_c.numero, v_c.estado using errcode = 'PC004';
  end if;

  -- D7: un envío por resolver (o en otro estado) bloquea la factura.
  select p.numero, p.estado into v_bloqueo
    from public.pedidos_ubicacion p where p.id = any (v_ids) and p.estado <> 'pendiente'
   order by p.correlativo limit 1;

  if v_bloqueo.numero is not null then
    raise exception 'El envío % está %: resuélvelo o cancélalo antes de facturar el pedido consolidado', v_bloqueo.numero, replace(v_bloqueo.estado, '_', ' ')
      using errcode = 'PC006';
  end if;

  select * into v_destino from public.ubicaciones where id = v_c.destino_id;

  if not v_destino.activa or not v_destino.vende then
    raise exception 'La ubicación «%» ya no puede facturar: el pedido consolidado sigue pendiente', v_destino.nombre using errcode = 'PI003';
  end if;

  select count(distinct p.tasa_isv) as tasas_isv, min(p.tasa_isv) as tasa_isv, bool_or(p.forma_pago = 'credito') as credito,
         min(p.fecha_vencimiento) filter (where p.forma_pago = 'credito') as min_venc,
         sum(p.subtotal) as subtotal, sum(p.isv) as isv, sum(p.total) as total, sum(p.cargo_por_medio) as cargo,
         count(distinct p.tasa_cargo) filter (where p.tasa_cargo is not null) as tasas_cargo,
         min(p.tasa_cargo) as tasa_cargo,
         count(*) filter (where p.cargo_por_medio > 0 and p.tasa_cargo is null) as cargos_sin_tasa,
         string_agg(p.numero || ' (' || o.nombre || ')', ', ' order by p.correlativo) as envios
    into v_t
    from public.pedidos_ubicacion p join public.ubicaciones o on o.id = p.origen_id
   where p.id = any (v_ids);

  if v_t.tasas_isv > 1 then
    raise exception 'Los envíos del pedido consolidado % llevan ISV distinto: no caben en una misma factura', v_c.numero using errcode = 'PC003';
  end if;

  v_tasa := v_t.tasa_isv;
  v_credito := v_t.credito;
  v_min_venc := v_t.min_venc;

  select * into v_emp from public.empresas where id = v_empresa;

  -- La misma decisión que facturar_pedido() (0045) y la venta del POS (0017).
  v_fiscal := v_destino.emite_fiscal
          and coalesce(btrim(coalesce(v_emp.cai, '')), '') <> ''
          and coalesce(v_emp.rango_hasta, 0) > 0
          and v_emp.fecha_limite_emision is not null;

  if v_fiscal and v_tasa = 0 and coalesce(v_emp.tasa_isv, 15) > 0 then
    raise exception 'La ubicación «%» emite facturas fiscales y los envíos se armaron sin ISV', v_destino.nombre using errcode = 'PI009';
  end if;

  -- D5: el vencimiento lo confirma el destino, sin extender lo acordado.
  if v_credito then
    if v_min_venc is not null and p_fecha_vencimiento is null then
      raise exception 'Confirma la fecha de vencimiento: la más próxima acordada en los envíos es %', to_char(v_min_venc, 'DD/MM/YYYY')
        using errcode = 'PC007';
    end if;

    if p_fecha_vencimiento is not null and p_fecha_vencimiento < v_hoy then
      raise exception 'La fecha de vencimiento no puede ser anterior a hoy' using errcode = 'PC007';
    end if;

    if v_min_venc is not null and p_fecha_vencimiento > v_min_venc then
      raise exception 'La fecha de vencimiento no puede ser posterior a % (la más próxima acordada en los envíos)', to_char(v_min_venc, 'DD/MM/YYYY')
        using errcode = 'PC007';
    end if;

    v_venc := p_fecha_vencimiento;
  end if;

  if v_fiscal then
    v_correlativo := public.siguiente_correlativo('factura');
    v_numero := public.numero_de_factura(
      v_correlativo, v_emp.cai, v_emp.rango_hasta, v_emp.fecha_limite_emision,
      v_emp.establecimiento, v_emp.punto_emision, v_emp.tipo_documento
    );
  else
    v_correlativo := public.siguiente_correlativo('interno');
    v_numero      := public.numero_interno(v_correlativo);
  end if;

  insert into public.ventas (
    empresa_id, cliente_id, usuario_id, ubicacion_id,
    numero_factura, correlativo, es_fiscal, fecha,
    nombre_cliente, rtn_comprador,
    subtotal, isv, tasa_isv, total,
    forma_pago, fecha_vencimiento, estado,
    cai_emision, rango_desde_emision, rango_hasta_emision, fecha_limite_emision_emision,
    nota, cargo_por_medio, tasa_cargo, consolidado_id
  )
  select v_empresa, v_c.cliente_id, v_usuario.id, v_c.destino_id,
         v_numero, v_correlativo, v_fiscal, v_ahora,
         p.nombre_cliente, p.rtn_comprador,
         v_t.subtotal, v_t.isv, v_tasa, v_t.total,
         case when v_credito then 'credito' else 'contado' end, v_venc,
         case when v_credito then 'pendiente' else 'pagada' end,
         case when v_fiscal then coalesce(v_emp.cai, '') else '' end,
         case when v_fiscal then v_emp.rango_desde end,
         case when v_fiscal then v_emp.rango_hasta end,
         case when v_fiscal then v_emp.fecha_limite_emision end,
         'Pedido consolidado ' || v_c.numero || ': ' || v_t.envios,
         case when v_credito then 0 else v_t.cargo end,
         case when v_credito or v_t.tasas_cargo <> 1 or v_t.cargos_sin_tasa > 0 then null else v_t.tasa_cargo end,
         v_c.id
    from public.pedidos_ubicacion p
   where p.id = any (v_ids)
   order by p.correlativo
   limit 1
  returning id into v_venta_id;

  -- D8: cada renglón con su envío, en el orden de los envíos.
  insert into public.detalle_venta (
    empresa_id, venta_id, producto_id, nombre, codigo, cantidad, precio, subtotal,
    precio_referencia, negociado_por, negociado_por_nombre, negociado_en, motivo_negociacion, pedido_id
  )
  select v_empresa, v_venta_id, d.producto_id, d.nombre, d.codigo, d.cantidad, d.precio, d.subtotal,
         d.precio_referencia, d.negociado_por, d.negociado_por_nombre, d.negociado_en, d.motivo_negociacion, d.pedido_id
    from public.pedido_detalle d
    join public.pedidos_ubicacion p on p.id = d.pedido_id
   where d.pedido_id = any (v_ids)
   order by p.correlativo, d.producto_id;

  -- D5: lo cobrado en cada envío, abono de esta factura (una sola vez por envío).
  if v_credito then
    v_saldo := v_t.total;

    for v_p in
      select p.*, o.nombre as origen
        from public.pedidos_ubicacion p join public.ubicaciones o on o.id = p.origen_id
       where p.id = any (v_ids) and p.cobrado > 0
       order by p.entregado_en, p.correlativo
    loop
      insert into public.pagos (
        empresa_id, cliente_id, usuario_id, ubicacion_id,
        monto, saldo_anterior, saldo_posterior, fecha,
        nota, cargo_por_medio, tasa_cargo, pedido_id
      ) values (
        v_empresa, v_c.cliente_id, v_p.entregado_por, v_p.origen_id,
        v_p.cobrado, v_saldo, v_saldo - v_p.cobrado, v_p.entregado_en,
        case when v_p.forma_pago = 'credito' then 'Prima del pedido ' else 'Pago al contado del pedido ' end
          || v_p.numero || ', recibido en ' || v_p.origen || ' (' || v_c.numero || ')',
        v_p.cargo_por_medio, v_p.tasa_cargo, v_p.id
      )
      returning id into v_pago_id;

      insert into public.abonos (
        empresa_id, venta_id, usuario_id, monto, fecha, nota, pago_id, saldo_anterior, saldo_posterior
      ) values (
        v_empresa, v_venta_id, v_p.entregado_por, v_p.cobrado, v_p.entregado_en,
        case when v_p.forma_pago = 'credito' then 'Prima del pedido ' else 'Pago al contado del pedido ' end || v_p.numero,
        v_pago_id, v_saldo, v_saldo - v_p.cobrado
      );

      v_saldo := v_saldo - v_p.cobrado;
    end loop;
  end if;

  update public.pedidos_ubicacion
     set estado = 'facturado',
         venta_id = v_venta_id,
         facturado_por = v_usuario.id,
         facturado_por_nombre = v_usuario.nombre,
         facturado_en = v_ahora
   where id = any (v_ids);

  insert into public.eventos_de_pedido (empresa_id, pedido_id, tipo, usuario_id, usuario_nombre, ubicacion_usuario, detalle)
  select v_empresa, p.id, 'facturado', v_usuario.id, v_usuario.nombre, v_usuario.ubicacion_id,
         jsonb_build_object('venta_id', v_venta_id, 'numero_factura', v_numero, 'es_fiscal', v_fiscal,
                            'consolidado_id', v_c.id, 'consolidado', v_c.numero)
    from public.pedidos_ubicacion p where p.id = any (v_ids);

  update public.pedidos_consolidados
     set estado = 'facturado',
         venta_id = v_venta_id,
         facturado_por = v_usuario.id,
         facturado_por_nombre = v_usuario.nombre,
         facturado_en = v_ahora,
         cerrado_por = coalesce(cerrado_por, v_usuario.id),
         cerrado_en = coalesce(cerrado_en, v_ahora)
   where id = v_c.id;

  return public.detalle_de_consolidado(v_c.id) || jsonb_build_object('ya_facturado', false, 'es_fiscal', v_fiscal);
end $$;

revoke execute on function public.facturar_consolidado(uuid, date) from public, anon;
grant execute on function public.facturar_consolidado(uuid, date) to authenticated;

-- ─────────────────────────────────────────────────────────
-- CANCELAR Y ANULAR
-- ─────────────────────────────────────────────────────────
/*
  D6: cancelar todo el consolidado es cancelar cada envío activo con cancelar_pedido(), el
  mecanismo de siempre (permisos, liquidaciones por confirmar, recepción, reembolsos y
  bitácora), en una sola transacción: si uno no se puede, no se cancela ninguno. Al quedar
  sin envíos, el consolidado pasa solo a cancelado. p_envios lleva, por envío, la recepción
  y los reembolsos opcionales: [{pedido_id, recepcion, reembolsos}].
*/
create or replace function public.cancelar_consolidado(
  p_consolidado        uuid,
  p_motivo             text,
  p_envios             jsonb default '[]'::jsonb,
  p_clave_idempotencia text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_empresa uuid := public.empresa_del_usuario();
  v_c       public.pedidos_consolidados;
  v_p       record;
  v_e       jsonb;
begin
  perform public.exigir_clave(p_clave_idempotencia);

  if v_empresa is null then
    raise exception 'Inicia sesión con un usuario activo para cancelar pedidos' using errcode = '42501';
  end if;

  if jsonb_typeof(coalesce(p_envios, '[]'::jsonb)) is distinct from 'array' then
    raise exception 'Los datos de la cancelación no son válidos' using errcode = 'PC001';
  end if;

  select c.* into v_c from public.pedidos_consolidados c where c.id = p_consolidado and c.empresa_id = v_empresa;

  if v_c.id is null then
    raise exception 'El pedido consolidado no existe en tu empresa' using errcode = 'PC002';
  end if;

  if v_c.estado = 'cancelado' then
    return public.detalle_de_consolidado(v_c.id) || jsonb_build_object('repetido', true);
  end if;

  if v_c.estado = 'facturado' then
    raise exception 'El pedido consolidado % ya está facturado: se cancela con la anulación de su factura', v_c.numero using errcode = 'PC004';
  end if;

  for v_p in
    select p.id, p.numero
      from public.envios_de_consolidado e join public.pedidos_ubicacion p on p.id = e.pedido_id
     where e.consolidado_id = v_c.id and e.activo
     order by p.id
  loop
    v_e := (select x.value from jsonb_array_elements(coalesce(p_envios, '[]'::jsonb)) x where x.value->>'pedido_id' = v_p.id::text limit 1);

    perform public.cancelar_pedido(
      v_p.id, p_motivo,
      case when jsonb_typeof(v_e->'recepcion') = 'object' then v_e->'recepcion' end,
      coalesce(v_e->'reembolsos', '[]'::jsonb),
      p_clave_idempotencia || '|' || v_p.numero
    );
  end loop;

  select c.* into v_c from public.pedidos_consolidados c where c.id = p_consolidado;

  if v_c.estado <> 'cancelado' then
    raise exception 'El pedido consolidado % cambió mientras lo cancelabas: revísalo e inténtalo de nuevo', v_c.numero using errcode = 'PC008';
  end if;

  return public.detalle_de_consolidado(v_c.id) || jsonb_build_object('repetido', false);
end $$;

revoke execute on function public.cancelar_consolidado(uuid, text, jsonb, text) from public, anon;
grant execute on function public.cancelar_consolidado(uuid, text, jsonb, text) to authenticated;

/*
  La anulación de la factura de un consolidado: las mismas reglas que
  anular_factura_de_pedido() (0051), para todos sus envíos a la vez. La factura queda
  anulada (con su registro), cada envío pasa a cancelado con lo que se le cobró como
  dinero por devolver (se devuelve con los reembolsos de cada pedido) y el consolidado
  queda cancelado. No mueve inventario: los productos vuelven con la recepción de cada
  envío, como en la 0051.
*/
create or replace function public.anular_factura_de_consolidado(
  p_venta_id           uuid,
  p_motivo             text,
  p_clave_idempotencia text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_usuario   public.usuarios;
  v_es_admin  boolean;
  v_motivo    text := btrim(coalesce(p_motivo, ''));
  v_venta     public.ventas;
  v_c         public.pedidos_consolidados;
  v_ids       uuid[];
  v_id        uuid;
  v_pedido    public.pedidos_ubicacion;
  v_registro  public.anulaciones_venta;
  v_bloqueo   text;
  v_prima     numeric;
  v_principal numeric;
  v_cargo     numeric;
  v_dinero    numeric := 0;
  v_consolidado_id uuid;
begin
  perform public.exigir_clave(p_clave_idempotencia);

  select u.* into v_usuario
    from public.usuarios u
   where u.auth_id = auth.uid() and u.activo and not u.debe_cambiar_contrasena
   limit 1;

  v_es_admin := coalesce(v_usuario.rol = 'admin', false);

  if v_usuario.id is null or v_usuario.rol = 'contador'
     or not (v_es_admin or (public.usuario_tiene_permiso('sales-history') and public.usuario_tiene_permiso('sales-void') and v_usuario.ubicacion_id is not null)) then
    raise exception 'No tienes permiso para anular facturas' using errcode = '42501';
  end if;

  if char_length(v_motivo) not between 10 and 500 then
    raise exception 'Escribe el motivo de la anulación (de 10 a 500 caracteres)' using errcode = 'AV001';
  end if;

  select v.consolidado_id into v_consolidado_id
    from public.ventas v where v.id = p_venta_id and v.empresa_id = v_usuario.empresa_id;

  if v_consolidado_id is null then
    raise exception 'La factura no existe en tu empresa o no es de un pedido consolidado' using errcode = 'AV002';
  end if;

  -- Los envíos primero (con el candado de sus liquidaciones), en orden de id; después el consolidado y la factura.
  select array_agg(p.id order by p.id) into v_ids from public.pedidos_ubicacion p where p.venta_id = p_venta_id;

  if v_ids is null then
    raise exception 'La factura no tiene envíos: no se puede anular con este procedimiento' using errcode = 'AV002';
  end if;

  foreach v_id in array v_ids loop
    perform public.tomar_pedido(v_usuario.empresa_id, v_id);
  end loop;

  select c.* into v_c from public.pedidos_consolidados c where c.id = v_consolidado_id for update;
  select v.* into v_venta from public.ventas v where v.id = p_venta_id for update;

  if not v_es_admin and v_venta.ubicacion_id is distinct from v_usuario.ubicacion_id then
    raise exception 'Solo puedes anular facturas de tu ubicación' using errcode = '42501';
  end if;

  if v_venta.estado = 'anulada' then
    select a.* into v_registro from public.anulaciones_venta a where a.venta_id = v_venta.id;

    return jsonb_build_object('estado', 'ya_anulada', 'venta_id', v_venta.id, 'numero_factura', v_venta.numero_factura,
                              'consolidado_id', v_c.id, 'consolidado', v_c.numero, 'anulada_en', v_registro.anulada_en,
                              'motivo', v_registro.motivo);
  end if;

  if exists (select 1 from public.anulaciones_venta a where a.empresa_id = v_usuario.empresa_id and a.clave_idempotencia = p_clave_idempotencia) then
    raise exception 'La clave % ya se usó para anular otra venta', p_clave_idempotencia using errcode = 'AV009';
  end if;

  if not v_es_admin
     and (v_venta.fecha at time zone 'America/Tegucigalpa')::date <> (now() at time zone 'America/Tegucigalpa')::date then
    raise exception 'Solo puedes anular facturas del mismo día. Para una anterior, contacta con el administrador' using errcode = 'AV003';
  end if;

  if v_venta.es_fiscal or btrim(coalesce(v_venta.cai_emision, '')) <> '' then
    raise exception 'Las facturas fiscales no se anulan con este procedimiento: falta definir su anulación o nota de crédito con el contador'
      using errcode = 'AV004';
  end if;

  -- Lo abonado después de facturar no se revierte aquí (C5). Lo cobrado en los envíos, sí.
  if exists (
    select 1 from public.abonos a left join public.pagos g on g.id = a.pago_id
     where a.venta_id = v_venta.id and (g.pedido_id is null or not (g.pedido_id = any (v_ids)))
  ) then
    raise exception 'Esta factura tiene abonos registrados después de facturar y no puede anularse con este procedimiento: queda para los ajustes de crédito. Contacta con el administrador'
      using errcode = 'AV005';
  end if;

  foreach v_id in array v_ids loop
    select p.* into v_pedido from public.pedidos_ubicacion p where p.id = v_id;

    if v_pedido.estado <> 'facturado' then
      raise exception 'El envío % está %: solo se anula la factura de envíos facturados', v_pedido.numero, v_pedido.estado using errcode = 'PI012';
    end if;

    v_bloqueo := public.liquidaciones_por_confirmar_del_pedido(v_id);

    if v_bloqueo is not null then
      raise exception 'El efectivo del envío % está en la liquidación %. Mientras no se confirme o se rechace en Liquidaciones, la factura no se anula', v_pedido.numero, v_bloqueo
        using errcode = 'PI013';
    end if;
  end loop;

  select coalesce(sum(a.monto), 0) into v_prima from public.abonos a where a.venta_id = v_venta.id;

  insert into public.anulaciones_venta (
    empresa_id, venta_id, numero_documento, estado_anterior, forma_pago, total, saldo_cancelado,
    ubicacion_venta, usuario_id, usuario_nombre, usuario_rol, ubicacion_usuario, motivo, tratamiento_dinero, clave_idempotencia
  ) values (
    v_usuario.empresa_id, v_venta.id, v_venta.numero_factura, v_venta.estado, v_venta.forma_pago, v_venta.total,
    case when v_venta.forma_pago = 'credito' then greatest(v_venta.total - v_prima, 0) else 0 end,
    v_venta.ubicacion_id, v_usuario.id, v_usuario.nombre, v_usuario.rol, v_usuario.ubicacion_id, v_motivo, 'pedido', p_clave_idempotencia
  )
  returning * into v_registro;

  update public.ventas set estado = 'anulada' where id = v_venta.id;

  foreach v_id in array v_ids loop
    select p.* into v_pedido from public.pedidos_ubicacion p where p.id = v_id;
    select coalesce(sum(d.monto), 0), coalesce(sum(d.cargo), 0) into v_principal, v_cargo from public.dinero_a_devolver(v_id) d;
    v_dinero := v_dinero + v_principal + v_cargo;

    insert into public.cancelaciones_de_pedido (
      empresa_id, pedido_id, estado_anterior, motivo, usuario_id, usuario_nombre, ubicacion_usuario,
      principal_recibido, cargo_recibido, clave_idempotencia, huella
    ) values (
      v_usuario.empresa_id, v_id, 'facturado', v_motivo, v_usuario.id, v_usuario.nombre, v_usuario.ubicacion_id,
      v_principal, v_cargo, p_clave_idempotencia || '|' || v_pedido.numero, concat_ws('|', 'anular_factura', v_venta.id::text, v_motivo)
    );

    update public.pedidos_ubicacion set estado = 'cancelado' where id = v_id;

    insert into public.eventos_de_pedido (empresa_id, pedido_id, tipo, usuario_id, usuario_nombre, ubicacion_usuario, motivo, detalle)
    values (
      v_usuario.empresa_id, v_id, 'cancelado', v_usuario.id, v_usuario.nombre, v_usuario.ubicacion_id, v_motivo,
      jsonb_build_object('estado_anterior', 'facturado', 'venta_id', v_venta.id, 'numero_factura', v_venta.numero_factura,
                         'consolidado_id', v_c.id, 'consolidado', v_c.numero,
                         'principal_recibido', v_principal, 'cargo_recibido', v_cargo)
    );
  end loop;

  update public.pedidos_consolidados set estado = 'cancelado', cancelado_en = now() where id = v_c.id;

  return jsonb_build_object(
    'estado', 'anulada', 'venta_id', v_venta.id, 'numero_factura', v_venta.numero_factura,
    'consolidado_id', v_c.id, 'consolidado', v_c.numero, 'anulacion_id', v_registro.id, 'anulada_en', v_registro.anulada_en,
    'saldo_cancelado', v_registro.saldo_cancelado, 'dinero_por_devolver', v_dinero
  );
end $$;

revoke execute on function public.anular_factura_de_consolidado(uuid, text, text) from public, anon;
grant execute on function public.anular_factura_de_consolidado(uuid, text, text) to authenticated;


-- ─────────────────────────────────────────────────────────
-- DEVOLUCIONES DE UNA FACTURA CONSOLIDADA (D8)
-- ─────────────────────────────────────────────────────────
/*
  Los renglones de una venta por producto y envío, con lo vendido, lo devuelto y lo que
  queda. En una venta normal el envío es null y las cifras son las de
  productos_de_la_venta().
*/
create or replace function public.renglones_de_la_venta(p_venta uuid)
returns table (producto_id uuid, pedido_id uuid, nombre text, vendido integer, subtotal numeric, devuelto integer, disponible integer)
language sql
stable
security definer
set search_path = ''
as $$
  select d.producto_id, d.pedido_id, max(d.nombre), sum(d.cantidad)::integer, sum(d.subtotal),
         coalesce(max(r.devuelto), 0)::integer, (sum(d.cantidad) - coalesce(max(r.devuelto), 0))::integer
    from public.detalle_venta d
    left join lateral (
      select sum(x.cantidad) as devuelto
        from public.devolucion_venta_detalle x
        join public.devoluciones_de_venta k on k.id = x.devolucion_id
       where k.venta_id = p_venta and x.producto_id = d.producto_id and x.pedido_id is not distinct from d.pedido_id
    ) r on true
   where d.venta_id = p_venta and d.producto_id is not null
   group by d.producto_id, d.pedido_id
$$;

revoke execute on function public.renglones_de_la_venta(uuid) from public, anon, authenticated;

/*
  Los productos de una devolución de factura consolidada, cada uno con su envío. Si el
  producto viene de un solo envío, se toma ese; si viene de varios, hay que indicarlo
  (DV007): la devolución se valora al precio exacto de ese renglón, nunca a un promedio.
*/
create or replace function public.productos_con_su_envio(p_venta uuid, p_productos jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_e      jsonb;
  v_lista  jsonb := '[]'::jsonb;
  v_envios uuid[];
  v_nombre text;
begin
  for v_e in select x.value from jsonb_array_elements(p_productos) x loop
    select array_agg(r.pedido_id order by r.pedido_id), max(r.nombre) into v_envios, v_nombre
      from public.renglones_de_la_venta(p_venta) r
     where r.producto_id = (v_e->>'producto_id')::uuid;

    if coalesce(v_e->>'pedido_id', '') <> '' then
      if v_e->>'pedido_id' !~ '^[0-9a-fA-F-]{36}$' or not ((v_e->>'pedido_id')::uuid = any (coalesce(v_envios, array[]::uuid[]))) then
        raise exception 'Un producto no es de esta venta o se devuelve más de lo que queda por devolver' using errcode = 'DV005';
      end if;
    elsif coalesce(array_length(v_envios, 1), 0) = 1 then
      v_e := v_e || jsonb_build_object('pedido_id', v_envios[1]);
    elsif coalesce(array_length(v_envios, 1), 0) > 1 then
      raise exception 'El producto «%» viene de más de un envío: indica de cuál se devuelve (si no ves la opción, actualiza la aplicación)', v_nombre
        using errcode = 'DV007';
    end if;

    v_lista := v_lista || jsonb_build_array(v_e);
  end loop;

  return v_lista;
end $$;

revoke execute on function public.productos_con_su_envio(uuid, jsonb) from public, anon, authenticated;


/*
  registrar_devolucion_de_venta() (0058) igual que antes para toda venta sin consolidado.
  En una consolidada, cada producto lleva su envío y se valora a su renglón.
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
  v_envios   jsonb;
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
  if v_venta.consolidado_id is null then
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
  else
    -- 0061 (D8): por producto, envío y estado, al precio exacto de su renglón.
    v_envios := productos_con_su_envio(v_venta.id, p_productos);

    select jsonb_agg(to_jsonb(z) order by z.producto_id, z.pedido_id, z.condicion)
      into v_lineas
      from (
        select l.producto_id, l.pedido_id, l.condicion, l.cantidad,
               round(r.subtotal * l.cantidad / r.vendido * case when v_venta.subtotal > 0 then v_venta.total / v_venta.subtotal else 1 end, 2) as valor,
               r.disponible - sum(l.cantidad) over (partition by l.producto_id, l.pedido_id) as queda
          from (
            select (e->>'producto_id')::uuid as producto_id, (e->>'pedido_id')::uuid as pedido_id, e->>'condicion' as condicion,
                   sum((e->>'cantidad')::integer) as cantidad
              from jsonb_array_elements(v_envios) e
             group by 1, 2, 3
          ) l
          left join renglones_de_la_venta(v_venta.id) r on r.producto_id = l.producto_id and r.pedido_id is not distinct from l.pedido_id
      ) z;
  end if;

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
    insert into devolucion_venta_detalle (empresa_id, devolucion_id, producto_id, cantidad, condicion, valor, pedido_id)
    values (v_venta.empresa_id, v_registro.id, (v_linea->>'producto_id')::uuid, (v_linea->>'cantidad')::integer,
            v_linea->>'condicion', (v_linea->>'valor')::numeric, nullif(v_linea->>'pedido_id', '')::uuid);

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


-- devolucion_de_venta() (0052): en una consolidada, los productos por renglón (D8).
create or replace function public.devolucion_de_venta(p_venta uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_venta  public.ventas;
  v_admin  boolean := coalesce(public.usuario_es_admin(), false);
  v_aqui   uuid := public.ubicacion_del_usuario();
  v_puede  boolean;
begin
  select v.* into v_venta from public.ventas v where v.id = p_venta and v.empresa_id = public.empresa_del_usuario();

  if v_venta.id is null
     or not (v_admin or v_venta.ubicacion_id = v_aqui or (public.usuario_es_contador() and public.usuario_tiene_permiso('sales-history'))) then
    raise exception 'La venta no existe en tu empresa' using errcode = 'DV002';
  end if;

  v_puede := not coalesce(public.usuario_es_contador(), false)
             and (v_admin or (public.usuario_tiene_permiso('sales-return') and v_venta.ubicacion_id = v_aqui));

  return jsonb_build_object(
    'puede_registrar', v_puede and v_venta.estado <> 'anulada' and not v_venta.es_fiscal and btrim(coalesce(v_venta.cai_emision, '')) = '',
    'bloqueo', case
      when v_venta.estado = 'anulada' then 'La venta está anulada.'
      when v_venta.es_fiscal or btrim(coalesce(v_venta.cai_emision, '')) <> '' then 'Las facturas fiscales no admiten devoluciones todavía: falta definir la nota de crédito con el contador.'
    end,
    'puede_reembolsar_electronico', v_puede and v_admin,
    'productos', case when v_venta.consolidado_id is null then coalesce((
      select jsonb_agg(jsonb_build_object(
               'producto_id', p.producto_id, 'nombre', p.nombre, 'vendido', p.vendido, 'devuelto', p.devuelto, 'disponible', p.disponible,
               'valor_unitario', round(p.subtotal / p.vendido * case when v_venta.subtotal > 0 then v_venta.total / v_venta.subtotal else 1 end, 2))
             order by p.nombre)
        from public.productos_de_la_venta(v_venta.id) p
    ), '[]'::jsonb) else coalesce((
      -- 0061 (D8): un renglón por producto y envío, con su origen y su precio.
      select jsonb_agg(jsonb_build_object(
               'producto_id', r.producto_id, 'pedido_id', r.pedido_id, 'pedido', pe.numero, 'origen', o.nombre,
               'nombre', r.nombre, 'vendido', r.vendido, 'devuelto', r.devuelto, 'disponible', r.disponible,
               'valor_unitario', round(r.subtotal / r.vendido * case when v_venta.subtotal > 0 then v_venta.total / v_venta.subtotal else 1 end, 2))
             order by r.nombre, pe.correlativo)
        from public.renglones_de_la_venta(v_venta.id) r
        left join public.pedidos_ubicacion pe on pe.id = r.pedido_id
        left join public.ubicaciones o on o.id = pe.origen_id
    ), '[]'::jsonb) end,
    'consolidado', (select c.numero from public.pedidos_consolidados c where c.id = v_venta.consolidado_id),
    'dinero', public.dinero_de_la_venta(v_venta.id),
    'devoluciones', coalesce((
      select jsonb_agg(jsonb_build_object(
               'fecha', d.devuelto_en, 'motivo', d.motivo, 'usuario', d.usuario_nombre, 'ubicacion', u.nombre,
               'valor', d.valor, 'cargo', d.cargo, 'ajuste_credito', d.ajuste_credito, 'a_favor', d.a_favor,
               'productos', (select jsonb_agg(jsonb_build_object('nombre', pr.nombre, 'cantidad', x.cantidad, 'condicion', x.condicion, 'valor', x.valor,
                                                                   'pedido', (select pe.numero from public.pedidos_ubicacion pe where pe.id = x.pedido_id))
                                          order by pr.nombre)
                               from public.devolucion_venta_detalle x join public.productos pr on pr.id = x.producto_id
                              where x.devolucion_id = d.id))
             order by d.devuelto_en)
        from public.devoluciones_de_venta d join public.ubicaciones u on u.id = d.ubicacion_id
       where d.venta_id = v_venta.id
    ), '[]'::jsonb),
    'reembolsos', coalesce((
      select jsonb_agg(jsonb_build_object('fecha', r.reembolsado_en, 'medio', r.medio, 'importe', r.importe, 'ubicacion', u.nombre,
                                          'referencia', r.referencia, 'usuario', r.usuario_nombre) order by r.reembolsado_en)
        from public.reembolsos_de_venta r left join public.ubicaciones u on u.id = r.ubicacion_id
       where r.venta_id = v_venta.id
    ), '[]'::jsonb),
    'ubicaciones_para_recibir', case when v_puede then coalesce((
      select jsonb_agg(jsonb_build_object('id', u.id, 'nombre', u.nombre) order by u.id <> v_venta.ubicacion_id, u.nombre)
        from public.ubicaciones u
       where u.empresa_id = v_venta.empresa_id and u.activa and (v_admin or u.id = v_aqui)
    ), '[]'::jsonb) else '[]'::jsonb end
  );
end $$;

-- ─────────────────────────────────────────────────────────
-- LO QUE VA DE LA FACTURA AL PEDIDO
-- ─────────────────────────────────────────────────────────
/*
  Las funciones que iban de la factura a su pedido por ventas.pedido_id ahora van por
  pedidos_ubicacion.venta_id, que en una factura normal de pedido es exactamente lo mismo
  (un pedido) y en una consolidada son sus envíos. Fuera de esa unión, el código es el de
  su última versión, sin cambios.
*/

-- resumen_de_pedido() (0045) con el consolidado del envío, si lo tiene.
create or replace function public.resumen_de_pedido(p_pedido uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'pedido_id',      p.id,
    'numero',         p.numero,
    'estado',         p.estado,
    'origen_id',      p.origen_id,
    'origen',         o.nombre,
    'destino_id',     p.destino_id,
    'destino',        d.nombre,
    'cliente_id',     p.cliente_id,
    'nombre_cliente', p.nombre_cliente,
    'forma_pago',     p.forma_pago,
    'subtotal',       p.subtotal,
    'isv',            p.isv,
    'tasa_isv',       p.tasa_isv,
    'total',          p.total,
    'cobrado',        p.cobrado,
    'saldo',          p.total - p.cobrado,
    'cargo',          p.cargo_por_medio,
    'entregado_en',   p.entregado_en,
    'venta_id',       p.venta_id,
    'numero_factura', v.numero_factura,
    'facturado_en',   p.facturado_en
  ) || coalesce(public.consolidado_del_envio(p.id), '{}'::jsonb)
    from public.pedidos_ubicacion p
    join public.ubicaciones o on o.id = p.origen_id
    join public.ubicaciones d on d.id = p.destino_id
    left join public.ventas v on v.id = p.venta_id
   where p.id = p_pedido
$$;


-- bandeja_de_pedidos() (0045) con el consolidado de cada envío, si lo tiene.
create or replace function public.bandeja_de_pedidos(p_vista text default 'recibidos', p_estado text default 'pendiente')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(p_vista, '') not in ('recibidos', 'enviados') then
    raise exception 'Bandeja desconocida: %', p_vista using errcode = 'PI001';
  end if;

  if coalesce(p_estado, '') not in ('pendiente', 'facturado', 'por_resolver', 'cancelado', 'todos') then
    raise exception 'Estado desconocido: %', p_estado using errcode = 'PI001';
  end if;

  return coalesce((
    select jsonb_agg(x.fila order by x.entregado_en desc)
      from (
        select p.entregado_en,
               jsonb_build_object(
                 'pedido_id', p.id,
                 'numero', p.numero,
                 'estado', p.estado,
                 'origen_id', p.origen_id,
                 'origen', o.nombre,
                 'destino_id', p.destino_id,
                 'destino', d.nombre,
                 'nombre_cliente', p.nombre_cliente,
                 'forma_pago', p.forma_pago,
                 'total', p.total,
                 'cobrado', p.cobrado,
                 'saldo', p.total - p.cobrado,
                 'entregado_en', p.entregado_en,
                 'entregado_por', p.entregado_por_nombre,
                 'facturado_en', p.facturado_en,
                 'numero_factura', v.numero_factura,
                 'leido', exists (
                   select 1 from public.pedido_lecturas r
                    where r.pedido_id = p.id and r.usuario_id = public.usuario_actual()
                 )
               ) || coalesce(public.consolidado_del_envio(p.id), '{}'::jsonb) as fila
          from public.pedidos_de_la_bandeja(p_vista) p
          join public.ubicaciones o on o.id = p.origen_id
          join public.ubicaciones d on d.id = p.destino_id
          left join public.ventas v on v.id = p.venta_id
         where p_estado = 'todos' or p.estado = p_estado
         order by p.entregado_en desc
         limit 300
      ) x
  ), '[]'::jsonb);
end $$;


-- dinero_de_la_venta() (0052): los cobros de todos los envíos de la factura.
create or replace function public.dinero_de_la_venta(p_venta uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with
  v as (select * from public.ventas where id = p_venta),
  dev as (
    select coalesce(sum(valor), 0) as valor, coalesce(sum(cargo), 0) as cargo,
           coalesce(sum(ajuste_credito), 0) as ajuste, coalesce(sum(a_favor), 0) as a_favor
      from public.devoluciones_de_venta where venta_id = p_venta
  ),
  reemb as (select medio, sum(importe) as importe from public.reembolsos_de_venta where venta_id = p_venta group by medio),
  cobros as (
    select c.medio, sum(c.monto + c.cargo) as cobrado
      from public.cobros_por_medio c, v
     where c.venta_id = v.id
        or c.pedido_id in (select p.id from public.pedidos_ubicacion p where p.venta_id = v.id)
     group by c.medio
  ),
  medios as (
    select m.medio,
           coalesce(c.cobrado, case when m.medio = 'efectivo' and not exists (select 1 from cobros) and v.forma_pago = 'contado'
                                    then v.total + v.cargo_por_medio else 0 end) as cobrado,
           coalesce(r.importe, 0) as reembolsado
      from unnest(array['efectivo', 'transferencia', 'tarjeta', 'enlace']) as m (medio)
      cross join v
      left join cobros c on c.medio = m.medio
      left join reemb r on r.medio = m.medio
  ),
  pagado as (
    select coalesce(sum(a.monto) filter (where a.devolucion_id is null), 0) as real,
           coalesce(sum(a.monto), 0) as todo
      from public.abonos a where a.venta_id = p_venta
  )
  select jsonb_build_object(
    'total', v.total, 'cargo_original', v.cargo_por_medio, 'forma_pago', v.forma_pago,
    'devuelto', dev.valor, 'cargo_devuelto', dev.cargo,
    'neto', v.total - dev.valor,
    'pagado', case when v.forma_pago = 'contado' then v.total + v.cargo_por_medio else pagado.real end,
    'saldo', case when v.forma_pago = 'credito' and v.estado <> 'anulada' then greatest(round(v.total - pagado.todo, 2), 0) else 0 end,
    'ajuste_credito', dev.ajuste, 'a_favor', dev.a_favor,
    'reembolsado', coalesce((select sum(importe) from reemb), 0),
    'pendiente', dev.a_favor - coalesce((select sum(importe) from reemb), 0),
    'medios', (select jsonb_agg(jsonb_build_object('medio', medio, 'cobrado', cobrado, 'reembolsado', reembolsado)
                                order by array_position(array['efectivo', 'transferencia', 'tarjeta', 'enlace'], medio))
                 from medios where cobrado > 0 or reembolsado > 0)
  )
    from v, dev, pagado
$$;


-- caja_de_pedidos_del_dia() (0046): una fila por factura, con todos sus envíos.
create or replace function public.caja_de_pedidos_del_dia(p_desde timestamptz, p_hasta timestamptz, p_ubicacion uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  p_empresa uuid := public.empresa_del_usuario();
begin
  if p_empresa is null or not coalesce(public.usuario_es_admin(), false) then
    raise exception 'La caja por ubicación es solo para administradores' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'cobros', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'id', c.id, 'fecha', c.fecha, 'ubicacion_id', c.ubicacion_id, 'ubicacion', u.nombre,
                 'usuario_id', c.usuario_id, 'medio', c.medio, 'monto', c.monto, 'cargo', c.cargo, 'tasa', c.tasa_cargo,
                 'referencia', c.referencia, 'pedido_id', p.id, 'pedido', p.numero, 'forma_pago', p.forma_pago,
                 'destino', d.nombre, 'cliente', p.nombre_cliente, 'factura', v.numero_factura
               )
               order by c.fecha, c.id
             )
        from public.cobros_por_medio c
        join public.pedidos_ubicacion p on p.id = c.pedido_id
        join public.ubicaciones d on d.id = p.destino_id
        left join public.ubicaciones u on u.id = c.ubicacion_id
        left join public.ventas v on v.id = p.venta_id
       where c.empresa_id = p_empresa
         and c.fecha >= p_desde and c.fecha < p_hasta
         and (p_ubicacion is null or c.ubicacion_id = p_ubicacion)
    ), '[]'::jsonb),
    'facturas', coalesce((
      select jsonb_agg(jsonb_build_object('venta_id', v.id, 'ubicacion_id', v.ubicacion_id, 'total', v.total, 'cargo', v.cargo_por_medio,
                                          'pedido', e.pedido, 'cobrado_en', e.cobrado_en))
        from public.ventas v
        cross join lateral (
          select string_agg(p.numero, ', ' order by p.correlativo) as pedido,
                 string_agg(distinct o.nombre, ', ') as cobrado_en
            from public.pedidos_ubicacion p
            join public.ubicaciones o on o.id = p.origen_id
           where p.venta_id = v.id
        ) e
       where v.empresa_id = p_empresa
         and e.pedido is not null
         and v.estado <> 'anulada' and v.forma_pago = 'contado'
         and v.fecha >= p_desde and v.fecha < p_hasta
         and (p_ubicacion is null or v.ubicacion_id = p_ubicacion)
    ), '[]'::jsonb),
    'primas', coalesce((
      select jsonb_agg(jsonb_build_object('abono_id', a.id, 'pago_id', g.id, 'ubicacion_id', g.ubicacion_id, 'usuario_id', a.usuario_id,
                                          'monto', a.monto, 'cargo', g.cargo_por_medio, 'pedido_id', g.pedido_id))
        from public.abonos a
        join public.pagos g on g.id = a.pago_id
       where a.empresa_id = p_empresa
         and g.pedido_id is not null and g.estado = 'aplicado'
         and a.fecha >= p_desde and a.fecha < p_hasta
         and (p_ubicacion is null or g.ubicacion_id = p_ubicacion)
    ), '[]'::jsonb),
    'liquidaciones', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'id', l.id, 'numero', l.numero, 'fecha_efectiva', l.fecha_efectiva, 'estado', l.estado,
                 'origen', o.nombre, 'destino', d.nombre, 'monto', l.monto, 'metodo', l.metodo, 'referencia', l.referencia,
                 'registrada_por', l.registrada_por_nombre, 'resuelta_por', l.resuelta_por_nombre
               )
               order by l.correlativo
             )
        from public.liquidaciones_ubicacion l
        join public.ubicaciones o on o.id = l.origen_id
        join public.ubicaciones d on d.id = l.destino_id
       where l.empresa_id = p_empresa
         and l.fecha_efectiva = (p_desde at time zone 'America/Tegucigalpa')::date
         and (p_ubicacion is null or p_ubicacion in (l.origen_id, l.destino_id))
    ), '[]'::jsonb),
    'saldos', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.origen, x.destino)
        from (
          select s.origen_id, o.nombre as origen, s.destino_id, d.nombre as destino,
                 sum(s.efectivo) as efectivo, sum(s.por_confirmar) as por_confirmar,
                 sum(s.liquidado) as liquidado, sum(s.pendiente) as pendiente
            from public.saldos_de_pedidos(p_empresa) s
            join public.ubicaciones o on o.id = s.origen_id
            join public.ubicaciones d on d.id = s.destino_id
           where s.efectivo > 0
             and (p_ubicacion is null or p_ubicacion in (s.origen_id, s.destino_id))
           group by s.origen_id, o.nombre, s.destino_id, d.nombre
        ) x
    ), '[]'::jsonb)
  );
end $$;


-- reporte_medios_de_caja_base() (la de la 0046, renombrada en la 0048): el medio de cada envío de la factura.
create or replace function public.reporte_medios_de_caja_base(p_dia date default null, p_ubicacion uuid default null)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_base   jsonb := public.reporte_medios_de_pago(p_dia, p_ubicacion);
  v_dia    date := coalesce(p_dia, (now() at time zone 'America/Tegucigalpa')::date);
  v_caja   jsonb;
  v_cobros jsonb;
  v_quitar jsonb;
  v_t      jsonb := v_base->'totales';
  v_monto  numeric;
  v_cargo  numeric;
  v_menos  numeric;
begin
  v_caja := public.caja_de_pedidos_del_dia(
    v_dia::timestamp at time zone 'America/Tegucigalpa',
    (v_dia + 1)::timestamp at time zone 'America/Tegucigalpa',
    p_ubicacion);

  v_cobros := v_caja->'cobros';

  -- Lo que el reporte base contaba «sin registrar» y es de pedidos: facturas de contado y primas.
  v_quitar := coalesce((
    select jsonb_agg(jsonb_build_object('ubicacion_id', f->>'ubicacion_id', 'monto', (f->>'total')::numeric))
      from jsonb_array_elements(v_caja->'facturas') f
     where not exists (select 1 from public.cobros_por_medio c where c.venta_id = (f->>'venta_id')::uuid)
  ), '[]'::jsonb) || coalesce((
    select jsonb_agg(jsonb_build_object('ubicacion_id', p->>'ubicacion_id', 'monto', (p->>'monto')::numeric))
      from jsonb_array_elements(v_caja->'primas') p
     where not exists (select 1 from public.cobros_por_medio c where c.pago_id = (p->>'pago_id')::uuid)
  ), '[]'::jsonb);

  v_monto := public.sumar_de(v_cobros, 'monto');
  v_cargo := public.sumar_de(v_cobros, 'cargo');
  v_menos := public.sumar_de(v_quitar, 'monto');

  v_t := v_t || jsonb_build_object(
    'total', (v_t->>'total')::numeric - v_menos + v_monto,
    'registrado', (v_t->>'registrado')::numeric + v_monto,
    'sin_registrar', (v_t->>'sin_registrar')::numeric - v_menos,
    'cargos', (v_t->>'cargos')::numeric + v_cargo,
    'total_cobrado', (v_t->>'total_cobrado')::numeric - v_menos + v_monto + v_cargo,
    'por_cuenta_de_otras', v_monto
  );

  return v_base || jsonb_build_object(
    'totales', v_t,

    'por_medio', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.orden)
        from (
          select medio, sum(operaciones)::int as operaciones, sum(monto) as monto, sum(cargo) as cargo,
                 sum(monto) + sum(cargo) as total_cobrado,
                 array_position(array['efectivo', 'transferencia', 'tarjeta', 'enlace', 'sin_registrar'], medio) as orden
            from (
              select m->>'medio' as medio, (m->>'operaciones')::numeric as operaciones, (m->>'monto')::numeric as monto, (m->>'cargo')::numeric as cargo
                from jsonb_array_elements(v_base->'por_medio') m
              union all
              select 'sin_registrar', -1, -(q->>'monto')::numeric, 0 from jsonb_array_elements(v_quitar) q
              union all
              select c->>'medio', 1, (c->>'monto')::numeric, (c->>'cargo')::numeric from jsonb_array_elements(v_cobros) c
            ) todo
           group by medio
          having sum(operaciones) > 0 or sum(monto) <> 0
        ) x
    ), '[]'::jsonb),

    'por_ubicacion', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.total desc, x.ubicacion)
        from (
          select t.ubicacion_id, coalesce(u.nombre, 'Sin ubicación') as ubicacion,
                 sum(t.efectivo) as efectivo, sum(t.transferencia) as transferencia, sum(t.tarjeta) as tarjeta,
                 sum(t.enlace) as enlace, sum(t.sin_registrar) as sin_registrar,
                 sum(t.efectivo + t.transferencia + t.tarjeta + t.enlace + t.sin_registrar) as total,
                 sum(t.cargo) as cargo, sum(t.por_cuenta_de_otras) as por_cuenta_de_otras
            from (
              select (b->>'ubicacion_id')::uuid as ubicacion_id, (b->>'efectivo')::numeric as efectivo, (b->>'transferencia')::numeric as transferencia,
                     (b->>'tarjeta')::numeric as tarjeta, (b->>'enlace')::numeric as enlace, (b->>'sin_registrar')::numeric as sin_registrar,
                     (b->>'cargo')::numeric as cargo, 0::numeric as por_cuenta_de_otras
                from jsonb_array_elements(v_base->'por_ubicacion') b
              union all
              select (q->>'ubicacion_id')::uuid, 0, 0, 0, 0, -(q->>'monto')::numeric, 0, 0 from jsonb_array_elements(v_quitar) q
              union all
              select (c->>'ubicacion_id')::uuid,
                     case when c->>'medio' = 'efectivo' then (c->>'monto')::numeric else 0 end,
                     case when c->>'medio' = 'transferencia' then (c->>'monto')::numeric else 0 end,
                     case when c->>'medio' = 'tarjeta' then (c->>'monto')::numeric else 0 end,
                     case when c->>'medio' = 'enlace' then (c->>'monto')::numeric else 0 end,
                     0, (c->>'cargo')::numeric, (c->>'monto')::numeric
                from jsonb_array_elements(v_cobros) c
            ) t
            left join public.ubicaciones u on u.id = t.ubicacion_id
           group by t.ubicacion_id, u.nombre
          having sum(t.efectivo + t.transferencia + t.tarjeta + t.enlace + t.sin_registrar) <> 0 or sum(t.cargo) <> 0
        ) x
    ), '[]'::jsonb),

    -- El medio de una factura de pedido es el de su cobro en origen; el de la prima, igual.
    'por_venta', (v_base->'por_venta') || coalesce((
      select jsonb_object_agg(f->>'venta_id', (
               select jsonb_agg(jsonb_build_object('medio', c.medio, 'monto', c.monto, 'cargo', c.cargo, 'tasa', c.tasa_cargo, 'referencia', c.referencia) order by c.medio)
                 from public.cobros_por_medio c
                 join public.pedidos_ubicacion p on p.id = c.pedido_id
                where p.venta_id = (f->>'venta_id')::uuid
             ))
        from jsonb_array_elements(v_caja->'facturas') f
       where exists (select 1 from public.pedidos_ubicacion p join public.cobros_por_medio c on c.pedido_id = p.id where p.venta_id = (f->>'venta_id')::uuid)
    ), '{}'::jsonb),

    'cobros_de_pedidos', v_cobros
  );
end $$;
