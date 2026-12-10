-- Clientes por ubicación: cada ubicación ve y gestiona su cartera.
--
-- Decisión del propietario (FASE B, 2026-12-09), alternativa B: el cliente sigue siendo
-- único por empresa (la empresa es dueña del registro) y se asocia de forma explícita a
-- una o varias ubicaciones (cada ubicación es dueña de su cartera y de lo que se opera en
-- ella). El usuario solo identifica al responsable: reasignarlo NO traslada clientes,
-- facturas, cotizaciones, saldos ni operaciones.
--
--   clientes_ubicaciones  la cartera: cliente, ubicación, de dónde salió la asociación
--                         (evidencia, alta, rtn, admin, venta_admin, saldo_inicial), quién
--                         y cuándo. Se desactiva, nunca se borra.
--   cambios_de_cartera    bitácora inmutable: altas, asociaciones, desasociaciones,
--                         vinculaciones por RTN y búsquedas (también las fallidas, que
--                         sirven de límite contra la enumeración).
--
-- Quién ve qué:
--   · administrador: todo, como hoy;
--   · contador: lo que ve hoy (todos los clientes y cotizaciones), sin escribir nada;
--   · vendedor: los clientes asociados a SU ubicación y las cotizaciones de SU ubicación.
--   Lo decide la base (RLS y funciones), no la pantalla.
--
-- Escritura:
--   · el cliente nuevo se crea con crear_cliente(), que lo asocia a la ubicación de quien
--     lo registra en la misma transacción; ya no se inserta directo en la tabla;
--   · una venta exige que el cliente esté en la cartera de la ubicación de la venta. La
--     aplicación anterior, o una caché vieja, con un cliente ajeno recibe LV004: en línea
--     se rechaza y sin conexión la venta pasa a conciliación (la 0044 ya traduce LV004).
--     Nunca crea una asociación por su cuenta. El administrador sí puede vender o
--     conciliar con cualquier cliente: su venta lo asocia a esa ubicación (venta_admin);
--   · la factura de un pedido interubicación no se valida otra vez: el pedido ya exigió
--     que el cliente fuera de la cartera de la ubicación que factura. Entregar un pedido
--     no asocia el cliente al origen: la participación logística no hace cartera;
--   · un saldo inicial asocia su cliente a la ubicación del saldo;
--   · los precios especiales los cambia quien tiene «clients» y el cliente en su cartera
--     (o el administrador). Siguen siendo por cliente, como decidió la 0057.
--
-- Clientes de otra ubicación: buscar_cliente_por_rtn() con el RTN exacto (13 o 14
-- dígitos). Sin coincidencias parciales por nombre ni teléfono, con un límite por hora,
-- devolviendo solo lo mínimo y anotando cada búsqueda. Sin RTN, con RTN repetido o
-- ambiguo: lo asocia el administrador (asociar_cliente_a_ubicacion).
--   · Para vender (sin p_destino): lo agrega a la cartera de quien busca.
--   · Para un pedido (con p_destino): solo lo identifica, con sus precios especiales,
--     entre los clientes de la cartera del destino. No asocia nada.
--
-- Datos anteriores: la cartera se llena solo con evidencia de operaciones comerciales,
-- nunca con la ubicación actual de quien creó al cliente: la ubicación de cada venta
-- (las de pedido cuentan para la ubicación que factura), la de cada pago registrado en
-- una ubicación que no sea la prima de un pedido, y la de cada saldo inicial vigente.
-- Un cliente sin evidencia queda sin asociar: solo lo ven el administrador y el
-- contador hasta que el administrador lo asigne.
--
-- Cotizaciones: guardan la ubicación donde se crean, la pone la base. Las anteriores
-- quedan con ubicacion_id NULL, «ubicación no determinada»: las ven el administrador y
-- el contador, y el administrador las asigna. Ni el creador conserva acceso si cambia
-- de ubicación.
--
-- Facturas: ventas.usuario_nombre guarda el nombre del emisor (usuarios.nombre de
-- ventas.usuario_id) al registrarla. Lo pone la base, nunca el navegador. Las anteriores
-- quedan NULL: la pantalla muestra el nombre actual del usuario y lo marca como tal.
--
-- No cambia facturas, pagos, saldos, precios ni identificadores existentes. No toca las
-- funciones de venta, cobro, pedidos ni reportes: lo nuevo son disparadores y políticas.

-- ─────────────────────────────────────────────────────────
-- LA CARTERA
-- ─────────────────────────────────────────────────────────

create table if not exists public.clientes_ubicaciones (
  id                   uuid primary key default gen_random_uuid(),
  empresa_id           uuid not null references public.empresas (id) on delete cascade,
  cliente_id           uuid not null,
  ubicacion_id         uuid not null,
  origen               text not null,
  activa               boolean not null default true,
  creado_por           uuid references public.usuarios (id) on delete set null,
  creado_en            timestamptz not null default now(),
  desactivada_por      uuid references public.usuarios (id) on delete set null,
  desactivada_en       timestamptz,
  motivo_desactivacion text,

  constraint clientes_ubicaciones_cliente_de_la_empresa
    foreign key (cliente_id, empresa_id) references public.clientes (id, empresa_id) on delete cascade,
  constraint clientes_ubicaciones_ubicacion_de_la_empresa
    foreign key (ubicacion_id, empresa_id) references public.ubicaciones (id, empresa_id),
  constraint clientes_ubicaciones_una_por_par unique (cliente_id, ubicacion_id),
  constraint clientes_ubicaciones_origen_valido
    check (origen in ('evidencia', 'alta', 'rtn', 'admin', 'venta_admin', 'saldo_inicial')),
  constraint clientes_ubicaciones_desactivacion_completa
    check (activa = (desactivada_en is null))
);

create index if not exists idx_clientes_ubicaciones_ubicacion
  on public.clientes_ubicaciones (empresa_id, ubicacion_id) where activa;

comment on table public.clientes_ubicaciones is
  'Cartera de cada ubicación (0059). Una fila por cliente y ubicación; se desactiva, nunca se borra.';

create table if not exists public.cambios_de_cartera (
  id           bigint generated always as identity primary key,
  empresa_id   uuid not null references public.empresas (id) on delete cascade,
  cliente_id   uuid references public.clientes (id) on delete set null,
  ubicacion_id uuid references public.ubicaciones (id) on delete set null,
  accion       text not null,
  usuario_id   uuid references public.usuarios (id) on delete set null,
  motivo       text not null default '',
  creado_en    timestamptz not null default now(),

  constraint cambios_de_cartera_accion_valida check (accion in (
    'alta', 'asociacion', 'desasociacion', 'vinculacion_rtn',
    'consulta_pedido', 'busqueda_sin_resultado', 'busqueda_ambigua'
  ))
);

create index if not exists idx_cambios_de_cartera_usuario
  on public.cambios_de_cartera (usuario_id, creado_en);

comment on table public.cambios_de_cartera is
  'Bitácora inmutable de la cartera (0059). Las búsquedas por RTN no guardan el RTN buscado.';

create or replace function public.bitacora_de_cartera_inmutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'La bitácora de la cartera no se modifica ni se borra' using errcode = '42501';
end $$;

drop trigger if exists cambios_de_cartera_no_cambia on public.cambios_de_cartera;
create trigger cambios_de_cartera_no_cambia
  before update or delete on public.cambios_de_cartera
  for each row execute function public.bitacora_de_cartera_inmutable();

drop trigger if exists cambios_de_cartera_no_se_vacia on public.cambios_de_cartera;
create trigger cambios_de_cartera_no_se_vacia
  before truncate on public.cambios_de_cartera
  for each statement execute function public.bitacora_de_cartera_inmutable();

drop trigger if exists clientes_ubicaciones_no_se_vacia on public.clientes_ubicaciones;
create trigger clientes_ubicaciones_no_se_vacia
  before truncate on public.clientes_ubicaciones
  for each statement execute function public.bitacora_de_cartera_inmutable();

drop trigger if exists impedir_escritura_del_contador on public.clientes_ubicaciones;
create trigger impedir_escritura_del_contador
  before insert or update or delete or truncate on public.clientes_ubicaciones
  for each statement execute function public.impedir_escritura_del_contador();

drop trigger if exists impedir_escritura_del_contador on public.cambios_de_cartera;
create trigger impedir_escritura_del_contador
  before insert or update or delete or truncate on public.cambios_de_cartera
  for each statement execute function public.impedir_escritura_del_contador();

/*
  La cartera con los datos que ya existen, solo por evidencia de operaciones.
*/
insert into public.clientes_ubicaciones (empresa_id, cliente_id, ubicacion_id, origen, creado_en)
select x.empresa_id, x.cliente_id, x.ubicacion_id, 'evidencia', min(x.fecha)
  from (
    select v.empresa_id, v.cliente_id, v.ubicacion_id, v.fecha
      from public.ventas v
     where v.cliente_id is not null and v.ubicacion_id is not null
    union all
    select p.empresa_id, p.cliente_id, p.ubicacion_id, p.fecha
      from public.pagos p
     where p.cliente_id is not null and p.ubicacion_id is not null and p.pedido_id is null
    union all
    select s.empresa_id, s.cliente_id, s.ubicacion_id, s.registrado_en
      from public.saldos_iniciales_cliente s
     where s.estado = 'vigente'
  ) x
  join public.clientes c on c.id = x.cliente_id and c.empresa_id = x.empresa_id
  join public.ubicaciones u on u.id = x.ubicacion_id and u.empresa_id = x.empresa_id
 group by x.empresa_id, x.cliente_id, x.ubicacion_id
on conflict (cliente_id, ubicacion_id) do nothing;

-- ─────────────────────────────────────────────────────────
-- QUIÉN VE A UN CLIENTE
-- ─────────────────────────────────────────────────────────

/* El cliente está en la cartera activa de esa ubicación. */
create or replace function public.cliente_asociado(p_cliente uuid, p_ubicacion uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.clientes_ubicaciones cu
     where cu.cliente_id = p_cliente and cu.ubicacion_id = p_ubicacion and cu.activa
  )
$$;

/*
  Quien consulta puede ver al cliente: el administrador y el contador, todos los de
  su empresa; los demás, los de la cartera de su ubicación.
*/
create or replace function public.cliente_en_mi_cartera(p_cliente uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    public.usuario_es_admin()
    or public.usuario_es_contador()
    or public.cliente_asociado(p_cliente, public.ubicacion_del_usuario()),
    false
  )
$$;

revoke execute on function public.cliente_asociado(uuid, uuid) from public, anon;
revoke execute on function public.cliente_en_mi_cartera(uuid) from public, anon;
grant execute on function public.cliente_asociado(uuid, uuid) to authenticated;
grant execute on function public.cliente_en_mi_cartera(uuid) to authenticated;

/* Anota en la cartera; si estaba desactivada, la reactiva. */
create or replace function public.asociar_a_cartera(
  p_empresa uuid, p_cliente uuid, p_ubicacion uuid, p_origen text, p_usuario uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.clientes_ubicaciones (empresa_id, cliente_id, ubicacion_id, origen, creado_por)
  values (p_empresa, p_cliente, p_ubicacion, p_origen, p_usuario)
  on conflict (cliente_id, ubicacion_id) do update
     set activa = true, origen = excluded.origen, creado_por = excluded.creado_por, creado_en = now(),
         desactivada_por = null, desactivada_en = null, motivo_desactivacion = null
   where not public.clientes_ubicaciones.activa;
end $$;

revoke execute on function public.asociar_a_cartera(uuid, uuid, uuid, text, uuid) from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────
-- POLÍTICAS
-- ─────────────────────────────────────────────────────────

alter table public.clientes_ubicaciones enable row level security;
alter table public.cambios_de_cartera enable row level security;

drop policy if exists clientes_ubicaciones_lectura on public.clientes_ubicaciones;
create policy clientes_ubicaciones_lectura on public.clientes_ubicaciones
  for select to authenticated
  using (
    empresa_id = (select public.empresa_del_usuario())
    and (
      (select public.usuario_es_admin())
      or (select public.usuario_es_contador())
      or ubicacion_id = (select public.ubicacion_del_usuario())
    )
  );

drop policy if exists cambios_de_cartera_lectura_admin on public.cambios_de_cartera;
create policy cambios_de_cartera_lectura_admin on public.cambios_de_cartera
  for select to authenticated
  using (empresa_id = (select public.empresa_del_usuario()) and (select public.usuario_es_admin()));

revoke all on public.clientes_ubicaciones from anon, authenticated;
revoke all on public.cambios_de_cartera from anon, authenticated;
grant select on public.clientes_ubicaciones to authenticated;
grant select on public.cambios_de_cartera to authenticated;

-- Clientes: se ven y se cambian los de la cartera. El alta ya no es directa.
drop policy if exists clientes_lectura on public.clientes;
create policy clientes_lectura on public.clientes
  for select to authenticated
  using (empresa_id = public.empresa_del_usuario() and public.cliente_en_mi_cartera(id));

drop policy if exists clientes_cambio on public.clientes;
create policy clientes_cambio on public.clientes
  for update to authenticated
  using (empresa_id = public.empresa_del_usuario() and public.cliente_en_mi_cartera(id))
  with check (
    empresa_id = public.empresa_del_usuario()
    and (select public.usuario_tiene_permiso('clients'))
    and public.cliente_en_mi_cartera(id)
  );

drop policy if exists clientes_alta on public.clientes;
revoke insert on public.clientes from authenticated;

-- Precios especiales: se ven los de los clientes que se ven.
drop policy if exists precios_por_cliente_lectura on public.precios_por_cliente;
create policy precios_por_cliente_lectura on public.precios_por_cliente
  for select to authenticated
  using (empresa_id = public.empresa_del_usuario() and public.cliente_en_mi_cartera(cliente_id));

-- ─────────────────────────────────────────────────────────
-- ALTA DE CLIENTES
-- ─────────────────────────────────────────────────────────

/*
  Crea el cliente y lo asocia a la ubicación de quien lo registra, en una transacción.
  El administrador puede indicar la ubicación (p_ubicacion); sin ubicación queda por
  asignar. Un vendedor sin ubicación no registra clientes (CU006). Si el RTN ya es de
  otro cliente de la empresa, el vendedor debe vincularlo en vez de duplicarlo (CU003).
  Errores: 42501 sin permiso; CU001 datos; CU003 RTN existente; CU006 sin ubicación.
*/
create or replace function public.crear_cliente(
  p_nombre    text,
  p_rtn       text default '',
  p_telefono  text default '',
  p_direccion text default '',
  p_email     text default '',
  p_ubicacion uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_empresa   uuid := public.empresa_del_usuario();
  v_usuario   uuid := public.usuario_actual();
  v_admin     boolean := coalesce(public.usuario_es_admin(), false);
  v_ubicacion uuid;
  v_rtn       text := btrim(coalesce(p_rtn, ''));
  v_cliente   public.clientes;
begin
  if v_empresa is null or v_usuario is null or coalesce(public.usuario_es_contador(), false)
     or not (public.usuario_tiene_permiso('clients') or public.usuario_tiene_permiso('pos')
             or public.usuario_tiene_permiso('quotes')) then
    raise exception 'No tienes permiso para registrar clientes' using errcode = '42501';
  end if;

  if btrim(coalesce(p_nombre, '')) = '' then
    raise exception 'El nombre del cliente es obligatorio' using errcode = 'CU001';
  end if;

  if v_admin then
    v_ubicacion := coalesce(p_ubicacion, public.ubicacion_del_usuario());

    if v_ubicacion is not null and not exists (
      select 1 from public.ubicaciones u where u.id = v_ubicacion and u.empresa_id = v_empresa
    ) then
      raise exception 'La ubicación no existe en tu empresa' using errcode = '42501';
    end if;
  else
    v_ubicacion := public.ubicacion_del_usuario();

    if v_ubicacion is null then
      raise exception 'No tienes una ubicación asignada: pide que te asignen una antes de registrar clientes'
        using errcode = 'CU006';
    end if;

    if regexp_replace(v_rtn, '\D', '', 'g') <> '' and exists (
      select 1 from public.clientes c
       where c.empresa_id = v_empresa
         and regexp_replace(c.rtn, '\D', '', 'g') = regexp_replace(v_rtn, '\D', '', 'g')
    ) then
      raise exception 'Ya existe un cliente con ese RTN: búscalo por RTN para agregarlo a tu cartera'
        using errcode = 'CU003';
    end if;
  end if;

  insert into public.clientes (empresa_id, nombre, rtn, telefono, direccion, email)
  values (v_empresa, btrim(p_nombre), v_rtn, btrim(coalesce(p_telefono, '')),
          btrim(coalesce(p_direccion, '')), btrim(coalesce(p_email, '')))
  returning * into v_cliente;

  if v_ubicacion is not null then
    perform public.asociar_a_cartera(v_empresa, v_cliente.id, v_ubicacion, 'alta', v_usuario);
  end if;

  insert into public.cambios_de_cartera (empresa_id, cliente_id, ubicacion_id, accion, usuario_id)
  values (v_empresa, v_cliente.id, v_ubicacion, 'alta', v_usuario);

  return to_jsonb(v_cliente);
end $$;

revoke execute on function public.crear_cliente(text, text, text, text, text, uuid) from public, anon;
grant execute on function public.crear_cliente(text, text, text, text, text, uuid) to authenticated;

-- ─────────────────────────────────────────────────────────
-- CLIENTES DE OTRA UBICACIÓN: RTN EXACTO
-- ─────────────────────────────────────────────────────────

/*
  Sin p_destino: agrega a la cartera de quien busca al cliente con ese RTN exacto.
  Con p_destino: identifica, entre la cartera del destino, al cliente de un pedido y
  devuelve sus precios especiales; no asocia nada.
  Respuestas: { estado: vinculado | ya_en_cartera | encontrado | no_encontrado | ambiguo }.
  Errores: 42501 sin permiso; CU001 RTN no válido; CU004 demasiadas búsquedas; CU006.
*/
create or replace function public.buscar_cliente_por_rtn(p_rtn text, p_destino uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_empresa   uuid := public.empresa_del_usuario();
  v_usuario   uuid := public.usuario_actual();
  v_ubicacion uuid := public.ubicacion_del_usuario();
  v_rtn       text := regexp_replace(coalesce(p_rtn, ''), '\D', '', 'g');
  v_ids       uuid[];
  v_cliente   public.clientes;
  v_accion    text;
begin
  if v_empresa is null or v_usuario is null or coalesce(public.usuario_es_contador(), false) then
    raise exception 'No tienes permiso para buscar clientes' using errcode = '42501';
  end if;

  if p_destino is null and not (public.usuario_tiene_permiso('clients') or public.usuario_tiene_permiso('pos')
                                or public.usuario_tiene_permiso('quotes')) then
    raise exception 'No tienes permiso para buscar clientes' using errcode = '42501';
  end if;

  if p_destino is not null and not public.usuario_tiene_permiso('pos') then
    raise exception 'No tienes permiso para enviar pedidos' using errcode = '42501';
  end if;

  if v_ubicacion is null and not (p_destino is not null and coalesce(public.usuario_es_admin(), false)) then
    raise exception 'No tienes una ubicación asignada' using errcode = 'CU006';
  end if;

  if length(v_rtn) not between 13 and 14 then
    raise exception 'Escribe el RTN completo, de 13 o 14 dígitos' using errcode = 'CU001';
  end if;

  if p_destino is not null and not exists (
    select 1 from public.ubicaciones u where u.id = p_destino and u.empresa_id = v_empresa
  ) then
    raise exception 'La ubicación de destino no existe en tu empresa' using errcode = '42501';
  end if;

  if (select count(*) from public.cambios_de_cartera k
       where k.usuario_id = v_usuario
         and k.accion in ('vinculacion_rtn', 'consulta_pedido', 'busqueda_sin_resultado', 'busqueda_ambigua')
         and k.creado_en > now() - interval '1 hour') >= 30 then
    raise exception 'Hiciste demasiadas búsquedas por RTN en la última hora: espera o pide ayuda al administrador'
      using errcode = 'CU004';
  end if;

  select array_agg(c.id order by c.id) into v_ids
    from public.clientes c
   where c.empresa_id = v_empresa
     and regexp_replace(c.rtn, '\D', '', 'g') = v_rtn
     and (p_destino is null or public.cliente_asociado(c.id, p_destino));

  if coalesce(cardinality(v_ids), 0) <> 1 then
    v_accion := case when coalesce(cardinality(v_ids), 0) = 0 then 'busqueda_sin_resultado' else 'busqueda_ambigua' end;

    insert into public.cambios_de_cartera (empresa_id, ubicacion_id, accion, usuario_id)
    values (v_empresa, coalesce(p_destino, v_ubicacion), v_accion, v_usuario);

    return jsonb_build_object('estado', case v_accion when 'busqueda_sin_resultado' then 'no_encontrado' else 'ambiguo' end);
  end if;

  select * into v_cliente from public.clientes c where c.id = v_ids[1];

  if p_destino is not null then
    insert into public.cambios_de_cartera (empresa_id, cliente_id, ubicacion_id, accion, usuario_id)
    values (v_empresa, v_cliente.id, p_destino, 'consulta_pedido', v_usuario);

    return jsonb_build_object(
      'estado', 'encontrado',
      'cliente', jsonb_build_object('id', v_cliente.id, 'nombre', v_cliente.nombre, 'rtn', v_cliente.rtn),
      'precios', coalesce((
        select jsonb_object_agg(e.producto_id, e.precio)
          from public.precios_por_cliente e
         where e.cliente_id = v_cliente.id and e.empresa_id = v_empresa
      ), '{}'::jsonb)
    );
  end if;

  if public.cliente_asociado(v_cliente.id, v_ubicacion) then
    return jsonb_build_object('estado', 'ya_en_cartera', 'cliente', to_jsonb(v_cliente));
  end if;

  perform public.asociar_a_cartera(v_empresa, v_cliente.id, v_ubicacion, 'rtn', v_usuario);

  insert into public.cambios_de_cartera (empresa_id, cliente_id, ubicacion_id, accion, usuario_id)
  values (v_empresa, v_cliente.id, v_ubicacion, 'vinculacion_rtn', v_usuario);

  return jsonb_build_object('estado', 'vinculado', 'cliente', to_jsonb(v_cliente));
end $$;

revoke execute on function public.buscar_cliente_por_rtn(text, uuid) from public, anon;
grant execute on function public.buscar_cliente_por_rtn(text, uuid) to authenticated;

-- ─────────────────────────────────────────────────────────
-- EL ADMINISTRADOR ORDENA LA CARTERA
-- ─────────────────────────────────────────────────────────

/* Errores: 42501 si no es administrador o el cliente/ubicación no es de su empresa. */
create or replace function public.asociar_cliente_a_ubicacion(p_cliente uuid, p_ubicacion uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_empresa uuid := public.empresa_del_usuario();
  v_usuario uuid := public.usuario_actual();
begin
  if v_empresa is null or not coalesce(public.usuario_es_admin(), false) then
    raise exception 'Solo el administrador asigna clientes a una ubicación' using errcode = '42501';
  end if;

  if not exists (select 1 from public.clientes c where c.id = p_cliente and c.empresa_id = v_empresa)
     or not exists (select 1 from public.ubicaciones u where u.id = p_ubicacion and u.empresa_id = v_empresa) then
    raise exception 'El cliente o la ubicación no existen en tu empresa' using errcode = '42501';
  end if;

  if public.cliente_asociado(p_cliente, p_ubicacion) then
    return;
  end if;

  perform public.asociar_a_cartera(v_empresa, p_cliente, p_ubicacion, 'admin', v_usuario);

  insert into public.cambios_de_cartera (empresa_id, cliente_id, ubicacion_id, accion, usuario_id)
  values (v_empresa, p_cliente, p_ubicacion, 'asociacion', v_usuario);
end $$;

/*
  Quita al cliente de la cartera de una ubicación. No se puede si allí tiene saldos
  iniciales (cualquier estado: los reportes de caja los nombran con el cliente) o
  facturas a crédito con saldo: sus obligaciones y reportes no deben quedar sin dueño.
  Errores: 42501; CU001 sin motivo; CU005 con obligaciones o saldos en esa ubicación.
*/
create or replace function public.desasociar_cliente_de_ubicacion(p_cliente uuid, p_ubicacion uuid, p_motivo text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_empresa uuid := public.empresa_del_usuario();
  v_usuario uuid := public.usuario_actual();
begin
  if v_empresa is null or not coalesce(public.usuario_es_admin(), false) then
    raise exception 'Solo el administrador quita clientes de una ubicación' using errcode = '42501';
  end if;

  if btrim(coalesce(p_motivo, '')) = '' then
    raise exception 'Escribe el motivo' using errcode = 'CU001';
  end if;

  if not exists (select 1 from public.clientes c where c.id = p_cliente and c.empresa_id = v_empresa) then
    raise exception 'El cliente no existe en tu empresa' using errcode = '42501';
  end if;

  if exists (select 1 from public.saldos_iniciales_cliente s
              where s.cliente_id = p_cliente and s.ubicacion_id = p_ubicacion and s.empresa_id = v_empresa)
     or exists (select 1 from public.ventas v
                 where v.cliente_id = p_cliente and v.ubicacion_id = p_ubicacion and v.empresa_id = v_empresa
                   and v.forma_pago = 'credito' and v.estado <> 'anulada'
                   and round(v.total - coalesce((select sum(a.monto) from public.abonos a where a.venta_id = v.id), 0), 2) > 0) then
    raise exception 'El cliente tiene saldos o facturas por cobrar en esa ubicación: no se puede quitar de su cartera'
      using errcode = 'CU005';
  end if;

  update public.clientes_ubicaciones
     set activa = false, desactivada_por = v_usuario, desactivada_en = now(), motivo_desactivacion = btrim(p_motivo)
   where cliente_id = p_cliente and ubicacion_id = p_ubicacion and activa;

  if found then
    insert into public.cambios_de_cartera (empresa_id, cliente_id, ubicacion_id, accion, usuario_id, motivo)
    values (v_empresa, p_cliente, p_ubicacion, 'desasociacion', v_usuario, btrim(p_motivo));
  end if;
end $$;

revoke execute on function public.asociar_cliente_a_ubicacion(uuid, uuid) from public, anon;
revoke execute on function public.desasociar_cliente_de_ubicacion(uuid, uuid, text) from public, anon;
grant execute on function public.asociar_cliente_a_ubicacion(uuid, uuid) to authenticated;
grant execute on function public.desasociar_cliente_de_ubicacion(uuid, uuid, text) to authenticated;

-- ─────────────────────────────────────────────────────────
-- VENTAS, PEDIDOS Y SALDOS INICIALES
-- ─────────────────────────────────────────────────────────

alter table public.ventas add column if not exists usuario_nombre text;

comment on column public.ventas.usuario_nombre is
  'Nombre del emisor (usuarios.nombre de usuario_id) al registrar la venta (0059). NULL en las anteriores.';

/*
  Antes de guardar una venta: el nombre del emisor sale de la base y el cliente tiene
  que ser de la cartera de la ubicación de la venta (LV004 si no; la venta sin conexión
  pasa a conciliación). El administrador puede, y su venta lo asocia. La factura de un
  pedido no se valida otra vez. Sin usuario de la aplicación (mantenimiento del dueño
  de la base) solo se anota el nombre.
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

drop trigger if exists ventas_cliente_de_cartera on public.ventas;
create trigger ventas_cliente_de_cartera
  before insert on public.ventas
  for each row execute function public.venta_con_cliente_de_cartera();

/* El cliente de un pedido es de la cartera de la ubicación que lo factura. */
create or replace function public.pedido_con_cliente_del_destino()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is not null and not public.cliente_asociado(new.cliente_id, new.destino_id) then
    raise exception 'El cliente no pertenece a la cartera de la ubicación que factura el pedido'
      using errcode = 'PI004';
  end if;

  return new;
end $$;

drop trigger if exists pedidos_cliente_del_destino on public.pedidos_ubicacion;
create trigger pedidos_cliente_del_destino
  before insert on public.pedidos_ubicacion
  for each row execute function public.pedido_con_cliente_del_destino();

/* Un saldo inicial pone a su cliente en la cartera de esa ubicación. */
create or replace function public.saldo_inicial_en_cartera()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.cliente_asociado(new.cliente_id, new.ubicacion_id) then
    perform public.asociar_a_cartera(new.empresa_id, new.cliente_id, new.ubicacion_id, 'saldo_inicial', new.registrado_por);

    insert into public.cambios_de_cartera (empresa_id, cliente_id, ubicacion_id, accion, usuario_id, motivo)
    values (new.empresa_id, new.cliente_id, new.ubicacion_id, 'asociacion', new.registrado_por, 'Saldo inicial');
  end if;

  return new;
end $$;

drop trigger if exists saldos_iniciales_en_cartera on public.saldos_iniciales_cliente;
create trigger saldos_iniciales_en_cartera
  after insert on public.saldos_iniciales_cliente
  for each row execute function public.saldo_inicial_en_cartera();

revoke execute on function public.venta_con_cliente_de_cartera() from public, anon, authenticated;
revoke execute on function public.pedido_con_cliente_del_destino() from public, anon, authenticated;
revoke execute on function public.saldo_inicial_en_cartera() from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────
-- PRECIOS ESPECIALES
-- ─────────────────────────────────────────────────────────
/*
  La función de la 0057 con un solo cambio: quien no es administrador solo guarda los
  precios de un cliente de la cartera de su ubicación. Errores: LP001; 42501.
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

  -- 0059: el cliente tiene que ser de la cartera de quien guarda.
  if not public.cliente_en_mi_cartera(p_cliente) then
    raise exception 'El cliente no pertenece a la cartera de tu ubicación' using errcode = '42501';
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

-- ─────────────────────────────────────────────────────────
-- COTIZACIONES
-- ─────────────────────────────────────────────────────────

alter table public.cotizaciones add column if not exists ubicacion_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'cotizaciones_ubicacion_de_la_empresa') then
    alter table public.cotizaciones
      add constraint cotizaciones_ubicacion_de_la_empresa
      foreign key (ubicacion_id, empresa_id) references public.ubicaciones (id, empresa_id);
  end if;
end $$;

create index if not exists idx_cotizaciones_ubicacion on public.cotizaciones (empresa_id, ubicacion_id);

comment on column public.cotizaciones.ubicacion_id is
  'Ubicación donde se creó (0059), la pone la base. NULL: ubicación no determinada (anteriores a la 0059).';

/*
  La ubicación de una cotización la pone la base: la de quien la crea (el administrador
  puede indicar otra). Solo el administrador asigna la de una sin ubicación; nadie la
  cambia después. El cliente tiene que ser de la cartera de esa ubicación (CU002).
*/
create or replace function public.cotizacion_de_la_ubicacion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin boolean := coalesce(public.usuario_es_admin(), false);
begin
  -- Sin usuario de la aplicación (mantenimiento del dueño de la base): sin cambios.
  if auth.uid() is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if not v_admin or new.ubicacion_id is null then
      new.ubicacion_id := public.ubicacion_del_usuario();
    end if;

    if new.ubicacion_id is null and not v_admin then
      raise exception 'No tienes una ubicación asignada: pide que te asignen una antes de cotizar'
        using errcode = 'CU006';
    end if;
  elsif new.ubicacion_id is distinct from old.ubicacion_id
        and not (v_admin and old.ubicacion_id is null) then
    raise exception 'La ubicación de una cotización no cambia' using errcode = '42501';
  end if;

  if new.cliente_id is not null and not v_admin
     and (tg_op = 'INSERT' or new.cliente_id is distinct from old.cliente_id)
     and not public.cliente_asociado(new.cliente_id, new.ubicacion_id) then
    raise exception 'El cliente no pertenece a la cartera de tu ubicación' using errcode = 'CU002';
  end if;

  return new;
end $$;

revoke execute on function public.cotizacion_de_la_ubicacion() from public, anon, authenticated;

drop trigger if exists cotizaciones_de_la_ubicacion on public.cotizaciones;
create trigger cotizaciones_de_la_ubicacion
  before insert or update on public.cotizaciones
  for each row execute function public.cotizacion_de_la_ubicacion();

/* Quién ve una cotización: administrador, contador o su ubicación. */
create or replace function public.cotizacion_visible(p_ubicacion uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    public.usuario_es_admin()
    or public.usuario_es_contador()
    or (p_ubicacion is not null and p_ubicacion = public.ubicacion_del_usuario()),
    false
  )
$$;

revoke execute on function public.cotizacion_visible(uuid) from public, anon;
grant execute on function public.cotizacion_visible(uuid) to authenticated;

drop policy if exists cotizaciones_lectura on public.cotizaciones;
create policy cotizaciones_lectura on public.cotizaciones
  for select to authenticated
  using (empresa_id = public.empresa_del_usuario() and public.cotizacion_visible(ubicacion_id));

drop policy if exists cotizaciones_cambio on public.cotizaciones;
create policy cotizaciones_cambio on public.cotizaciones
  for update to authenticated
  using (
    empresa_id = public.empresa_del_usuario()
    and (select public.usuario_tiene_permiso('quotes'))
    and ((usuario_id = (select public.usuario_actual())) or (select public.usuario_es_admin()))
    and public.cotizacion_visible(ubicacion_id)
  )
  with check (
    empresa_id = public.empresa_del_usuario()
    and ((usuario_id = (select public.usuario_actual())) or (select public.usuario_es_admin()))
    and public.cotizacion_visible(ubicacion_id)
  );

drop policy if exists cotizaciones_baja on public.cotizaciones;
create policy cotizaciones_baja on public.cotizaciones
  for delete to authenticated
  using (
    empresa_id = public.empresa_del_usuario()
    and (select public.usuario_tiene_permiso('quotes'))
    and ((usuario_id = (select public.usuario_actual())) or (select public.usuario_es_admin()))
    and public.cotizacion_visible(ubicacion_id)
  );

-- El detalle se ve si se ve su cotización (la subconsulta respeta la política de arriba).
drop policy if exists detalle_cotizacion_lectura on public.detalle_cotizacion;
create policy detalle_cotizacion_lectura on public.detalle_cotizacion
  for select to authenticated
  using (
    empresa_id = public.empresa_del_usuario()
    and exists (select 1 from public.cotizaciones c where c.id = detalle_cotizacion.cotizacion_id)
  );
