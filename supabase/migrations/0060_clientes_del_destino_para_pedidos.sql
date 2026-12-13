-- Clientes y precios del destino para enviar un pedido interubicación.
--
-- Con la 0059 cada ubicación ve solo su cartera. El cliente de un pedido es de la cartera
-- de la ubicación que factura (el destino), así que desde el origen solo se le podía
-- identificar por su RTN exacto: el vendedor no veía a los clientes del destino y los que
-- no tienen RTN no se podían enviar. El administrador veía a todos los de la empresa,
-- también los que el destino rechaza (PI004).
--
-- Decisión del propietario (FASE B, 2026-12-13): al enviar un pedido, el selector muestra
-- la cartera activa del destino, con nombre, RTN y teléfono, para administradores y
-- vendedores por igual, y los precios que se muestran son los del destino.
--
--   clientes_para_pedido(p_destino)          id, nombre, rtn y telefono de los clientes de
--                                            la cartera activa del destino. Nada más: ni
--                                            dirección, ni correo, ni saldos, ni historial.
--   precios_de_pedido(p_cliente, p_destino)  { producto_id: precio } especiales que valen en
--                                            el destino: el de esa ubicación o, si no hay, el
--                                            general del cliente (el mismo precio_especial()
--                                            que usa entregar_pedido). Los productos sin
--                                            precio especial van al precio del catálogo.
--
-- Las dos validan en la base lo mismo que entregar_pedido() exige para enviar: usuario
-- activo que no debe cambiar su contraseña, que no sea contador, con «pos», con una
-- ubicación asignada y activa (el origen), y un destino de su empresa, activo, que factura
-- y distinto del origen. precios_de_pedido exige además que el cliente esté en la cartera
-- activa del destino. Un cliente «activo» es uno con su asociación activa en esa cartera:
-- la tabla de clientes no tiene otro estado.
--
-- Solo leen. No asocian el cliente al origen, no dan permisos sobre las tablas, no cambian
-- políticas, no anotan nada en la bitácora (el pedido que se entregue ya registra cliente,
-- usuario y origen) y no tocan buscar_cliente_por_rtn(), entregar_pedido() ni ninguna otra
-- función: la aplicación anterior sigue funcionando igual. PI004 sigue protegiendo la
-- entrega del pedido.
--
-- Errores: 42501 sin permiso; PI002 sin ubicación de origen o desactivada; PI003 destino
-- que no existe en la empresa, desactivado, que no factura o igual al origen; PI004 el
-- cliente no es de la cartera del destino.
--
-- No cambia ningún dato. Idempotente.

-- ─────────────────────────────────────────────────────────
-- QUIÉN PUEDE PREPARAR UN PEDIDO PARA ESE DESTINO
-- ─────────────────────────────────────────────────────────
/*
  La empresa de quien llama si puede enviar un pedido a p_destino; si no, el error que
  daría entregar_pedido(). No la ejecuta la sesión: la usan las dos funciones de abajo.
*/
create or replace function public.empresa_para_pedido_a(p_destino uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_usuario public.usuarios;
  v_origen  public.ubicaciones;
  v_destino public.ubicaciones;
begin
  select u.* into v_usuario
    from public.usuarios u
   where u.auth_id = auth.uid()
     and u.activo
     and not u.debe_cambiar_contrasena
   limit 1;

  if v_usuario.id is null or v_usuario.rol = 'contador' or not public.usuario_tiene_permiso('pos') then
    raise exception 'No tienes permiso para enviar pedidos' using errcode = '42501';
  end if;

  if v_usuario.ubicacion_id is null then
    raise exception 'No tienes una ubicación asignada: el pedido sale de la ubicación donde trabajas'
      using errcode = 'PI002';
  end if;

  select o.* into v_origen
    from public.ubicaciones o
   where o.id = v_usuario.ubicacion_id and o.empresa_id = v_usuario.empresa_id;

  if v_origen.id is null or not v_origen.activa then
    raise exception 'Tu ubicación está desactivada y no puede enviar pedidos' using errcode = 'PI002';
  end if;

  select d.* into v_destino
    from public.ubicaciones d
   where d.id = p_destino and d.empresa_id = v_usuario.empresa_id;

  if v_destino.id is null then
    raise exception 'La ubicación destino no existe en tu empresa' using errcode = 'PI003';
  end if;

  if v_destino.id = v_origen.id then
    raise exception 'El pedido se envía a otra ubicación. Para vender aquí, genera la factura normal'
      using errcode = 'PI003';
  end if;

  if not v_destino.activa or not v_destino.vende then
    raise exception 'La ubicación «%» no puede facturar pedidos: elige otra', v_destino.nombre
      using errcode = 'PI003';
  end if;

  return v_usuario.empresa_id;
end $$;

revoke execute on function public.empresa_para_pedido_a(uuid) from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────
-- LOS CLIENTES DEL DESTINO
-- ─────────────────────────────────────────────────────────
/* La cartera activa del destino, con lo justo para elegir al cliente. */
create or replace function public.clientes_para_pedido(p_destino uuid)
returns table (id uuid, nombre text, rtn text, telefono text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_empresa uuid := public.empresa_para_pedido_a(p_destino);
begin
  return query
    select c.id, c.nombre, coalesce(c.rtn, ''), coalesce(c.telefono, '')
      from public.clientes c
      join public.clientes_ubicaciones cu
        on cu.cliente_id = c.id and cu.ubicacion_id = p_destino and cu.empresa_id = v_empresa and cu.activa
     where c.empresa_id = v_empresa
     order by c.nombre, c.id;
end $$;

revoke execute on function public.clientes_para_pedido(uuid) from public, anon;
grant execute on function public.clientes_para_pedido(uuid) to authenticated;

-- ─────────────────────────────────────────────────────────
-- SUS PRECIOS EN EL DESTINO
-- ─────────────────────────────────────────────────────────
/*
  Los precios especiales del cliente que valen en el destino: el de esa ubicación o el
  general. Los de otras ubicaciones no salen nunca.
*/
create or replace function public.precios_de_pedido(p_cliente uuid, p_destino uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_empresa uuid := public.empresa_para_pedido_a(p_destino);
begin
  if not exists (
    select 1 from public.clientes_ubicaciones cu
     where cu.cliente_id = p_cliente and cu.ubicacion_id = p_destino and cu.empresa_id = v_empresa and cu.activa
  ) then
    raise exception 'El cliente no pertenece a la cartera de la ubicación que factura el pedido'
      using errcode = 'PI004';
  end if;

  return coalesce((
    select jsonb_object_agg(x.producto_id, public.precio_especial(v_empresa, p_cliente, x.producto_id, p_destino))
      from (select e.producto_id from public.precios_por_cliente e
             where e.cliente_id = p_cliente and e.empresa_id = v_empresa
            union
            select u.producto_id from public.precios_por_ubicacion u
             where u.cliente_id = p_cliente and u.empresa_id = v_empresa and u.ubicacion_id = p_destino) x
  ), '{}'::jsonb);
end $$;

revoke execute on function public.precios_de_pedido(uuid, uuid) from public, anon;
grant execute on function public.precios_de_pedido(uuid, uuid) to authenticated;
