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

