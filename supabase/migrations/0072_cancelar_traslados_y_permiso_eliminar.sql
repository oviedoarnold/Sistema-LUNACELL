-- Cancelar traslados sin recibir (con motivo) y permiso aparte para eliminar productos (0072).
--
-- A. CANCELAR UN TRASLADO
-- La 0056 dejó los traslados sin anulación: si quien envía se equivoca, la mercadería ya
-- salió del origen y queda detenida. Ahora un traslado PENDIENTE o CON INCIDENCIA se
-- puede cancelar (cancelar_traslado):
-- - quién: desde el origen, quien lo envió; desde el destino, quien hoy puede recibirlo
--   (receptor_de_traslado); el administrador, siempre. El contador, nunca. La identidad
--   sale de la sesión, nunca de un parámetro;
-- - motivo obligatorio de 5 a 500 caracteres; se guarda con quién, cuándo y desde qué
--   lado (origen, destino o administrador), y no se cambia después;
-- - en la misma transacción vuelve al origen lo enviado, una sola vez, con su propio
--   movimiento «traslado_cancelado» (ni compra, ni venta, ni entrada manual). El destino
--   no cambia. Antes se comprueba la huella del contenido, como al confirmar;
-- - el traslado se bloquea primero: si uno confirma y otro cancela a la vez, gana el
--   primero y el otro recibe un mensaje claro. Repetir la misma cancelación responde lo
--   mismo con repetida = true y no devuelve dos veces;
-- - un origen desactivado no recibe la devolución: hay que reactivarlo.
-- Uno recibido, «aplicado» (de antes de la 0056) o ya cancelado no se cancela.
--
-- confirmar_recepcion_traslado() y reportar_incidencia_traslado() son las de la 0056 con un
-- solo cambio: ante un traslado cancelado responden LT020 con un mensaje claro, en vez del
-- de los traslados «aplicados».
--
-- B. ELIMINAR PRODUCTOS
-- Permiso nuevo «Eliminar productos» (products-delete). Eliminar un producto es pasarlo de
-- activo a inactivo; desde ahora la base lo exige: sin el permiso, ese cambio se rechaza
-- con 42501 aunque se use una versión anterior de la aplicación. Editar el producto no
-- cambia. Al instalar no se escribe ningún permiso: el administrador ya tiene todos
-- (usuario_tiene_permiso), y nadie más lo recibe solo.
--
-- Errores nuevos: LT017 ya cancelado (por otro o con otro motivo); LT018 motivo no válido;
-- LT019 origen desactivado; LT020 el traslado fue cancelado. Siguen LT010, LT011, LT014 y
-- 42501.
--
-- Lo que NO hace: no cambia ventas, facturas, precios, pedidos ni traslados recibidos, ni
-- los movimientos ya escritos, ni registrar_traslado(). No escribe datos. Idempotente.

-- ─────────────────────────────────────────────────────────
-- LA CANCELACIÓN EN LA CABECERA
-- ─────────────────────────────────────────────────────────
alter table public.traslados add column if not exists cancelado_por uuid references public.usuarios (id) on delete set null;
alter table public.traslados add column if not exists cancelado_por_nombre text;
alter table public.traslados add column if not exists cancelado_en timestamptz;
alter table public.traslados add column if not exists cancelado_lado text;
alter table public.traslados add column if not exists motivo_cancelacion text;

alter table public.traslados drop constraint if exists traslados_estado_check;
alter table public.traslados add constraint traslados_estado_check
  check (estado in ('aplicado', 'pendiente', 'con_incidencia', 'recibido', 'cancelado'));

alter table public.traslados drop constraint if exists traslados_cancelacion_coherente;
alter table public.traslados add constraint traslados_cancelacion_coherente
  check ((estado = 'cancelado') = (cancelado_en is not null)
         and (cancelado_en is null) = (cancelado_por_nombre is null)
         and (cancelado_en is null) = (cancelado_lado is null)
         and (cancelado_en is null) = (motivo_cancelacion is null)
         and (cancelado_lado is null or cancelado_lado in ('origen', 'destino', 'administrador'))
         and (motivo_cancelacion is null or char_length(btrim(motivo_cancelacion)) between 5 and 500));

-- ─────────────────────────────────────────────────────────
-- LA PROTECCIÓN DEL TRASLADO
-- ─────────────────────────────────────────────────────────
/*
  La de la 0056, con la cancelación: pendiente → cancelado y con incidencia →
  cancelado. Lo cancelado ya no cambia, y la cancelación se escribe una sola vez,
  al cancelar. Todo lo demás es igual.
*/
create or replace function public.traslado_protegido()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.estado <> 'pendiente' or new.unidades is null or new.contenido_huella is null
       or new.recibido_en is not null or new.incidencia is not null or new.confirmacion_administrativa
       or new.cancelado_en is not null or new.motivo_cancelacion is not null then
      raise exception 'Un traslado nuevo nace pendiente, con su contenido y sin recepción' using errcode = '42501';
    end if;

    return new;
  end if;

  if new.id is distinct from old.id or new.empresa_id is distinct from old.empresa_id
     or new.origen_id is distinct from old.origen_id or new.destino_id is distinct from old.destino_id
     or new.nota is distinct from old.nota or new.clave_idempotencia is distinct from old.clave_idempotencia
     or new.creado_en is distinct from old.creado_en
     or new.unidades is distinct from old.unidades or new.contenido_huella is distinct from old.contenido_huella
     or (new.usuario_id is distinct from old.usuario_id and new.usuario_id is not null)
     or (new.recibido_por is distinct from old.recibido_por and new.recibido_por is not null and old.estado = 'recibido')
     or (new.incidencia_por is distinct from old.incidencia_por and new.incidencia_por is not null and old.incidencia is not null)
     or (new.cancelado_por is distinct from old.cancelado_por and new.cancelado_por is not null and old.estado = 'cancelado') then
    raise exception 'Lo enviado en el traslado % no se puede cambiar', old.numero using errcode = '42501';
  end if;

  if new.estado is distinct from old.estado
     and (old.estado, new.estado) not in (('pendiente', 'con_incidencia'), ('pendiente', 'recibido'), ('con_incidencia', 'recibido'),
                                          ('pendiente', 'cancelado'), ('con_incidencia', 'cancelado')) then
    raise exception 'El traslado % no puede pasar de % a %', old.numero, old.estado, new.estado using errcode = '42501';
  end if;

  -- La recepción se escribe solo al recibir; la incidencia, solo al reportarla.
  if (new.estado = old.estado or new.estado <> 'recibido')
     and (new.recibido_en is distinct from old.recibido_en or new.recibido_por_nombre is distinct from old.recibido_por_nombre
          or new.confirmacion_administrativa is distinct from old.confirmacion_administrativa
          or new.observacion_recepcion is distinct from old.observacion_recepcion
          or (new.recibido_por is distinct from old.recibido_por and new.recibido_por is not null)) then
    raise exception 'La recepción del traslado % no se puede cambiar', old.numero using errcode = '42501';
  end if;

  if (new.estado = old.estado or new.estado <> 'con_incidencia')
     and (new.incidencia is distinct from old.incidencia or new.incidencia_en is distinct from old.incidencia_en
          or new.incidencia_por_nombre is distinct from old.incidencia_por_nombre
          or (new.incidencia_por is distinct from old.incidencia_por and new.incidencia_por is not null)) then
    raise exception 'La incidencia del traslado % no se puede cambiar', old.numero using errcode = '42501';
  end if;

  -- La cancelación, solo al cancelar.
  if (new.estado = old.estado or new.estado <> 'cancelado')
     and (new.cancelado_en is distinct from old.cancelado_en or new.cancelado_por_nombre is distinct from old.cancelado_por_nombre
          or new.cancelado_lado is distinct from old.cancelado_lado
          or new.motivo_cancelacion is distinct from old.motivo_cancelacion
          or (new.cancelado_por is distinct from old.cancelado_por and new.cancelado_por is not null)) then
    raise exception 'La cancelación del traslado % no se puede cambiar', old.numero using errcode = '42501';
  end if;

  return new;
end $$;

revoke execute on function public.traslado_protegido() from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────
-- EL MOVIMIENTO DE LA CANCELACIÓN
-- ─────────────────────────────────────────────────────────
alter table public.movimientos_inventario drop constraint if exists movimientos_inventario_tipo_check;
alter table public.movimientos_inventario add constraint movimientos_inventario_tipo_check
  check (tipo in (
    'entrada', 'salida', 'ajuste', 'devolucion',
    'traslado_salida', 'traslado_entrada',
    'anulacion_venta',
    'entrega_pedido',
    'regalia',
    'traslado_cancelado'
  ));

-- Lo que vuelve al origen siempre entra (cantidad positiva), por un traslado y sin venta.
alter table public.movimientos_inventario drop constraint if exists movimientos_traslado_cancelado;
alter table public.movimientos_inventario add constraint movimientos_traslado_cancelado
  check (tipo <> 'traslado_cancelado' or (traslado_id is not null and venta_id is null and cantidad > 0));

-- Una sola devolución por producto de cada traslado.
create unique index if not exists movimientos_traslado_cancelado_una_vez
  on public.movimientos_inventario (traslado_id, producto_id) where tipo = 'traslado_cancelado';

-- ─────────────────────────────────────────────────────────
-- QUIÉN CANCELA
-- ─────────────────────────────────────────────────────────
/*
  Quién puede cancelar este traslado y desde qué lado. Devuelve el usuario de la
  sesión y el lado, o falla con 42501:
  - el administrador, siempre, como «administrador»;
  - quien lo envió, como «origen»;
  - quien hoy puede recibirlo, como «destino»: las mismas reglas de
    receptor_de_traslado(), que se llama tal cual.
  El contador nunca; la identidad sale de auth.uid().
*/
create or replace function public.cancelador_de_traslado(p_traslado public.traslados, out usuario public.usuarios, out lado text)
language plpgsql
stable
set search_path = ''
as $$
begin
  select u.* into usuario
    from public.usuarios u
   where u.auth_id = auth.uid() and u.activo and not u.debe_cambiar_contrasena
   limit 1;

  if usuario.id is null or usuario.rol = 'contador' or usuario.empresa_id is distinct from p_traslado.empresa_id then
    raise exception 'No tienes permiso para cancelar traslados' using errcode = '42501';
  end if;

  if usuario.rol = 'admin' then
    lado := 'administrador';
    return;
  end if;

  if usuario.id = p_traslado.usuario_id then
    lado := 'origen';
    return;
  end if;

  begin
    usuario := public.receptor_de_traslado(p_traslado);
  exception
    when sqlstate '42501' then
      raise exception 'Solo cancelan este traslado quien lo envió, quien puede recibirlo o el administrador' using errcode = '42501';
  end;

  lado := 'destino';
end $$;

revoke execute on function public.cancelador_de_traslado(public.traslados) from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────
-- CANCELAR
-- ─────────────────────────────────────────────────────────
/*
  1. Bloquea el traslado: una confirmación y una cancelación a la vez se
     ordenan, y la segunda encuentra el traslado ya resuelto.
  2. Quién cancela y desde qué lado, desde la sesión. Si ya estaba cancelado por
     él con el mismo motivo, responde lo mismo con repetida = true.
  3. Solo pendiente o con incidencia; motivo de 5 a 500; origen activo; el
     contenido tiene que ser el que se envió.
  4. Bloquea las celdas del origen en el orden global (producto, ubicación),
     devuelve lo enviado, anota «traslado_cancelado» con quién y deja el traslado
     cancelado. El destino no cambia.
  Todo en una transacción: o se cancela entero o no se cancela nada.
*/
create or replace function public.cancelar_traslado(
  p_traslado uuid,
  p_motivo   text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_traslado   public.traslados;
  v_cancelador record;
  v_origen     public.ubicaciones;
  v_motivo     text := btrim(coalesce(p_motivo, ''));
  v_contenido  record;
  v_item       record;
begin
  select t.* into v_traslado
    from public.traslados t
   where t.id = p_traslado and t.empresa_id = public.empresa_del_usuario()
     for update;

  if v_traslado.id is null then
    raise exception 'No se encontró el traslado' using errcode = 'LT010';
  end if;

  select * into v_cancelador from public.cancelador_de_traslado(v_traslado);

  if v_traslado.estado = 'cancelado' then
    if v_traslado.cancelado_por = (v_cancelador.usuario).id and v_traslado.motivo_cancelacion = v_motivo then
      return jsonb_build_object(
        'traslado_id', v_traslado.id, 'numero', v_traslado.numero, 'estado', v_traslado.estado,
        'cancelado_en', v_traslado.cancelado_en, 'cancelado_por_nombre', v_traslado.cancelado_por_nombre,
        'cancelado_lado', v_traslado.cancelado_lado, 'motivo_cancelacion', v_traslado.motivo_cancelacion,
        'unidades', v_traslado.unidades, 'repetida', true
      );
    end if;

    raise exception 'El traslado % ya fue cancelado por %', v_traslado.numero, v_traslado.cancelado_por_nombre
      using errcode = 'LT017';
  end if;

  if v_traslado.estado = 'recibido' then
    raise exception 'El traslado % ya se recibió en su destino: no se puede cancelar', v_traslado.numero
      using errcode = 'LT011';
  end if;

  if v_traslado.estado not in ('pendiente', 'con_incidencia') then
    raise exception 'El traslado % se aplicó antes del control de recepción: no se puede cancelar', v_traslado.numero
      using errcode = 'LT011';
  end if;

  if char_length(v_motivo) not between 5 and 500 then
    raise exception 'Escribe el motivo de la cancelación en 5 a 500 caracteres' using errcode = 'LT018';
  end if;

  select u.* into v_origen from public.ubicaciones u where u.id = v_traslado.origen_id;

  if not v_origen.activa then
    raise exception 'La ubicación «%» está desactivada: reactívala para cancelar el traslado %', v_origen.nombre, v_traslado.numero
      using errcode = 'LT019';
  end if;

  select * into v_contenido from public.contenido_de_traslado(v_traslado.id);

  if v_contenido.unidades is distinct from v_traslado.unidades or v_contenido.huella is distinct from v_traslado.contenido_huella then
    raise exception 'El contenido del traslado % cambió desde el envío; no se puede cancelar. Comunícate con el administrador.', v_traslado.numero
      using errcode = 'LT014';
  end if;

  insert into public.inventario_ubicacion (empresa_id, ubicacion_id, producto_id, cantidad)
  select v_traslado.empresa_id, v_traslado.origen_id, d.producto_id, 0
    from public.traslado_detalle d
   where d.traslado_id = v_traslado.id
   order by d.producto_id
  on conflict (ubicacion_id, producto_id) do nothing;

  perform 1
     from public.inventario_ubicacion iu
    where iu.ubicacion_id = v_traslado.origen_id
      and iu.producto_id in (select d.producto_id from public.traslado_detalle d where d.traslado_id = v_traslado.id)
    order by iu.producto_id, iu.ubicacion_id
      for update;

  for v_item in
    select d.producto_id, d.cantidad
      from public.traslado_detalle d
     where d.traslado_id = v_traslado.id
     order by d.producto_id
  loop
    update public.inventario_ubicacion
       set cantidad = cantidad + v_item.cantidad,
           actualizado_en = now()
     where ubicacion_id = v_traslado.origen_id
       and producto_id = v_item.producto_id;

    insert into public.movimientos_inventario (
      empresa_id, producto_id, usuario_id, venta_id, traslado_id, ubicacion_id, tipo, cantidad, motivo
    ) values (
      v_traslado.empresa_id, v_item.producto_id, (v_cancelador.usuario).id, null, v_traslado.id,
      v_traslado.origen_id, 'traslado_cancelado', v_item.cantidad, 'Cancelación del traslado ' || v_traslado.numero
    );
  end loop;

  update public.traslados
     set estado = 'cancelado',
         cancelado_por = (v_cancelador.usuario).id,
         cancelado_por_nombre = (v_cancelador.usuario).nombre,
         cancelado_en = now(),
         cancelado_lado = v_cancelador.lado,
         motivo_cancelacion = v_motivo
   where id = v_traslado.id
  returning * into v_traslado;

  return jsonb_build_object(
    'traslado_id', v_traslado.id, 'numero', v_traslado.numero, 'estado', v_traslado.estado,
    'cancelado_en', v_traslado.cancelado_en, 'cancelado_por_nombre', v_traslado.cancelado_por_nombre,
    'cancelado_lado', v_traslado.cancelado_lado, 'motivo_cancelacion', v_traslado.motivo_cancelacion,
    'unidades', v_traslado.unidades, 'repetida', false
  );
end $$;

revoke execute on function public.cancelar_traslado(uuid, text) from public, anon;
grant execute on function public.cancelar_traslado(uuid, text) to authenticated;

-- ─────────────────────────────────────────────────────────
-- RECIBIR Y REPORTAR: EL MENSAJE DEL TRASLADO CANCELADO
-- ─────────────────────────────────────────────────────────
/*
  Las mismas de la 0056. Solo se agrega, después de saber quién recibe, que un
  traslado cancelado responde LT020: si alguien canceló primero, quien confirma
  o reporta se entera de eso y no de un traslado «aplicado».
*/
create or replace function public.confirmar_recepcion_traslado(
  p_traslado    uuid,
  p_observacion text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_traslado      public.traslados;
  v_receptor      public.usuarios;
  v_destino       public.ubicaciones;
  v_origen        text;
  v_contenido     record;
  v_administrativa boolean;
  v_observacion   text;
  v_item          record;
begin
  select t.* into v_traslado
    from public.traslados t
   where t.id = p_traslado and t.empresa_id = public.empresa_del_usuario()
     for update;

  if v_traslado.id is null then
    raise exception 'No se encontró el traslado' using errcode = 'LT010';
  end if;

  v_receptor := public.receptor_de_traslado(v_traslado);

  if v_traslado.estado = 'recibido' then
    return jsonb_build_object(
      'traslado_id', v_traslado.id, 'numero', v_traslado.numero, 'estado', v_traslado.estado,
      'recibido_en', v_traslado.recibido_en, 'recibido_por_nombre', v_traslado.recibido_por_nombre,
      'confirmacion_administrativa', v_traslado.confirmacion_administrativa,
      'unidades', v_traslado.unidades, 'repetida', true
    );
  end if;

  if v_traslado.estado = 'cancelado' then
    raise exception 'El traslado % fue cancelado por %: ya no se puede recibir', v_traslado.numero, v_traslado.cancelado_por_nombre
      using errcode = 'LT020';
  end if;

  if v_traslado.estado not in ('pendiente', 'con_incidencia') then
    raise exception 'El traslado % se aplicó antes del control de recepción y no necesita confirmación', v_traslado.numero
      using errcode = 'LT011';
  end if;

  select u.* into v_destino from public.ubicaciones u where u.id = v_traslado.destino_id;

  if not v_destino.activa then
    raise exception 'La ubicación «%» está desactivada: reactívala para recibir el traslado %', v_destino.nombre, v_traslado.numero
      using errcode = 'LT012';
  end if;

  v_administrativa := v_receptor.rol = 'admin'
    and (v_receptor.ubicacion_id is distinct from v_traslado.destino_id or v_receptor.id = v_traslado.usuario_id);
  v_observacion := nullif(btrim(coalesce(p_observacion, '')), '');

  if v_administrativa and (v_observacion is null or char_length(v_observacion) not between 5 and 500) then
    raise exception 'Una confirmación administrativa necesita una observación de 5 a 500 caracteres que explique el motivo'
      using errcode = 'LT013';
  end if;

  select * into v_contenido from public.contenido_de_traslado(v_traslado.id);

  if v_contenido.unidades is distinct from v_traslado.unidades or v_contenido.huella is distinct from v_traslado.contenido_huella then
    raise exception 'El contenido del traslado % cambió desde el envío; no se puede confirmar. Comunícate con el administrador.', v_traslado.numero
      using errcode = 'LT014';
  end if;

  select u.nombre into v_origen from public.ubicaciones u where u.id = v_traslado.origen_id;

  insert into public.inventario_ubicacion (empresa_id, ubicacion_id, producto_id, cantidad)
  select v_traslado.empresa_id, v_traslado.destino_id, d.producto_id, 0
    from public.traslado_detalle d
   where d.traslado_id = v_traslado.id
   order by d.producto_id
  on conflict (ubicacion_id, producto_id) do nothing;

  perform 1
     from public.inventario_ubicacion iu
    where iu.ubicacion_id = v_traslado.destino_id
      and iu.producto_id in (select d.producto_id from public.traslado_detalle d where d.traslado_id = v_traslado.id)
    order by iu.producto_id, iu.ubicacion_id
      for update;

  for v_item in
    select d.producto_id, d.cantidad
      from public.traslado_detalle d
     where d.traslado_id = v_traslado.id
     order by d.producto_id
  loop
    update public.inventario_ubicacion
       set cantidad = cantidad + v_item.cantidad,
           actualizado_en = now()
     where ubicacion_id = v_traslado.destino_id
       and producto_id = v_item.producto_id;

    insert into public.movimientos_inventario (
      empresa_id, producto_id, usuario_id, venta_id, traslado_id, ubicacion_id, tipo, cantidad, motivo
    ) values (
      v_traslado.empresa_id, v_item.producto_id, v_receptor.id, null, v_traslado.id,
      v_traslado.destino_id, 'traslado_entrada', v_item.cantidad, 'Traslado desde ' || v_origen
    );
  end loop;

  update public.traslados
     set estado = 'recibido',
         recibido_por = v_receptor.id,
         recibido_por_nombre = v_receptor.nombre,
         recibido_en = now(),
         confirmacion_administrativa = v_administrativa,
         observacion_recepcion = case when v_administrativa then v_observacion end
   where id = v_traslado.id
  returning * into v_traslado;

  return jsonb_build_object(
    'traslado_id', v_traslado.id, 'numero', v_traslado.numero, 'estado', v_traslado.estado,
    'recibido_en', v_traslado.recibido_en, 'recibido_por_nombre', v_traslado.recibido_por_nombre,
    'confirmacion_administrativa', v_traslado.confirmacion_administrativa,
    'unidades', v_traslado.unidades, 'repetida', false
  );
end $$;

revoke execute on function public.confirmar_recepcion_traslado(uuid, text) from public, anon;
grant execute on function public.confirmar_recepcion_traslado(uuid, text) to authenticated;

create or replace function public.reportar_incidencia_traslado(
  p_traslado uuid,
  p_nota     text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_traslado  public.traslados;
  v_receptor  public.usuarios;
  v_nota      text := btrim(coalesce(p_nota, ''));
  v_contenido record;
begin
  select t.* into v_traslado
    from public.traslados t
   where t.id = p_traslado and t.empresa_id = public.empresa_del_usuario()
     for update;

  if v_traslado.id is null then
    raise exception 'No se encontró el traslado' using errcode = 'LT010';
  end if;

  v_receptor := public.receptor_de_traslado(v_traslado);

  if v_traslado.estado = 'con_incidencia' and v_traslado.incidencia = v_nota and v_traslado.incidencia_por = v_receptor.id then
    return jsonb_build_object('traslado_id', v_traslado.id, 'numero', v_traslado.numero, 'estado', v_traslado.estado,
                              'incidencia', v_traslado.incidencia, 'incidencia_en', v_traslado.incidencia_en, 'repetida', true);
  end if;

  if v_traslado.estado = 'cancelado' then
    raise exception 'El traslado % fue cancelado por %: ya no admite incidencias', v_traslado.numero, v_traslado.cancelado_por_nombre
      using errcode = 'LT020';
  end if;

  if v_traslado.estado = 'con_incidencia' then
    raise exception 'El traslado % ya tiene una incidencia', v_traslado.numero using errcode = 'LT015';
  end if;

  if v_traslado.estado <> 'pendiente' then
    raise exception 'El traslado % no está pendiente de recepción', v_traslado.numero using errcode = 'LT011';
  end if;

  if char_length(v_nota) not between 5 and 500 then
    raise exception 'Describe la incidencia en 5 a 500 caracteres' using errcode = 'LT016';
  end if;

  select * into v_contenido from public.contenido_de_traslado(v_traslado.id);

  if v_contenido.unidades is distinct from v_traslado.unidades or v_contenido.huella is distinct from v_traslado.contenido_huella then
    raise exception 'El contenido del traslado % cambió desde el envío. Comunícate con el administrador.', v_traslado.numero
      using errcode = 'LT014';
  end if;

  update public.traslados
     set estado = 'con_incidencia',
         incidencia = v_nota,
         incidencia_por = v_receptor.id,
         incidencia_por_nombre = v_receptor.nombre,
         incidencia_en = now()
   where id = v_traslado.id
  returning * into v_traslado;

  return jsonb_build_object('traslado_id', v_traslado.id, 'numero', v_traslado.numero, 'estado', v_traslado.estado,
                            'incidencia', v_traslado.incidencia, 'incidencia_en', v_traslado.incidencia_en, 'repetida', false);
end $$;

revoke execute on function public.reportar_incidencia_traslado(uuid, text) from public, anon;
grant execute on function public.reportar_incidencia_traslado(uuid, text) to authenticated;

-- ─────────────────────────────────────────────────────────
-- EL PERMISO PARA ELIMINAR PRODUCTOS
-- ─────────────────────────────────────────────────────────
alter table public.permisos_usuario drop constraint if exists permisos_usuario_seccion_check;
alter table public.permisos_usuario add constraint permisos_usuario_seccion_check
  check (seccion in (
    'dashboard', 'pos', 'quotes', 'products', 'clients', 'suppliers', 'sales-history', 'settings', 'locations',
    'inventory-own', 'inventory-all', 'sales-void', 'sales-return', 'products-read',
    'orders-resolve', 'orders-cancel', 'settlements-view', 'settlements-manage',
    'regalias',
    'products-delete'
  ));

/*
  Eliminar un producto es desactivarlo (0023: no hay DELETE). Pasarlo de activo a
  inactivo exige «Eliminar productos»; cualquier otro cambio sigue con la política
  de siempre (products). Igual que productos_costo_solo_admin() (0035), vigila al
  rol efectivo de la base: el dueño de la base y service_role quedan fuera.
*/
create or replace function public.productos_baja_con_permiso()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  if old.activo and not new.activo and not public.usuario_tiene_permiso('products-delete') then
    raise exception 'No tienes permiso para eliminar productos' using errcode = '42501';
  end if;

  return new;
end $$;

revoke execute on function public.productos_baja_con_permiso() from public, anon, authenticated;

drop trigger if exists productos_baja_con_permiso on public.productos;
create trigger productos_baja_con_permiso
  before update of activo on public.productos
  for each row
  execute function public.productos_baja_con_permiso();

-- ─────────────────────────────────────────────────────────
-- COMPROBACIÓN DE PERMISOS
-- ─────────────────────────────────────────────────────────
do $$
begin
  if has_function_privilege('anon', 'public.cancelar_traslado(uuid, text)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.cancelar_traslado(uuid, text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.confirmar_recepcion_traslado(uuid, text)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.confirmar_recepcion_traslado(uuid, text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.reportar_incidencia_traslado(uuid, text)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.reportar_incidencia_traslado(uuid, text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.cancelador_de_traslado(public.traslados)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.traslado_protegido()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.productos_baja_con_permiso()', 'EXECUTE')
     or has_table_privilege('authenticated', 'public.traslados', 'INSERT, UPDATE, DELETE') then
    raise exception 'Los permisos de la 0072 no quedaron como se esperaba: no se aplicó nada.';
  end if;
end $$;
