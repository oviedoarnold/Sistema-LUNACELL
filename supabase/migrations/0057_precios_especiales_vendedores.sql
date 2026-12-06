-- Precios especiales por cliente: también los cambia quien tiene el permiso de
-- Clientes, y queda anotado quién puso cada precio vigente.
--
-- Hasta la 0042 solo el administrador cambiaba los precios especiales. Decisión
-- del propietario (2026-12-05): los cambia quien puede editar clientes, con la
-- misma regla que ya usa la política clientes_cambio:
--   usuario_tiene_permiso('clients') — el administrador, o un usuario ACTIVO, sin
--   cambio de contraseña pendiente y con el permiso «clients» en su empresa.
-- El contador sigue sin escribir nada: el disparador impedir_escritura_del_contador
-- (0042) lo rechaza aunque tuviera ese permiso. Nadie escribe la tabla directo:
-- solo esta función, que no crea productos ni toca costos ni precios generales.
--
-- actualizado_por: el usuario que puso el precio VIGENTE de cada fila. Sale de la
-- sesión, nunca de un parámetro. Se anota al crear la fila y cuando cambia su
-- importe; guardar la misma lista, o guardar solo los datos del cliente, no lo
-- toca. No es un historial: no guarda los importes anteriores ni quién quitó un
-- precio. Las filas anteriores a la 0057 quedan con NULL: no se sabe quién las puso.
--
-- Dos guardados del mismo cliente a la vez: el segundo espera al primero (candado
-- de la fila del cliente) y su lista queda completa, tal como la envió. Prevalece
-- el último que guarda; si dos personas editan a la vez la lista de un mismo
-- cliente, la del último reemplaza la del primero.
--
-- Va antes que su frontend. La versión publicada sigue funcionando: la función
-- conserva sus argumentos y su respuesta, y el administrador sigue pudiendo todo.

-- ─────────────────────────────────────────────────────────
-- QUIÉN PUSO EL PRECIO
-- ─────────────────────────────────────────────────────────

alter table public.precios_por_cliente
  add column if not exists actualizado_por uuid references public.usuarios (id) on delete set null;

comment on column public.precios_por_cliente.actualizado_por is
  'Usuario que puso el precio vigente (al crearlo o al cambiar su importe). NULL en los anteriores a la 0057. No es un historial.';

-- ─────────────────────────────────────────────────────────
-- GUARDAR
-- ─────────────────────────────────────────────────────────
/*
  La lista completa de un cliente, en una transacción: lo que no viene se quita.
  Errores: LP001, datos mal formados; 42501, sin permiso.
*/
create or replace function public.guardar_precios_de_cliente(p_cliente uuid, p_precios jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_empresa uuid := public.empresa_del_usuario();
  v_usuario uuid;
  v_fila    jsonb;
  v_precio  numeric;
  v_vistos  uuid[] := '{}';
  v_prod    uuid;
begin
  if not coalesce(public.usuario_tiene_permiso('clients'), false) or v_empresa is null then
    raise exception 'No tienes permiso para cambiar los precios especiales' using errcode = '42501';
  end if;

  select u.id into v_usuario
    from public.usuarios u
   where u.auth_id = auth.uid()
     and u.empresa_id = v_empresa
     and u.activo
     and not u.debe_cambiar_contrasena
   limit 1;

  if v_usuario is null then
    raise exception 'No tienes permiso para cambiar los precios especiales' using errcode = '42501';
  end if;

  -- Un guardado a la vez por cliente: el siguiente ve la lista ya confirmada.
  -- NO KEY UPDATE no detiene las ventas que solo hacen referencia al cliente.
  perform 1
     from public.clientes c
    where c.id = p_cliente
      and c.empresa_id = v_empresa
      for no key update;

  if not found then
    raise exception 'El cliente no existe en esta empresa' using errcode = '42501';
  end if;

  if jsonb_typeof(p_precios) is distinct from 'array' then
    raise exception 'La lista de precios no es válida' using errcode = 'LP001';
  end if;

  for v_fila in select * from jsonb_array_elements(p_precios) loop
    begin
      v_prod   := (v_fila->>'producto_id')::uuid;
      v_precio := (v_fila->>'precio')::numeric;
    exception
      when invalid_text_representation or numeric_value_out_of_range then
        raise exception 'Un precio de la lista no es válido' using errcode = 'LP001';
    end;

    if v_prod is null or not exists (
      select 1 from public.productos p where p.id = v_prod and p.empresa_id = v_empresa
    ) then
      raise exception 'Un producto de la lista no existe en esta empresa' using errcode = 'LP001';
    end if;

    if v_prod = any (v_vistos) then
      raise exception 'Un producto no puede estar dos veces en la lista' using errcode = 'LP001';
    end if;

    v_vistos := v_vistos || v_prod;

    if v_precio is null or v_precio <= 0 or v_precio <> round(v_precio, 2) or v_precio >= 10000000000 then
      raise exception 'Cada precio debe ser mayor que cero y tener hasta dos decimales' using errcode = 'LP001';
    end if;

    insert into public.precios_por_cliente (empresa_id, cliente_id, producto_id, precio, actualizado_por)
    values (v_empresa, p_cliente, v_prod, v_precio, v_usuario)
    on conflict (cliente_id, producto_id) do update
      set precio = excluded.precio, actualizado_en = now(), actualizado_por = excluded.actualizado_por
      where public.precios_por_cliente.precio <> excluded.precio;
  end loop;

  delete from public.precios_por_cliente e
   where e.cliente_id = p_cliente
     and e.empresa_id = v_empresa
     and e.producto_id <> all (v_vistos);

  return cardinality(v_vistos);
end $$;

revoke execute on function public.guardar_precios_de_cliente(uuid, jsonb) from public, anon;
grant execute on function public.guardar_precios_de_cliente(uuid, jsonb) to authenticated;
