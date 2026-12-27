-- La factura fiscal solo sale dentro del rango autorizado y con el CAI vigente (0065).
--
-- Hasta aquí ninguna parte del sistema impedía emitir fuera del rango del
-- CAI. El motor decidía que un documento era fiscal mirando que hubiera
-- CAI, rango_hasta > 0 y fecha límite, y numeraba con el contador sin
-- compararlo con el rango. La comparación vivía solo en la pantalla de
-- Configuración, como un aviso, y además estaba mal: tomaba el rango
-- completo como un número y lo comparaba con el correlativo.
--
-- Cómo se guarda el rango. La columna es bigint y admite dos formas:
--   - solo el correlativo (1 ... 99 999 999), como en los datos de prueba;
--   - el número completo que imprime el SAR, sin guiones:
--     establecimiento (3) + punto de emisión (3) + tipo (2) + correlativo (8).
--     0000010100000001 queda guardado como 10100000001: el bigint pierde los
--     ceros de la izquierda, pero se recuperan rellenando a 16 dígitos.
-- correlativo_del_rango() devuelve el correlativo de cualquiera de las dos
-- formas, y null si el número completo es de otro establecimiento, punto o
-- tipo de documento que el configurado: un rango que no corresponde a la
-- numeración con la que se factura no autoriza nada.
--
-- Dónde se comprueba: en siguiente_correlativo('factura'), que es el único
-- camino por el que salen números fiscales (registrar_venta_ubicacion y sus
-- variantes, facturar_pedido y la factura del pedido consolidado). El
-- UPDATE ... RETURNING ya toma el candado de la fila de la empresa y
-- devuelve el rango de esa misma fila, así que dos ventas simultáneas no
-- pueden pasar las dos por el último número. Si el número queda fuera, la
-- excepción deshace también el avance del contador: no queda hueco.
--
-- El CAI vencido. La base solo pedía que hubiera fecha límite y nunca la
-- comparaba con el día: con el CAI vencido se seguía facturando. Ahora la
-- factura fiscal se rechaza (FS002) desde el día siguiente a la fecha límite;
-- el día límite todavía se factura. No se convierte en documento interno: es
-- un rechazo. Cuenta la fecha de Honduras (America/Tegucigalpa), no la del
-- servidor, que está en UTC: a las 7 de la noche del día límite en Honduras
-- ya es el día siguiente en UTC. Se comprueba en el mismo lugar y bajo el
-- mismo candado que el rango.
--
-- La factura fiscal del pedido consolidado fallaba siempre (42883) desde la
-- 0061: facturar_consolidado corre con search_path vacío y numero_de_factura
-- (0016) no fija el suyo y llamaba a solo_digitos sin esquema. Se recrea con
-- la misma firma, el mismo resultado y los mismos permisos (create or
-- replace los conserva), con public.solo_digitos y search_path vacío, así da
-- lo mismo desde dónde se la llame. El POS y facturar_pedido no cambian: ya
-- la llamaban con search_path = public.
--
-- Lo que NO cambia: la firma, el retorno, SECURITY INVOKER y el search_path
-- de siguiente_correlativo(); los contadores interno y de cotización; el
-- formato del número (numero_de_factura); quién decide si el documento es
-- fiscal (el CAI vencido no lo vuelve interno: lo rechaza); ninguna factura emitida, ningún contador y ningún dato. No mueve
-- el contador: ponerlo en la factura que sigue es un ajuste aparte del
-- dueño de la base. Idempotente.

create or replace function public.correlativo_del_rango(
  p_valor bigint,
  p_establecimiento text,
  p_punto_emision text,
  p_tipo_documento text
)
returns bigint
language sql
immutable
set search_path = ''
as $$
  select case
    when p_valor is null or p_valor < 1 then null
    when p_valor <= 99999999 then p_valor
    when p_valor > 9999999999999999 then null
    when p_valor / 100000000 = (
           public.solo_digitos(p_establecimiento, 3, '000')
        || public.solo_digitos(p_punto_emision, 3, '001')
        || public.solo_digitos(p_tipo_documento, 2, '01')
         )::bigint
      then nullif(p_valor % 100000000, 0)
    else null
  end
$$;

create or replace function public.numero_de_factura(
  p_correlativo bigint,
  p_cai text,
  p_rango_hasta bigint,
  p_fecha_limite date,
  p_establecimiento text,
  p_punto_emision text,
  p_tipo_documento text
)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when coalesce(btrim(coalesce(p_cai, '')), '') <> ''
     and coalesce(p_rango_hasta, 0) > 0
     and p_fecha_limite is not null
    then
      public.solo_digitos(p_establecimiento, 3, '000') || '-' ||
      public.solo_digitos(p_punto_emision, 3, '001')   || '-' ||
      public.solo_digitos(p_tipo_documento, 2, '01')   || '-' ||
      lpad(greatest(coalesce(p_correlativo, 0), 0)::text, 8, '0')
    else
      'FAC-' || lpad(greatest(coalesce(p_correlativo, 0), 0)::text, 5, '0')
  end
$$;

/*
  Si la fecha límite cubre el momento dado, con la fecha de Honduras. Sin
  fecha límite no hay CAI vigente. Recibe el momento para poder probarla con
  instantes fijos; la emisión le pasa now().
*/
create or replace function public.cai_vigente(p_fecha_limite date, p_momento timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((p_momento at time zone 'America/Tegucigalpa')::date <= p_fecha_limite, false)
$$;

create or replace function public.siguiente_correlativo(p_tipo text)
returns bigint
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_empresa uuid;
  v_numero  bigint;
  v_desde   bigint;
  v_hasta   bigint;
  v_rango_desde bigint;
  v_limite  date;
begin
  if p_tipo = 'cotizacion' then
    return siguiente_correlativo_de_cotizacion();
  end if;

  if current_user in ('authenticated', 'anon') then
    raise exception 'Los números de factura y de documento interno solo los asigna el registro de la venta'
      using errcode = '42501';
  end if;

  v_empresa := empresa_del_usuario();

  if v_empresa is null then
    raise exception 'El usuario no pertenece a ninguna empresa';
  end if;

  if p_tipo = 'factura' then
    update empresas
      set proximo_correlativo_factura = proximo_correlativo_factura + 1
      where id = v_empresa
      returning proximo_correlativo_factura - 1,
                rango_desde,
                public.correlativo_del_rango(rango_desde, establecimiento, punto_emision, tipo_documento),
                public.correlativo_del_rango(rango_hasta, establecimiento, punto_emision, tipo_documento),
                fecha_limite_emision
      into v_numero, v_rango_desde, v_desde, v_hasta, v_limite;

    if not public.cai_vigente(v_limite, now()) then
      raise exception 'El CAI venció el %. Tramita uno nuevo antes de emitir facturas fiscales',
        coalesce(to_char(v_limite, 'DD/MM/YYYY'), 'sin fecha límite')
        using errcode = 'FS002';
    end if;

    -- Sin «desde» el rango empieza en el primer correlativo; con uno que
    -- no se puede leer, no hay rango.
    if v_rango_desde is null then
      v_desde := 1;
    end if;

    if v_desde is null or v_hasta is null then
      raise exception 'El rango autorizado no corresponde al establecimiento, punto de emisión y tipo de documento configurados: revisa los datos fiscales antes de facturar'
        using errcode = 'FS001';
    end if;

    if v_numero < v_desde then
      raise exception 'La factura % es anterior al rango autorizado, que inicia en la %',
        lpad(v_numero::text, 8, '0'), lpad(v_desde::text, 8, '0')
        using errcode = 'FS001';
    end if;

    if v_numero > v_hasta then
      raise exception 'Se agotó el rango autorizado: la última factura permitida es la %. Tramita un CAI nuevo antes de facturar',
        lpad(v_hasta::text, 8, '0')
        using errcode = 'FS001';
    end if;

  elsif p_tipo = 'interno' then
    update empresas
      set proximo_correlativo_interno = proximo_correlativo_interno + 1
      where id = v_empresa
      returning proximo_correlativo_interno - 1 into v_numero;

  else
    raise exception 'Tipo de correlativo desconocido: %', p_tipo;
  end if;

  return v_numero;
end;
$$;

revoke execute on function public.correlativo_del_rango(bigint, text, text, text) from public, anon;
grant execute on function public.correlativo_del_rango(bigint, text, text, text) to authenticated, service_role;

revoke execute on function public.cai_vigente(date, timestamptz) from public, anon;
grant execute on function public.cai_vigente(date, timestamptz) to authenticated, service_role;

revoke execute on function public.siguiente_correlativo(text) from public, anon;
grant execute on function public.siguiente_correlativo(text) to authenticated, service_role;
