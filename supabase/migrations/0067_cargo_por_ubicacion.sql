-- El porcentaje adicional de tarjeta y enlace, activable por ubicación.
--
-- Hasta aquí el porcentaje (0044) era uno por empresa y por medio, y se cobraba en
-- todas las ubicaciones. La regla del negocio es que se cobre donde el administrador
-- lo decida (hoy, solo en los camiones). Los porcentajes siguen siendo los de la
-- empresa; lo nuevo decide DÓNDE se cobran:
--
-- - `ubicaciones.cobra_cargo`: si la ubicación cobra el porcentaje adicional. Nace
--   en verdadero para todas, también las que se creen después: la versión publicada
--   de la aplicación sigue vendiendo igual hasta que se publique la nueva. Esta
--   migración no apaga ninguna.
-- - Solo un administrador la cambia (configurar_cargo_de_ubicacion() o la tabla, con
--   el disparador de siempre), y cada cambio queda en `cambios_de_cargo_por_ubicacion`
--   con quién, cuándo, qué ubicación, el valor anterior y el nuevo.
-- - Decide la base. Donde no se cobra, la tasa que rige es 0: se acepta el cobro sin
--   cargo y se rechaza (LM007) uno que lo traiga. La regla es dónde se recibe el
--   dinero:
--     · venta: la ubicación de la venta;
--     · pedido: la ubicación que lo entrega y cobra (entregar_pedido de la 0059, que
--       cobra en la ubicación del usuario); al facturarlo después en otra ubicación se
--       conserva el cargo ya cobrado (0045/0061, sin cambios);
--     · abono: la ubicación de quien cobra; si no tiene una, la de lo que cubre. Si
--       cubre obligaciones de ubicaciones con reglas distintas y se cobra con tarjeta
--       o enlace, se rechaza (LM008): se registra por separado;
--     · venta sin conexión: la regla que regía en esa ubicación en la fecha de la
--       venta, según el historial. Si no era la que se usó, va a conciliación, como
--       un porcentaje distinto (0044).
--
-- No cambia ningún importe guardado: las ventas, abonos, pedidos, anulaciones y
-- devoluciones anteriores conservan el cargo y la tasa con que se cobraron. No toca
-- los porcentajes, los precios, el ISV, los contadores ni el CAI.

-- ─────────────────────────────────────────────────────────
-- LA MARCA DE CADA UBICACIÓN
-- ─────────────────────────────────────────────────────────
alter table public.ubicaciones
  add column if not exists cobra_cargo boolean not null default true;

comment on column public.ubicaciones.cobra_cargo is
  'Si en esta ubicación se cobra el porcentaje adicional de tarjeta y enlace (0067). Solo lo cambia un administrador.';

/*
  Solo un administrador la cambia. Mismo criterio que ubicaciones_fiscal_solo_admin()
  (0023) y ubicaciones_sin_conexion_solo_admin() (0027): vigila a la aplicación
  (`authenticated`/`anon`), no al dueño ni a las funciones SECURITY DEFINER. Al crear,
  quien no es administrador solo puede dejar el valor por omisión.
*/
create or replace function public.ubicaciones_cargo_solo_admin()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('authenticated', 'anon') or public.usuario_es_admin() then
    return new;
  end if;

  if (tg_op = 'INSERT' and new.cobra_cargo is distinct from true)
     or (tg_op = 'UPDATE' and new.cobra_cargo is distinct from old.cobra_cargo) then
    raise exception 'Solo un administrador decide si una ubicación cobra el porcentaje adicional'
      using errcode = '42501';
  end if;

  return new;
end $$;

drop trigger if exists ubicaciones_cargo_solo_admin on public.ubicaciones;
create trigger ubicaciones_cargo_solo_admin
  before insert or update on public.ubicaciones
  for each row execute function public.ubicaciones_cargo_solo_admin();

revoke execute on function public.ubicaciones_cargo_solo_admin() from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────
-- EL HISTORIAL DE CAMBIOS
-- ─────────────────────────────────────────────────────────
create table if not exists public.cambios_de_cargo_por_ubicacion (
  id                  bigint generated always as identity primary key,
  empresa_id          uuid not null references public.empresas (id),
  ubicacion_id        uuid not null references public.ubicaciones (id),
  cobraba             boolean not null,
  cobra               boolean not null,
  cambiado_por        uuid references public.usuarios (id),
  cambiado_por_nombre text not null,
  cambiado_en         timestamptz not null default now(),
  constraint cambios_de_cargo_por_ubicacion_cambia check (cobraba <> cobra)
);

create index if not exists idx_cambios_de_cargo_por_ubicacion
  on public.cambios_de_cargo_por_ubicacion (ubicacion_id, cambiado_en);

-- No se modifica ni se borra: el mismo disparador que el historial de la 0044.
drop trigger if exists cambios_de_cargo_por_ubicacion_inmutable on public.cambios_de_cargo_por_ubicacion;
create trigger cambios_de_cargo_por_ubicacion_inmutable
  before update or delete on public.cambios_de_cargo_por_ubicacion
  for each row execute function public.cambio_de_cargo_inmutable();

drop trigger if exists cambios_de_cargo_por_ubicacion_sin_vaciar on public.cambios_de_cargo_por_ubicacion;
create trigger cambios_de_cargo_por_ubicacion_sin_vaciar
  before truncate on public.cambios_de_cargo_por_ubicacion
  for each statement execute function public.cambio_de_cargo_inmutable();

-- El contador no escribe en ninguna tabla (0036).
drop trigger if exists impedir_escritura_del_contador on public.cambios_de_cargo_por_ubicacion;
create trigger impedir_escritura_del_contador
  before insert or update or delete or truncate on public.cambios_de_cargo_por_ubicacion
  for each statement execute function public.impedir_escritura_del_contador();

-- Solo lo escribe el disparador. Lo lee el administrador de la empresa.
alter table public.cambios_de_cargo_por_ubicacion enable row level security;
revoke all on public.cambios_de_cargo_por_ubicacion from public, anon, authenticated, service_role;
grant select on public.cambios_de_cargo_por_ubicacion to authenticated, service_role;

drop policy if exists cambios_de_cargo_por_ubicacion_lectura_admin on public.cambios_de_cargo_por_ubicacion;
create policy cambios_de_cargo_por_ubicacion_lectura_admin on public.cambios_de_cargo_por_ubicacion
  for select to authenticated
  using (empresa_id = (select public.empresa_del_usuario()) and (select public.usuario_es_admin()));

/*
  Anota cada cambio. Quién: el usuario de la sesión; fuera de la aplicación (SQL
  Editor) no hay usuario y lo dice el nombre.
*/
create or replace function public.anotar_cambio_de_cargo_de_ubicacion()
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

  insert into public.cambios_de_cargo_por_ubicacion (empresa_id, ubicacion_id, cobraba, cobra, cambiado_por, cambiado_por_nombre)
  values (new.empresa_id, new.id, old.cobra_cargo, new.cobra_cargo, v_usuario.id, coalesce(v_usuario.nombre, 'Fuera de la aplicación'));

  return null;
end $$;

revoke execute on function public.anotar_cambio_de_cargo_de_ubicacion() from public, anon, authenticated;

drop trigger if exists anotar_cambio_de_cargo_de_ubicacion on public.ubicaciones;
create trigger anotar_cambio_de_cargo_de_ubicacion
  after update of cobra_cargo on public.ubicaciones
  for each row
  when (old.cobra_cargo is distinct from new.cobra_cargo)
  execute function public.anotar_cambio_de_cargo_de_ubicacion();

-- ─────────────────────────────────────────────────────────
-- CAMBIARLA
-- ─────────────────────────────────────────────────────────
/*
  Solo un administrador, para una ubicación de su empresa. Errores: 42501, sin
  permiso (también el contador) o la ubicación no es de su empresa; 22023, sin
  valor. Volver a pedir el valor que ya tiene no anota nada.
*/
create or replace function public.configurar_cargo_de_ubicacion(p_ubicacion uuid, p_cobra boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ubicacion public.ubicaciones;
begin
  if not public.usuario_es_admin() then
    raise exception 'Solo un administrador decide dónde se cobra el porcentaje adicional' using errcode = '42501';
  end if;

  if p_cobra is null then
    raise exception 'Indica si la ubicación cobra el porcentaje adicional' using errcode = '22023';
  end if;

  select * into v_ubicacion from public.ubicaciones u
   where u.id = p_ubicacion and u.empresa_id = public.empresa_del_usuario()
   for update;

  if not found then
    raise exception 'La ubicación no existe en tu empresa' using errcode = '42501';
  end if;

  if v_ubicacion.cobra_cargo is distinct from p_cobra then
    update public.ubicaciones set cobra_cargo = p_cobra where id = v_ubicacion.id;
  end if;

  return jsonb_build_object('ubicacion_id', v_ubicacion.id, 'cobraba', v_ubicacion.cobra_cargo, 'cobra', p_cobra);
end $$;

revoke execute on function public.configurar_cargo_de_ubicacion(uuid, boolean) from public, anon;
grant execute on function public.configurar_cargo_de_ubicacion(uuid, boolean) to authenticated;

-- ─────────────────────────────────────────────────────────
-- QUÉ REGÍA EN UNA UBICACIÓN
-- ─────────────────────────────────────────────────────────
/*
  Sin fecha, lo de ahora. Con fecha, lo que regía entonces según el historial: el
  valor nuevo del último cambio anterior, o el anterior del primer cambio posterior.
  Sin ubicación (o de otra empresa) se cobra, como antes de esta migración.
*/
create or replace function public.ubicacion_cobra_cargo(p_empresa uuid, p_ubicacion uuid, p_en timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select c.cobra from public.cambios_de_cargo_por_ubicacion c
      where p_en is not null and c.empresa_id = p_empresa and c.ubicacion_id = p_ubicacion and c.cambiado_en <= p_en
      order by c.cambiado_en desc, c.id desc
      limit 1),
    (select c.cobraba from public.cambios_de_cargo_por_ubicacion c
      where p_en is not null and c.empresa_id = p_empresa and c.ubicacion_id = p_ubicacion and c.cambiado_en > p_en
      order by c.cambiado_en, c.id
      limit 1),
    (select u.cobra_cargo from public.ubicaciones u where u.id = p_ubicacion and u.empresa_id = p_empresa),
    true
  )
$$;

-- La tasa de la empresa (0044) donde la ubicación cobra; 0 donde no.
create or replace function public.tasa_de_cargo_en(p_empresa uuid, p_ubicacion uuid, p_medio text, p_en timestamptz)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case when public.ubicacion_cobra_cargo(p_empresa, p_ubicacion, p_en)
              then public.tasa_de_cargo(p_empresa, p_medio, p_en)
              else 0::numeric end
$$;

/*
  cargo_de_cobros_distinto() de la 0044 con la ubicación que recibe el dinero. Donde
  no se cobra, el mensaje lo dice con el nombre de la ubicación.
*/
create or replace function public.cargo_de_cobros_distinto(p_cobros jsonb, p_empresa uuid, p_ubicacion uuid, p_en timestamptz)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cobro    jsonb;
  v_medio    text;
  v_tasa     numeric;
  v_cargo    numeric;
  v_rige     numeric;
  v_cobra    boolean := public.ubicacion_cobra_cargo(p_empresa, p_ubicacion, p_en);
  v_lugar    text;
  v_etiqueta text;
begin
  for v_cobro in select * from jsonb_array_elements(p_cobros) loop
    v_medio := v_cobro->>'medio';

    continue when v_medio not in ('tarjeta', 'enlace');

    v_tasa  := round((v_cobro->>'tasa')::numeric, 2);
    v_cargo := (v_cobro->>'cargo')::numeric;

    continue when v_tasa is null and v_cargo is null;

    v_rige := public.tasa_de_cargo_en(p_empresa, p_ubicacion, v_medio, p_en);

    if coalesce(v_tasa, v_rige) <> v_rige
       or (v_cargo is not null and v_cargo <> public.cargo_de_cobro(v_medio, (v_cobro->>'monto')::numeric, v_rige)) then
      v_etiqueta := case v_medio when 'tarjeta' then 'Tarjeta' else 'Enlace de pago' end;
      v_lugar := coalesce((select u.nombre from public.ubicaciones u where u.id = p_ubicacion and u.empresa_id = p_empresa), 'esta ubicación');

      if p_en is null and not v_cobra then
        return format('En %s no se cobra porcentaje adicional por %s. Revisa el total y vuelve a confirmar.',
          v_lugar, lower(v_etiqueta));
      end if;

      if p_en is null then
        return format('El porcentaje adicional de %s es %s %%. Revisa el total y vuelve a confirmar.',
          v_etiqueta, trim_scale(v_rige));
      end if;

      if not v_cobra then
        return format('%s se cobró con %s, y en la fecha de la venta %s no cobraba porcentaje adicional',
          v_etiqueta, coalesce(trim_scale(v_tasa)::text || ' %', 'otro porcentaje'), v_lugar);
      end if;

      return format('%s se cobró con %s, y en la fecha de la venta regía %s %%',
        v_etiqueta, coalesce(trim_scale(v_tasa)::text || ' %', 'otro porcentaje'), trim_scale(v_rige));
    end if;
  end loop;

  return null;
end $$;

-- cobros_con_tasa() de la 0044 con la ubicación que recibe el dinero.
create or replace function public.cobros_con_tasa(p_cobros jsonb, p_empresa uuid, p_ubicacion uuid, p_en timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'medio', c->>'medio',
        'monto', round((c->>'monto')::numeric, 2),
        'cargo', round(coalesce((c->>'cargo')::numeric, 0), 2),
        'referencia', btrim(coalesce(c->>'referencia', '')),
        'tasa', case
          when c->>'medio' not in ('tarjeta', 'enlace') then 0
          when c->>'tasa' is not null then round((c->>'tasa')::numeric, 2)
          when c->>'cargo' is null then 0
          when (c->>'cargo')::numeric = public.cargo_de_cobro(
                 c->>'medio', (c->>'monto')::numeric, public.tasa_de_cargo_en(p_empresa, p_ubicacion, c->>'medio', p_en))
            then public.tasa_de_cargo_en(p_empresa, p_ubicacion, c->>'medio', p_en)
        end
      )
      order by c->>'medio'
    ),
    '[]'::jsonb
  )
  from jsonb_array_elements(p_cobros) c
$$;

/*
  Las de la 0044, sin la ubicación: la del usuario que cobra. Es la de
  entregar_pedido() (0059), que cobra en la ubicación del usuario (v_origen). Sin
  sesión no hay ubicación y rige la tasa de la empresa, como antes.
*/
create or replace function public.cargo_de_cobros_distinto(p_cobros jsonb, p_empresa uuid, p_en timestamptz default null)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select public.cargo_de_cobros_distinto(p_cobros, p_empresa, public.ubicacion_del_usuario(), p_en)
$$;

create or replace function public.cobros_con_tasa(p_cobros jsonb, p_empresa uuid, p_en timestamptz default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select public.cobros_con_tasa(p_cobros, p_empresa, public.ubicacion_del_usuario(), p_en)
$$;

revoke execute on function
  public.ubicacion_cobra_cargo(uuid, uuid, timestamptz),
  public.tasa_de_cargo_en(uuid, uuid, text, timestamptz),
  public.cargo_de_cobros_distinto(jsonb, uuid, uuid, timestamptz),
  public.cobros_con_tasa(jsonb, uuid, uuid, timestamptz),
  public.cargo_de_cobros_distinto(jsonb, uuid, timestamptz),
  public.cobros_con_tasa(jsonb, uuid, timestamptz)
from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────
-- VENDER Y COBRAR EN LÍNEA
-- ─────────────────────────────────────────────────────────
/*
  La de la 0044 con un cambio al final: el cargo se compara con la tasa que rige en
  la ubicación de la venta.
*/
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
  p_con_isv            boolean default true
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

  v_venta := registrar_venta_ubicacion(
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

/*
  La de la 0044 con la ubicación que recibe el dinero: la de quien cobra; si no
  tiene una, la de lo que el abono cubrió (registrar_pago_cliente ya lo repartió).
  Si cubrió obligaciones de ubicaciones con reglas distintas y se cobra con tarjeta
  o enlace, no se elige una en silencio: se rechaza todo (LM008).
*/
create or replace function public.registrar_pago_con_medios(
  p_cliente_id         uuid,
  p_monto              numeric,
  p_cobros             jsonb,
  p_clave_idempotencia text default null,
  p_nota               text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invalidos text;
  v_pago      jsonb;
  v_pago_id   uuid;
  v_guardados jsonb;
  v_empresa   uuid;
  v_ubicacion uuid := ubicacion_del_usuario();
  v_reglas    integer;
begin
  v_invalidos := medios_de_cobro_invalidos(p_cobros);

  if v_invalidos is not null then
    raise exception '%', v_invalidos using errcode = 'LM001';
  end if;

  if p_monto is null or suma_de_cobros(p_cobros) <> round(p_monto, 2) then
    raise exception 'Los medios de pago no suman el monto del abono'
      using errcode = 'LM002';
  end if;

  v_pago := registrar_pago_cliente(p_cliente_id, p_monto, p_clave_idempotencia, p_nota);
  v_pago_id := (v_pago->>'pago_id')::uuid;

  if (v_pago->>'repetido')::boolean then
    v_guardados := cobros_guardados(null, v_pago_id);

    if v_guardados <> '[]'::jsonb and v_guardados <> cobros_normalizados(p_cobros) then
      raise exception 'La clave % ya se usó con otros medios de pago', p_clave_idempotencia
        using errcode = 'LM005';
    end if;

    return v_pago;
  end if;

  select p.empresa_id into v_empresa from pagos p where p.id = v_pago_id;

  if v_ubicacion is null and exists (
    select 1 from jsonb_array_elements(p_cobros) c where c->>'medio' in ('tarjeta', 'enlace')
  ) then
    select count(distinct ubicacion_cobra_cargo(v_empresa, o.ubicacion, null)), (array_agg(o.ubicacion order by o.ubicacion))[1]
      into v_reglas, v_ubicacion
      from (
        select v.ubicacion_id as ubicacion
          from abonos a join ventas v on v.id = a.venta_id
         where a.pago_id = v_pago_id
        union all
        select s.ubicacion_id
          from abonos_saldo_inicial a join saldos_iniciales_cliente s on s.id = a.saldo_inicial_id
         where a.pago_id = v_pago_id
      ) o;

    if v_reglas > 1 then
      raise exception 'Este abono cubre deudas de ubicaciones donde el porcentaje adicional se cobra y de otras donde no. Regístralo por separado, un abono para cada una'
        using errcode = 'LM008';
    end if;
  end if;

  v_invalidos := cargo_de_cobros_distinto(p_cobros, v_empresa, v_ubicacion, null);

  if v_invalidos is not null then
    raise exception '%', v_invalidos using errcode = 'LM007';
  end if;

  perform guardar_cobros_de_pago(v_pago_id, cobros_con_tasa(p_cobros, v_empresa, v_ubicacion, null));

  return v_pago;
end $$;

-- ─────────────────────────────────────────────────────────
-- SIN CONEXIÓN
-- ─────────────────────────────────────────────────────────
-- La de la 0044, con lo que regía en la ubicación de la venta en su fecha.
create or replace function public.sincronizar_venta_con_medios(
  p_clave_idempotencia text,
  p_usuario_auth       uuid,
  p_ubicacion_id       uuid,
  p_dispositivo        text,
  p_numero_provisional text,
  p_registrada_en      timestamptz,
  p_reloj_dispositivo  timestamptz,
  p_tasa_isv           numeric,
  p_renglones          jsonb,
  p_total_cobrado      numeric,
  p_forma_pago         text,
  p_cobros             jsonb,
  p_cliente_id         uuid default null,
  p_nombre_cliente     text default null,
  p_rtn_comprador      text default '',
  p_fecha_vencimiento  date default null,
  p_nota               text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invalidos text;
  v_respuesta jsonb;
  v_empresa   uuid := (select u.empresa_id from usuarios u where u.auth_id = auth.uid() limit 1);
begin
  v_invalidos := medios_sin_conexion_invalidos(p_forma_pago, p_cobros, p_total_cobrado);

  if v_invalidos is not null then
    raise exception '%', v_invalidos using errcode = 'OF001';
  end if;

  v_respuesta := recibir_venta_sin_conexion(
    p_clave_idempotencia, p_usuario_auth, p_ubicacion_id, p_dispositivo, p_numero_provisional,
    p_registrada_en, p_reloj_dispositivo, p_tasa_isv, p_renglones, p_total_cobrado, p_forma_pago,
    p_cliente_id, p_nombre_cliente, p_rtn_comprador, p_fecha_vencimiento, p_nota,
    case when coalesce(jsonb_array_length(p_cobros), 0) > 0
         then cargo_de_cobros_distinto(p_cobros, v_empresa, p_ubicacion_id, p_registrada_en) end);

  if not guardar_cobros_sin_conexion(
       v_empresa, v_respuesta,
       cobros_con_tasa(coalesce(p_cobros, '[]'::jsonb), v_empresa, p_ubicacion_id, p_registrada_en)) then
    raise exception 'La clave % ya se usó con otros medios de pago', p_clave_idempotencia
      using errcode = 'OF003';
  end if;

  return v_respuesta;
end $$;

-- La de la 0044: un rescate siempre va a conciliación; la tasa se deduce en la ubicación de la venta.
create or replace function public.rescatar_venta_con_medios(
  p_clave_idempotencia text,
  p_usuario_auth       uuid,
  p_ubicacion_id       uuid,
  p_dispositivo        text,
  p_numero_provisional text,
  p_registrada_en      timestamptz,
  p_reloj_dispositivo  timestamptz,
  p_tasa_isv           numeric,
  p_renglones          jsonb,
  p_total_cobrado      numeric,
  p_forma_pago         text,
  p_cobros             jsonb,
  p_cliente_id         uuid default null,
  p_nombre_cliente     text default null,
  p_rtn_comprador      text default '',
  p_fecha_vencimiento  date default null,
  p_nota               text default '',
  p_lote               text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin     usuarios := acceso_administrador(auth.uid());
  v_detalle   text;
  v_codigo    text;
  v_respuesta jsonb;
begin
  v_detalle := medios_sin_conexion_invalidos(p_forma_pago, p_cobros, p_total_cobrado);
  v_codigo  := case when v_detalle is not null then 'OF001' end;

  if v_detalle is null then
    v_respuesta := rescatar_venta_sin_conexion(
      p_clave_idempotencia, p_usuario_auth, p_ubicacion_id, p_dispositivo, p_numero_provisional,
      p_registrada_en, p_reloj_dispositivo, p_tasa_isv, p_renglones, p_total_cobrado, p_forma_pago,
      p_cliente_id, p_nombre_cliente, p_rtn_comprador, p_fecha_vencimiento, p_nota, p_lote);

    if v_respuesta->>'estado' = 'rechazado'
       or guardar_cobros_sin_conexion(
            v_admin.empresa_id, v_respuesta,
            cobros_con_tasa(coalesce(p_cobros, '[]'::jsonb), v_admin.empresa_id, p_ubicacion_id, p_registrada_en)) then
      return v_respuesta;
    end if;

    v_detalle := 'La clave ya se usó con otros medios de pago';
    v_codigo  := 'OF003';
  end if;

  insert into auditoria_rescates (
    empresa_id, administrador_id, lote, clave, usuario_auth, dispositivo, resultado, codigo, detalle
  ) values (
    v_admin.empresa_id, v_admin.id, nullif(btrim(coalesce(p_lote, '')), ''), p_clave_idempotencia,
    p_usuario_auth, p_dispositivo, 'rechazado', v_codigo, v_detalle
  );

  return jsonb_build_object('estado', 'rechazado', 'codigo', v_codigo, 'detalle', v_detalle);
end $$;
