-- En la tienda fiscal el precio ya incluye el ISV.
--
-- Cada producto tiene un solo precio, el final, igual en todas las ubicaciones. En
-- la ubicación que emite factura fiscal ese precio ya trae el ISV, pero la base lo
-- sumaba encima: 299.00 salía en 343.85. Esta migración agrega la propiedad de la
-- ubicación «Los precios incluyen ISV»:
--
-- - `ubicaciones.precios_incluyen_isv`. Nace en falso en todas, también en las que
--   se creen después: apagada, todo funciona exactamente igual que antes. Solo puede
--   encenderse en una ubicación que emite factura fiscal (CHECK); para quitarle la
--   factura fiscal primero se apaga.
-- - La cambia solo un administrador (configurar_isv_incluido_de_ubicacion() o la
--   tabla, con el disparador de siempre), y cada cambio queda en
--   `cambios_de_isv_incluido_por_ubicacion` con quién, cuándo y el valor anterior y
--   el nuevo. El mismo patrón que el cargo por ubicación (0067).
-- - Encendida, la base saca el ISV del precio en vez de sumarlo, con la tasa de la
--   empresa:
--     · total = suma de precio final × cantidad, exacto;
--     · precio de la línea = precio final × 100 ÷ (100 + tasa), a dos decimales;
--     · importe gravado = suma de las líneas; ISV = total − gravado (los centavos
--       del redondeo quedan en el ISV).
--   El precio final queda en `detalle_venta.precio_con_isv`. Vale para el precio
--   general, el especial y el negociado (el vendedor escribe el final).
-- - Venta: un paso nuevo al final, incluir_isv_en_precios(), que
--   registrar_venta_con_medios() aplica después del precio negociado.
--   registrar_venta_ubicacion() pasa a llamarse registrar_venta_en_ubicacion()
--   (interna) y la de siempre la envuelve: donde la propiedad está encendida
--   rechaza la venta (II003), porque una aplicación vieja que la llama directo
--   mostró otro total.
-- - Pedido y consolidado: manda la ubicación que factura (el destino).
--   entregar_pedido() calcula así sus importes, que quedan congelados; los
--   pedidos ya entregados conservan los suyos.
-- - Las dos funciones reciben `p_total_visto`: si el total que vio el vendedor no
--   es el que calcula la base (la propiedad cambió con el carrito abierto), se
--   rechaza (II002) sin gastar número.
--
-- No cambia: precios del catálogo, costos, existencias, ventas ni facturas ya
-- emitidas, numeración, CAI ni rango. Las devoluciones ya cuadran (devuelven en
-- proporción al total cobrado), las regalías siguen rechazadas en la venta fiscal
-- (RG004), la venta fiscal no lleva quitar el ISV (LV009) y una ubicación fiscal no
-- vende sin conexión (0027), así que el camino sin conexión no cambia.

-- ─────────────────────────────────────────────────────────
-- LA PROPIEDAD DE CADA UBICACIÓN
-- ─────────────────────────────────────────────────────────
alter table public.ubicaciones
  add column if not exists precios_incluyen_isv boolean not null default false;

comment on column public.ubicaciones.precios_incluyen_isv is
  'Si en esta ubicación los precios ya incluyen el ISV (0069). Solo en la que emite factura fiscal; solo lo cambia un administrador.';

alter table public.ubicaciones drop constraint if exists ubicaciones_isv_incluido_solo_fiscal;
alter table public.ubicaciones add constraint ubicaciones_isv_incluido_solo_fiscal
  check (not precios_incluyen_isv or emite_fiscal);

/*
  Solo un administrador la cambia. Mismo criterio que ubicaciones_cargo_solo_admin()
  (0067): vigila a la aplicación (`authenticated`/`anon`), no al dueño ni a las
  funciones SECURITY DEFINER. Al crear, quien no es administrador solo puede dejar
  el valor por omisión.
*/
create or replace function public.ubicaciones_isv_incluido_solo_admin()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('authenticated', 'anon') or public.usuario_es_admin() then
    return new;
  end if;

  if (tg_op = 'INSERT' and new.precios_incluyen_isv is distinct from false)
     or (tg_op = 'UPDATE' and new.precios_incluyen_isv is distinct from old.precios_incluyen_isv) then
    raise exception 'Solo un administrador decide si los precios de una ubicación incluyen el ISV'
      using errcode = '42501';
  end if;

  return new;
end $$;

drop trigger if exists ubicaciones_isv_incluido_solo_admin on public.ubicaciones;
create trigger ubicaciones_isv_incluido_solo_admin
  before insert or update on public.ubicaciones
  for each row execute function public.ubicaciones_isv_incluido_solo_admin();

revoke execute on function public.ubicaciones_isv_incluido_solo_admin() from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────
-- EL HISTORIAL DE CAMBIOS
-- ─────────────────────────────────────────────────────────
create table if not exists public.cambios_de_isv_incluido_por_ubicacion (
  id                  bigint generated always as identity primary key,
  empresa_id          uuid not null references public.empresas (id),
  ubicacion_id        uuid not null references public.ubicaciones (id),
  incluia             boolean not null,
  incluye             boolean not null,
  cambiado_por        uuid references public.usuarios (id),
  cambiado_por_nombre text not null,
  cambiado_en         timestamptz not null default now(),
  constraint cambios_de_isv_incluido_por_ubicacion_cambia check (incluia <> incluye)
);

create index if not exists idx_cambios_de_isv_incluido_por_ubicacion
  on public.cambios_de_isv_incluido_por_ubicacion (ubicacion_id, cambiado_en);

create or replace function public.cambio_de_isv_incluido_inmutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'El historial de «Los precios incluyen ISV» no se modifica ni se borra'
    using errcode = '42501';
end $$;

revoke execute on function public.cambio_de_isv_incluido_inmutable() from public, anon, authenticated;

drop trigger if exists cambios_de_isv_incluido_por_ubicacion_inmutable on public.cambios_de_isv_incluido_por_ubicacion;
create trigger cambios_de_isv_incluido_por_ubicacion_inmutable
  before update or delete on public.cambios_de_isv_incluido_por_ubicacion
  for each row execute function public.cambio_de_isv_incluido_inmutable();

drop trigger if exists cambios_de_isv_incluido_por_ubicacion_sin_vaciar on public.cambios_de_isv_incluido_por_ubicacion;
create trigger cambios_de_isv_incluido_por_ubicacion_sin_vaciar
  before truncate on public.cambios_de_isv_incluido_por_ubicacion
  for each statement execute function public.cambio_de_isv_incluido_inmutable();

-- El contador no escribe en ninguna tabla (0036).
drop trigger if exists impedir_escritura_del_contador on public.cambios_de_isv_incluido_por_ubicacion;
create trigger impedir_escritura_del_contador
  before insert or update or delete or truncate on public.cambios_de_isv_incluido_por_ubicacion
  for each statement execute function public.impedir_escritura_del_contador();

-- Solo lo escribe el disparador. Lo lee el administrador de la empresa.
alter table public.cambios_de_isv_incluido_por_ubicacion enable row level security;
revoke all on public.cambios_de_isv_incluido_por_ubicacion from public, anon, authenticated, service_role;
grant select on public.cambios_de_isv_incluido_por_ubicacion to authenticated, service_role;

drop policy if exists cambios_de_isv_incluido_por_ubicacion_lectura_admin on public.cambios_de_isv_incluido_por_ubicacion;
create policy cambios_de_isv_incluido_por_ubicacion_lectura_admin on public.cambios_de_isv_incluido_por_ubicacion
  for select to authenticated
  using (empresa_id = (select public.empresa_del_usuario()) and (select public.usuario_es_admin()));

/*
  Anota cada cambio. Quién: el usuario de la sesión; fuera de la aplicación (SQL
  Editor) no hay usuario y lo dice el nombre.
*/
create or replace function public.anotar_cambio_de_isv_incluido()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_usuario public.usuarios;
begin
  select * into v_usuario from public.usuarios u
   where u.auth_id = auth.uid() and u.empresa_id = new.empresa_id
   limit 1;

  insert into public.cambios_de_isv_incluido_por_ubicacion (empresa_id, ubicacion_id, incluia, incluye, cambiado_por, cambiado_por_nombre)
  values (new.empresa_id, new.id, old.precios_incluyen_isv, new.precios_incluyen_isv, v_usuario.id, coalesce(v_usuario.nombre, 'Fuera de la aplicación'));

  return null;
end $$;

revoke execute on function public.anotar_cambio_de_isv_incluido() from public, anon, authenticated;

drop trigger if exists anotar_cambio_de_isv_incluido on public.ubicaciones;
create trigger anotar_cambio_de_isv_incluido
  after update of precios_incluyen_isv on public.ubicaciones
  for each row
  when (old.precios_incluyen_isv is distinct from new.precios_incluyen_isv)
  execute function public.anotar_cambio_de_isv_incluido();

-- ─────────────────────────────────────────────────────────
-- CAMBIARLA
-- ─────────────────────────────────────────────────────────
/*
  Solo un administrador, para una ubicación de su empresa que emite factura fiscal.
  Errores: 42501, sin permiso (también el contador) o la ubicación no es de su
  empresa; 22023, sin valor; II001, la ubicación no emite factura fiscal. Volver a
  pedir el valor que ya tiene no anota nada.
*/
create or replace function public.configurar_isv_incluido_de_ubicacion(p_ubicacion uuid, p_incluye boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ubicacion public.ubicaciones;
begin
  if not public.usuario_es_admin() then
    raise exception 'Solo un administrador decide si los precios incluyen el ISV' using errcode = '42501';
  end if;

  if p_incluye is null then
    raise exception 'Indica si los precios de la ubicación incluyen el ISV' using errcode = '22023';
  end if;

  select * into v_ubicacion from public.ubicaciones u
   where u.id = p_ubicacion and u.empresa_id = public.empresa_del_usuario()
   for update;

  if not found then
    raise exception 'La ubicación no existe en tu empresa' using errcode = '42501';
  end if;

  if p_incluye and not v_ubicacion.emite_fiscal then
    raise exception '«%» no emite factura fiscal: los precios con ISV incluido son solo para la ubicación fiscal', v_ubicacion.nombre
      using errcode = 'II001';
  end if;

  if v_ubicacion.precios_incluyen_isv is distinct from p_incluye then
    update public.ubicaciones set precios_incluyen_isv = p_incluye where id = v_ubicacion.id;
  end if;

  return jsonb_build_object('ubicacion_id', v_ubicacion.id, 'incluia', v_ubicacion.precios_incluyen_isv, 'incluye', p_incluye);
end $$;

revoke execute on function public.configurar_isv_incluido_de_ubicacion(uuid, boolean) from public, anon;
grant execute on function public.configurar_isv_incluido_de_ubicacion(uuid, boolean) to authenticated;

-- ─────────────────────────────────────────────────────────
-- EL CÁLCULO
-- ─────────────────────────────────────────────────────────
alter table public.detalle_venta
  add column if not exists precio_con_isv numeric(12,2);

comment on column public.detalle_venta.precio_con_isv is
  'El precio final por unidad, con el ISV incluido, cuando la ubicación vende así (0069). Nulo en las demás.';

alter table public.detalle_cotizacion
  add column if not exists precio_con_isv numeric(12,2) check (precio_con_isv is null or precio_con_isv >= 0);

comment on column public.detalle_cotizacion.precio_con_isv is
  'El precio final por unidad de una cotización de la ubicación con precios que incluyen el ISV (0069). Nulo en las demás.';

-- ¿Se vendió donde el precio ya trae el ISV? Solo con ISV (tasa mayor que cero).
create or replace function public.venta_con_isv_incluido(p_venta uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select u.precios_incluyen_isv and v.tasa_isv > 0
       from public.ventas v join public.ubicaciones u on u.id = v.ubicacion_id
      where v.id = p_venta),
    false)
$$;

/*
  El paso nuevo, al final de la venta: si la ubicación vende con el ISV dentro del
  precio, cada línea guarda su precio final y pasa a llevar el precio sin ISV, y la
  venta queda con total = suma de los finales, gravado = suma de las líneas e
  ISV = la diferencia. Las líneas que ya lo tienen no se tocan otra vez. Devuelve
  los importes, como aplicar_precios_negociados().
*/
create or replace function public.incluir_isv_en_precios(p_venta uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_venta public.ventas;
begin
  select * into v_venta from public.ventas v where v.id = p_venta for update;

  if public.venta_con_isv_incluido(p_venta) then
    update public.detalle_venta d
       set precio_con_isv = d.precio,
           precio = round(d.precio * 100 / (100 + v_venta.tasa_isv), 2),
           subtotal = round(round(d.precio * 100 / (100 + v_venta.tasa_isv), 2) * d.cantidad, 2)
     where d.venta_id = p_venta
       and d.precio_con_isv is null;

    update public.ventas v
       set subtotal = s.gravado,
           total = s.total,
           isv = s.total - s.gravado
      from (select coalesce(sum(d.subtotal), 0) as gravado,
                   coalesce(sum(round(coalesce(d.precio_con_isv, d.precio) * d.cantidad, 2)), 0) as total
              from public.detalle_venta d
             where d.venta_id = p_venta) s
     where v.id = p_venta
    returning v.* into v_venta;
  end if;

  return jsonb_build_object('subtotal', v_venta.subtotal, 'isv', v_venta.isv, 'total', v_venta.total);
end $$;

revoke execute on function
  public.venta_con_isv_incluido(uuid),
  public.incluir_isv_en_precios(uuid)
from public, anon, authenticated;

-- El reintento compara el precio negociado con el final que escribió el vendedor.
create or replace function public.negociacion_distinta(p_venta uuid, p_items jsonb)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from jsonb_array_elements(p_items) e
      join public.detalle_venta d on d.venta_id = p_venta and d.producto_id = (e->>'producto_id')::uuid
     where case
             when e->>'precio_negociado' is null then d.negociado_en is not null
             else coalesce(d.precio_con_isv, d.precio) <> (e->>'precio_negociado')::numeric
           end
  )
$$;

-- ─────────────────────────────────────────────────────────
-- LA VENTA
-- ─────────────────────────────────────────────────────────
/*
  registrar_venta_ubicacion() de la 0065, sin cambios, con otro nombre: es la parte
  interna que usan la de siempre y registrar_venta_con_medios(). La aplicación ya no
  la llama.
*/
do $$
begin
  if to_regprocedure('public.registrar_venta_en_ubicacion(jsonb, text, uuid, text, text, date, text, text)') is null then
    alter function public.registrar_venta_ubicacion(jsonb, text, uuid, text, text, date, text, text)
      rename to registrar_venta_en_ubicacion;
  end if;
end $$;

revoke execute on function public.registrar_venta_en_ubicacion(jsonb, text, uuid, text, text, date, text, text)
from public, anon, authenticated;

/*
  La de siempre, con la misma firma: la llaman la versión publicada (crédito sin
  negociación) y recibir_venta_sin_conexion(). Hace lo mismo que antes, salvo donde
  los precios incluyen el ISV: ahí la venta se rechaza (II003) sin gastar número,
  porque quien la llama mostró el ISV sumado encima.
*/
create or replace function public.registrar_venta_ubicacion(
  p_items              jsonb,
  p_forma_pago         text default 'contado',
  p_cliente_id         uuid default null,
  p_nombre_cliente     text default null,
  p_rtn_comprador      text default '',
  p_fecha_vencimiento  date default null,
  p_nota               text default '',
  p_clave_idempotencia text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_venta jsonb;
begin
  v_venta := public.registrar_venta_en_ubicacion(
    p_items, p_forma_pago, p_cliente_id, p_nombre_cliente, p_rtn_comprador,
    p_fecha_vencimiento, p_nota, p_clave_idempotencia);

  if not coalesce((v_venta->>'repetida')::boolean, false)
     and public.venta_con_isv_incluido((v_venta->>'venta_id')::uuid) then
    raise exception 'En esta ubicación los precios ya incluyen el ISV: actualiza la aplicación y vuelve a cobrar'
      using errcode = 'II003';
  end if;

  return v_venta;
end $$;

revoke execute on function public.registrar_venta_ubicacion(jsonb, text, uuid, text, text, date, text, text) from public, anon;
grant execute on function public.registrar_venta_ubicacion(jsonb, text, uuid, text, text, date, text, text) to authenticated;

/*
  La de la 0067 con tres cambios: llama a la parte interna, aplica
  incluir_isv_en_precios() después del precio negociado, y compara el total con el
  que vio el vendedor (p_total_visto, opcional) antes de cobrar.
*/
drop function if exists public.registrar_venta_con_medios(jsonb, text, jsonb, uuid, text, text, date, text, text, boolean);

create or replace function public.registrar_venta_con_medios(
  p_items              jsonb,
  p_forma_pago         text,
  p_cobros             jsonb,
  p_cliente_id         uuid default null,
  p_nombre_cliente     text default null,
  p_rtn_comprador      text default '',
  p_fecha_vencimiento  date default null,
  p_nota               text default '',
  p_clave_idempotencia text default null,
  p_con_isv            boolean default true,
  p_total_visto        numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invalidos text;
  v_venta     jsonb;
  v_guardados jsonb;
  v_credito   boolean := p_forma_pago = 'credito';
  v_empresa   uuid;
  v_ubicacion uuid;
begin
  if v_credito then
    if coalesce(jsonb_array_length(p_cobros), 0) > 0 then
      raise exception 'Una venta a crédito no lleva medios de pago: se cobra con sus abonos'
        using errcode = 'LM003';
    end if;
  else
    v_invalidos := medios_de_cobro_invalidos(p_cobros);

    if v_invalidos is not null then
      raise exception '%', v_invalidos using errcode = 'LM001';
    end if;
  end if;

  v_venta := registrar_venta_en_ubicacion(
    p_items, p_forma_pago, p_cliente_id, p_nombre_cliente, p_rtn_comprador,
    p_fecha_vencimiento, p_nota, p_clave_idempotencia);

  -- El precio negociado va antes que el ISV y los medios, que se calculan sobre él.
  if (v_venta->>'repetida')::boolean then
    if negociacion_distinta((v_venta->>'venta_id')::uuid, p_items) then
      raise exception 'La clave % ya se usó con otros precios negociados', p_clave_idempotencia
        using errcode = 'LM005';
    end if;
  else
    v_venta := v_venta || aplicar_precios_negociados((v_venta->>'venta_id')::uuid, p_items);
    -- 0069: donde el precio ya trae el ISV, se saca de él.
    v_venta := v_venta || incluir_isv_en_precios((v_venta->>'venta_id')::uuid);
  end if;

  if (v_venta->>'repetida')::boolean then
    -- Un reintento trae la misma casilla: si no, es otra venta con la misma clave.
    if exists (
      select 1 from ventas v join empresas e on e.id = v.empresa_id
       where v.id = (v_venta->>'venta_id')::uuid
         and coalesce(e.tasa_isv, 15) > 0
         and (v.tasa_isv > 0) <> coalesce(p_con_isv, true)
    ) then
      raise exception 'La clave % ya se usó con otra decisión de ISV', p_clave_idempotencia
        using errcode = 'LM005';
    end if;
  elsif not coalesce(p_con_isv, true) then
    perform quitar_isv_de_venta((v_venta->>'venta_id')::uuid);
    v_venta := v_venta || jsonb_build_object('total', v_venta->'subtotal', 'isv', 0);
  end if;

  -- 0069: no se cobra un total distinto del que vio el vendedor. Se deshace todo, también el número.
  if p_total_visto is not null
     and not (v_venta->>'repetida')::boolean
     and p_total_visto <> (v_venta->>'total')::numeric then
    raise exception 'El total cambió: viste %, y con la configuración actual de la ubicación el total es %. Revisa el carrito y vuelve a cobrar',
      to_char(p_total_visto, 'FM999999990.00'), to_char((v_venta->>'total')::numeric, 'FM999999990.00')
      using errcode = 'II002';
  end if;

  if v_credito then
    return v_venta;
  end if;

  if suma_de_cobros(p_cobros) is distinct from (v_venta->>'total')::numeric then
    raise exception 'Los medios de pago suman %, y el total de la venta es %',
      to_char(suma_de_cobros(p_cobros), 'FM999999990.00'), to_char((v_venta->>'total')::numeric, 'FM999999990.00')
      using errcode = 'LM002';
  end if;

  if (v_venta->>'repetida')::boolean then
    v_guardados := cobros_guardados((v_venta->>'venta_id')::uuid, null);

    if v_guardados <> '[]'::jsonb and v_guardados <> cobros_normalizados(p_cobros) then
      raise exception 'La clave % ya se usó con otros medios de pago', p_clave_idempotencia
        using errcode = 'LM005';
    end if;

    return v_venta;
  end if;

  select v.empresa_id, v.ubicacion_id into v_empresa, v_ubicacion from ventas v where v.id = (v_venta->>'venta_id')::uuid;

  v_invalidos := cargo_de_cobros_distinto(p_cobros, v_empresa, v_ubicacion, null);

  if v_invalidos is not null then
    raise exception '%', v_invalidos using errcode = 'LM007';
  end if;

  perform guardar_cobros_de_venta((v_venta->>'venta_id')::uuid, cobros_con_tasa(p_cobros, v_empresa, v_ubicacion, null));

  return v_venta;
end $$;

revoke execute on function public.registrar_venta_con_medios(jsonb, text, jsonb, uuid, text, text, date, text, text, boolean, numeric) from public, anon;
grant execute on function public.registrar_venta_con_medios(jsonb, text, jsonb, uuid, text, text, date, text, text, boolean, numeric) to authenticated;

-- ─────────────────────────────────────────────────────────
-- EL PEDIDO
-- ─────────────────────────────────────────────────────────
/*
  La de la 0059 con dos cambios: donde el destino vende con el ISV dentro del
  precio, el pedido calcula así sus importes (las líneas llevan el precio sin ISV;
  precio_general y precio_especial siguen siendo los del catálogo), y compara el
  total con el que vio quien entrega (p_total_visto, opcional). entregar_envio()
  la llama con diez argumentos y sigue resolviendo a esta.
*/
drop function if exists public.entregar_pedido(uuid, uuid, jsonb, text, jsonb, boolean, date, text, text, text);

CREATE OR REPLACE FUNCTION public.entregar_pedido(p_destino uuid, p_cliente_id uuid, p_items jsonb, p_forma_pago text, p_cobros jsonb DEFAULT '[]'::jsonb, p_con_isv boolean DEFAULT true, p_fecha_vencimiento date DEFAULT NULL::date, p_rtn_comprador text DEFAULT NULL::text, p_nota text DEFAULT ''::text, p_clave_idempotencia text DEFAULT NULL::text, p_total_visto numeric DEFAULT NULL::numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare
  v_usuario     usuarios;
  v_empresa     uuid;
  v_origen      ubicaciones;
  v_destino     ubicaciones;
  v_cliente     clientes;
  v_emp         empresas;
  v_forma       text := coalesce(p_forma_pago, '');
  v_credito     boolean;
  v_con_isv     boolean := coalesce(p_con_isv, true);
  v_cobros      jsonb := coalesce(p_cobros, '[]'::jsonb);
  v_hay_cobros  boolean;
  v_invalidos   text;
  v_pedido      pedidos_ubicacion;
  v_items       jsonb;
  v_huella      text;
  v_item        record;
  v_prod        record;
  v_disponible  integer;
  v_especial    numeric;
  v_referencia  numeric;
  v_negociado   numeric;
  v_precio      numeric;
  v_motivo      text;
  v_lineas      jsonb := '[]'::jsonb;
  v_linea       jsonb;
  v_subtotal    numeric(12,2) := 0;
  v_tasa        numeric(5,2);
  v_isv         numeric(12,2);
  v_total       numeric(12,2);
  v_incluido    boolean;
  v_final       numeric(12,2) := 0;
  v_cobrado     numeric(12,2) := 0;
  v_con_tasa    jsonb := '[]'::jsonb;
  v_cargo       numeric(12,2) := 0;
  v_tasa_cargo  numeric(5,2);
  v_correlativo bigint;
  v_numero      text;
  v_id          uuid := gen_random_uuid();
  v_ahora       timestamptz := now();
begin
  -- ── quién entrega ──
  select u.* into v_usuario
    from usuarios u
   where u.auth_id = auth.uid()
     and u.activo
     and not u.debe_cambiar_contrasena
   limit 1
     for share;

  if v_usuario.id is null then
    raise exception 'Inicia sesión con un usuario activo para entregar pedidos'
      using errcode = '42501';
  end if;

  if v_usuario.rol = 'contador' or not usuario_tiene_permiso('pos') then
    raise exception 'No tienes permiso para entregar pedidos'
      using errcode = '42501';
  end if;

  v_empresa := v_usuario.empresa_id;

  if p_clave_idempotencia is null or btrim(p_clave_idempotencia) = '' then
    raise exception 'Falta la clave del pedido' using errcode = 'PI001';
  end if;

  -- Dos intentos con la misma clave: el segundo espera y encuentra el primero.
  perform pg_advisory_xact_lock(hashtextextended('pedido|' || v_empresa::text || '|' || p_clave_idempotencia, 0));

  -- ── la intención, en una forma comparable ──
  if jsonb_typeof(p_items) is distinct from 'array'
     or jsonb_array_length(p_items) = 0
     or jsonb_array_length(p_items) > 200 then
    raise exception 'El pedido no tiene productos' using errcode = 'PI001';
  end if;

  if v_forma not in ('contado', 'credito') then
    raise exception 'Forma de pago desconocida: %', v_forma using errcode = 'PI001';
  end if;

  v_credito := v_forma = 'credito';

  if jsonb_typeof(v_cobros) is distinct from 'array' then
    raise exception 'Los medios de pago no son válidos' using errcode = 'LM001';
  end if;

  v_hay_cobros := jsonb_array_length(v_cobros) > 0;

  begin
    if exists (
      select 1
        from jsonb_array_elements(p_items) e
       where jsonb_typeof(e) <> 'object'
          or (e->>'producto_id') is null
          or (e->>'cantidad') is null
          or (e->>'cantidad')::integer <= 0
    ) then
      raise exception 'Un producto del pedido no es válido' using errcode = 'PI001';
    end if;

    if exists (
      select 1
        from jsonb_array_elements(p_items) e
       group by (e->>'producto_id')::uuid
      having count(*) > 1 and count(e->>'precio_negociado') > 0
    ) then
      raise exception 'Un producto con precio negociado no puede ir en dos renglones' using errcode = 'LN001';
    end if;

    select jsonb_agg(
             jsonb_build_object(
               'producto_id', x.pid,
               'cantidad', x.qty,
               'precio_negociado', x.neg,
               'motivo', x.mot
             )
             order by x.pid
           )
      into v_items
      from (
        select (e->>'producto_id')::uuid as pid,
               sum((e->>'cantidad')::integer) as qty,
               max((e->>'precio_negociado')::numeric) as neg,
               max(nullif(btrim(coalesce(e->>'motivo_negociacion', '')), '')) as mot
          from jsonb_array_elements(p_items) e
         group by 1
      ) x;
  exception
    when invalid_text_representation or numeric_value_out_of_range then
      raise exception 'Un producto del pedido no es válido' using errcode = 'PI001';
  end;

  v_huella := concat_ws('|',
    p_destino::text,
    p_cliente_id::text,
    v_forma,
    v_con_isv::text,
    coalesce(case when v_credito then p_fecha_vencimiento end::text, '-'),
    (select string_agg(
              (i->>'producto_id') || 'x' || (i->>'cantidad') || '@' || coalesce(i->>'precio_negociado', '-')
                || '/' || coalesce(i->>'motivo', '-'),
              ',' order by i->>'producto_id')
       from jsonb_array_elements(v_items) i),
    case when v_hay_cobros then cobros_normalizados(v_cobros)::text else '[]' end
  );

  -- ── ¿ya se entregó este mismo pedido? ──
  select p.* into v_pedido
    from pedidos_ubicacion p
   where p.empresa_id = v_empresa
     and p.clave_idempotencia = p_clave_idempotencia;

  if found then
    if v_pedido.huella <> v_huella then
      raise exception 'La clave % ya se usó para otro pedido', p_clave_idempotencia
        using errcode = 'PI005';
    end if;

    return resumen_de_pedido(v_pedido.id) || jsonb_build_object('repetido', true);
  end if;

  -- ── de dónde sale ──
  if v_usuario.ubicacion_id is null then
    raise exception 'No tienes una ubicación asignada: el pedido sale de la ubicación donde trabajas'
      using errcode = 'PI002';
  end if;

  select * into v_origen from ubicaciones where id = v_usuario.ubicacion_id and empresa_id = v_empresa;

  if not v_origen.activa then
    raise exception 'La ubicación «%» está desactivada y no puede entregar pedidos', v_origen.nombre
      using errcode = 'PI002';
  end if;

  -- ── a dónde va ──
  select * into v_destino from ubicaciones where id = p_destino and empresa_id = v_empresa;

  if v_destino.id is null then
    raise exception 'La ubicación destino no existe en tu empresa' using errcode = 'PI003';
  end if;

  if v_destino.id = v_origen.id then
    raise exception 'El pedido se envía a otra ubicación. Para vender aquí, genera la factura normal'
      using errcode = 'PI003';
  end if;

  if not v_destino.activa then
    raise exception 'La ubicación «%» está desactivada y no puede recibir pedidos', v_destino.nombre
      using errcode = 'PI003';
  end if;

  if not v_destino.vende then
    raise exception 'La ubicación «%» no factura: elige otra ubicación destino', v_destino.nombre
      using errcode = 'PI003';
  end if;

  -- ── a quién ──
  select * into v_cliente from clientes where id = p_cliente_id and empresa_id = v_empresa;

  if v_cliente.id is null then
    raise exception 'Selecciona un cliente registrado de tu empresa' using errcode = 'PI004';
  end if;

  -- ── el ISV ──
  select * into v_emp from empresas where id = v_empresa;

  if v_destino.emite_fiscal and not v_con_isv and coalesce(v_emp.tasa_isv, 15) > 0 then
    raise exception 'La ubicación «%» emite facturas fiscales: el pedido lleva ISV', v_destino.nombre
      using errcode = 'PI009';
  end if;

  v_tasa := case when v_con_isv then coalesce(v_emp.tasa_isv, 15) else 0 end;

  -- 0069: en el destino que factura, el precio puede traer ya el ISV.
  v_incluido := v_destino.precios_incluyen_isv and v_tasa > 0;

  -- ── la existencia de origen, bajo candado y en orden de producto ──
  for v_item in
    select (i->>'producto_id')::uuid as producto_id,
           (i->>'cantidad')::integer as cantidad,
           (i->>'precio_negociado')::numeric as negociado,
           i->>'motivo' as motivo
      from jsonb_array_elements(v_items) i
     order by i->>'producto_id'
  loop
    select p.id, p.nombre, p.codigo, p.precio into v_prod
      from productos p
     where p.id = v_item.producto_id
       and p.empresa_id = v_empresa
       and p.activo;

    if not found then
      raise exception 'Uno de los productos no existe o está inactivo' using errcode = 'PI006';
    end if;

    select i.cantidad into v_disponible
      from inventario_ubicacion i
     where i.ubicacion_id = v_origen.id
       and i.producto_id = v_item.producto_id
       for update;

    if v_disponible is null or v_disponible < v_item.cantidad then
      raise exception 'No hay suficiente «%» en %: hay %, se piden %',
        v_prod.nombre, v_origen.nombre, coalesce(v_disponible, 0), v_item.cantidad
        using errcode = 'PI007';
    end if;

    -- 0059: el de la ubicación que factura (el destino), o el general del cliente.
    v_especial := public.precio_especial(v_empresa, v_cliente.id, v_item.producto_id, v_destino.id);

    v_referencia := coalesce(v_especial, v_prod.precio);
    v_negociado  := v_item.negociado;
    v_motivo     := v_item.motivo;
    v_precio     := v_referencia;

    -- Las reglas de la 0043: mayor que cero, dos decimales, motivo si baja.
    if v_negociado is not null then
      if v_negociado <= 0 or v_negociado <> round(v_negociado, 2) or v_negociado >= 10000000000 then
        raise exception 'El precio negociado debe ser mayor que cero y tener hasta dos decimales'
          using errcode = 'LN001';
      end if;

      if v_motivo is not null and v_motivo not in ('mayoreo', 'cliente_frecuente', 'promocion', 'otro') then
        raise exception 'El motivo de la negociación no es válido' using errcode = 'LN001';
      end if;

      if v_negociado = v_referencia then
        v_negociado := null;
      elsif v_negociado < v_referencia and v_motivo is null then
        raise exception 'Bajar el precio necesita un motivo' using errcode = 'LN001';
      else
        v_precio := v_negociado;
      end if;
    end if;

    -- 0069: el precio final suma al total; la línea lleva el precio sin ISV.
    v_final := v_final + round(v_precio * v_item.cantidad, 2);

    if v_incluido then
      v_precio := round(v_precio * 100 / (100 + v_tasa), 2);
    end if;

    v_lineas := v_lineas || jsonb_build_object(
      'producto_id', v_item.producto_id,
      'nombre', v_prod.nombre,
      'codigo', coalesce(v_prod.codigo, ''),
      'cantidad', v_item.cantidad,
      'precio', v_precio,
      'general', v_prod.precio,
      'especial', v_especial,
      'referencia', case when v_negociado is not null then v_referencia end,
      'motivo', case when v_negociado is not null then v_motivo end
    );

    v_subtotal := v_subtotal + round(v_precio * v_item.cantidad, 2);
  end loop;

  if v_incluido then
    v_total := v_final;
    v_isv   := v_total - v_subtotal;
  else
    v_isv   := round(v_subtotal * v_tasa / 100, 2);
    v_total := v_subtotal + v_isv;
  end if;

  -- 0069: no se cobra un total distinto del que vio quien entrega.
  if p_total_visto is not null and p_total_visto <> v_total then
    raise exception 'El total cambió: viste %, y con la configuración actual de «%» el total es %. Revisa el carrito y vuelve a confirmar',
      to_char(p_total_visto, 'FM999999990.00'), v_destino.nombre, to_char(v_total, 'FM999999990.00')
      using errcode = 'II002';
  end if;

  if v_total <= 0 then
    raise exception 'El total del pedido debe ser mayor que cero' using errcode = 'PI001';
  end if;

  -- ── lo que se cobra en origen ──
  if not v_credito or v_hay_cobros then
    v_invalidos := medios_de_cobro_invalidos(v_cobros);

    if v_invalidos is not null then
      raise exception '%', v_invalidos using errcode = 'LM001';
    end if;

    v_cobrado := round(suma_de_cobros(v_cobros), 2);
  end if;

  if not v_credito and v_cobrado <> v_total then
    raise exception 'Los medios de pago suman %, y el total del pedido es %',
      to_char(v_cobrado, 'FM999999990.00'), to_char(v_total, 'FM999999990.00')
      using errcode = 'LM002';
  end if;

  if v_credito and v_cobrado >= v_total then
    raise exception 'La prima debe ser menor que el total del pedido. Si paga todo, envíalo al contado'
      using errcode = 'PI010';
  end if;

  if v_hay_cobros then
    v_invalidos := cargo_de_cobros_distinto(v_cobros, v_empresa);

    if v_invalidos is not null then
      raise exception '%', v_invalidos using errcode = 'LM007';
    end if;

    v_con_tasa := cobros_con_tasa(v_cobros, v_empresa);

    select coalesce(sum((c->>'cargo')::numeric), 0),
           case
             when count(*) filter (where c->>'medio' in ('tarjeta', 'enlace')) > 0
              and count(distinct (c->>'tasa')::numeric) filter (where c->>'medio' in ('tarjeta', 'enlace')) = 1
              and count(c->>'tasa') filter (where c->>'medio' in ('tarjeta', 'enlace'))
                  = count(*) filter (where c->>'medio' in ('tarjeta', 'enlace'))
             then min((c->>'tasa')::numeric) filter (where c->>'medio' in ('tarjeta', 'enlace'))
           end
      into v_cargo, v_tasa_cargo
      from jsonb_array_elements(v_con_tasa) c;
  end if;

  -- ── el número del pedido ──
  perform pg_advisory_xact_lock(hashtextextended('pedido-correlativo|' || v_empresa::text, 0));

  select coalesce(max(p.correlativo), 0) + 1 into v_correlativo
    from pedidos_ubicacion p
   where p.empresa_id = v_empresa;

  v_numero := 'PED-' || lpad(v_correlativo::text, 6, '0');

  -- ── el pedido ──
  insert into pedidos_ubicacion (
    id, empresa_id, numero, correlativo,
    origen_id, destino_id,
    cliente_id, nombre_cliente, rtn_comprador,
    forma_pago, fecha_vencimiento,
    tasa_isv, subtotal, isv, total,
    cobrado, cargo_por_medio, tasa_cargo,
    nota,
    entregado_por, entregado_por_nombre, entregado_en,
    clave_idempotencia, huella
  ) values (
    v_id, v_empresa, v_numero, v_correlativo,
    v_origen.id, v_destino.id,
    v_cliente.id, v_cliente.nombre,
    coalesce(nullif(btrim(coalesce(p_rtn_comprador, '')), ''), v_cliente.rtn, ''),
    v_forma, case when v_credito then p_fecha_vencimiento end,
    v_tasa, v_subtotal, v_isv, v_total,
    v_cobrado, v_cargo, v_tasa_cargo,
    left(btrim(coalesce(p_nota, '')), 500),
    v_usuario.id, v_usuario.nombre, v_ahora,
    p_clave_idempotencia, v_huella
  );

  -- ── renglones, descuento en origen y Kardex ──
  for v_linea in select l from jsonb_array_elements(v_lineas) l loop
    insert into pedido_detalle (
      empresa_id, pedido_id, producto_id, nombre, codigo,
      cantidad, precio, subtotal,
      precio_general, precio_especial,
      precio_referencia, negociado_por, negociado_por_nombre, negociado_en, motivo_negociacion
    ) values (
      v_empresa, v_id, (v_linea->>'producto_id')::uuid, v_linea->>'nombre', v_linea->>'codigo',
      (v_linea->>'cantidad')::integer, (v_linea->>'precio')::numeric,
      round((v_linea->>'precio')::numeric * (v_linea->>'cantidad')::integer, 2),
      (v_linea->>'general')::numeric, (v_linea->>'especial')::numeric,
      (v_linea->>'referencia')::numeric,
      case when v_linea->>'referencia' is not null then v_usuario.id end,
      case when v_linea->>'referencia' is not null then v_usuario.nombre end,
      case when v_linea->>'referencia' is not null then v_ahora end,
      v_linea->>'motivo'
    );

    update inventario_ubicacion
       set cantidad = cantidad - (v_linea->>'cantidad')::integer,
           actualizado_en = v_ahora
     where ubicacion_id = v_origen.id
       and producto_id = (v_linea->>'producto_id')::uuid;

    insert into movimientos_inventario (
      empresa_id, producto_id, usuario_id, pedido_id,
      ubicacion_id, tipo, cantidad, motivo, fecha
    ) values (
      v_empresa, (v_linea->>'producto_id')::uuid, v_usuario.id, v_id,
      v_origen.id, 'entrega_pedido', -(v_linea->>'cantidad')::integer,
      'Entrega del pedido ' || v_numero || ', se factura en ' || v_destino.nombre,
      v_ahora
    );
  end loop;

  -- ── el dinero, en la ubicación que lo recibió ──
  insert into cobros_por_medio (
    empresa_id, pedido_id, medio, monto, cargo, tasa_cargo, referencia, ubicacion_id, usuario_id, fecha
  )
  select v_empresa, v_id, c->>'medio', (c->>'monto')::numeric, (c->>'cargo')::numeric,
         (c->>'tasa')::numeric, c->>'referencia', v_origen.id, v_usuario.id, v_ahora
    from jsonb_array_elements(v_con_tasa) c;

  insert into eventos_de_pedido (empresa_id, pedido_id, tipo, usuario_id, usuario_nombre, ubicacion_usuario, detalle)
  values (
    v_empresa, v_id, 'entregado', v_usuario.id, v_usuario.nombre, v_origen.id,
    jsonb_build_object('forma_pago', v_forma, 'total', v_total, 'cobrado', v_cobrado, 'destino_id', v_destino.id)
  );

  return resumen_de_pedido(v_id) || jsonb_build_object('repetido', false);
end $$;

revoke execute on function
  public.entregar_pedido(uuid, uuid, jsonb, text, jsonb, boolean, date, text, text, text, numeric)
from public, anon;

grant execute on function
  public.entregar_pedido(uuid, uuid, jsonb, text, jsonb, boolean, date, text, text, text, numeric)
to authenticated;

/*
  entregar_envio() de la 0061 con p_total_visto, que pasa a entregar_pedido(): el
  envío que se agrega a un consolidado tampoco cobra un total distinto del que vio
  quien entrega. Lo demás, igual.
*/
drop function if exists public.entregar_envio(uuid, uuid, jsonb, text, jsonb, boolean, date, text, text, text, uuid, uuid);

CREATE OR REPLACE FUNCTION public.entregar_envio(p_destino uuid, p_cliente_id uuid, p_items jsonb, p_forma_pago text, p_cobros jsonb DEFAULT '[]'::jsonb, p_con_isv boolean DEFAULT true, p_fecha_vencimiento date DEFAULT NULL::date, p_rtn_comprador text DEFAULT NULL::text, p_nota text DEFAULT ''::text, p_clave_idempotencia text DEFAULT NULL::text, p_consolidado uuid DEFAULT NULL::uuid, p_pedido_base uuid DEFAULT NULL::uuid, p_total_visto numeric DEFAULT NULL::numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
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
    p_fecha_vencimiento, p_rtn_comprador, p_nota, p_clave_idempotencia, p_total_visto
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

revoke execute on function public.entregar_envio(uuid, uuid, jsonb, text, jsonb, boolean, date, text, text, text, uuid, uuid, numeric) from public, anon;
grant execute on function public.entregar_envio(uuid, uuid, jsonb, text, jsonb, boolean, date, text, text, text, uuid, uuid, numeric) to authenticated;
