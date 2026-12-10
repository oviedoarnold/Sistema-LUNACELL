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
--   · los precios especiales tienen dos niveles: el general del cliente (precios_por_cliente,
--     solo el administrador) y el de una ubicación (precios_por_ubicacion, el administrador
--     o el vendedor con «clients» en SU ubicación, para clientes de su cartera). Vale el
--     de la ubicación que factura, luego el general y luego el del catálogo.
--
-- Clientes de otra ubicación: buscar_cliente_por_rtn() con el RTN exacto (13 o 14
-- dígitos). Sin coincidencias parciales por nombre ni teléfono, con un límite por hora,
-- devolviendo solo lo mínimo y anotando cada búsqueda. Sin RTN, con RTN repetido o
-- ambiguo: lo asocia el administrador (asociar_cliente_a_ubicacion).
--   · Para vender (sin p_destino): lo agrega a la cartera de quien busca.
--   · Para un pedido (con p_destino): solo lo identifica, con los precios especiales que
--     valen en el destino, entre los clientes de la cartera del destino. No asocia nada.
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
-- No cambia facturas, pagos, saldos, pedidos, precios ni identificadores existentes: los
-- precios especiales que ya existen siguen siendo los generales de su cliente. De las
-- funciones de venta, cobro, pedidos y reportes solo cambia de dónde sale el precio
-- especial: precio_de_venta() y entregar_pedido() lo leen de precio_especial(). Lo demás
-- son disparadores y políticas.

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
  devuelve los precios especiales que valen en el destino; no asocia nada.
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
        select jsonb_object_agg(x.producto_id, public.precio_especial(v_empresa, v_cliente.id, x.producto_id, p_destino))
          from (select e.producto_id from public.precios_por_cliente e
                 where e.cliente_id = v_cliente.id and e.empresa_id = v_empresa
                union
                select u.producto_id from public.precios_por_ubicacion u
                 where u.cliente_id = v_cliente.id and u.empresa_id = v_empresa and u.ubicacion_id = p_destino) x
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
  Dos niveles (decisión del propietario, FASE B complementaria, 2026-12-10):

    precios_por_cliente    el precio especial GENERAL del cliente (0042), igual que hoy.
                           Vale en todas las ubicaciones de su cartera. Solo lo cambia el
                           administrador.
    precios_por_ubicacion  el precio especial del cliente EN UNA UBICACIÓN. Lo cambia el
                           administrador o, con «clients», el vendedor de esa ubicación,
                           para los clientes de su cartera.

  El precio que vale, en este orden: el de la ubicación que factura, el general del
  cliente y el del catálogo (precio_especial y precio_de_venta). Quitar el de la
  ubicación devuelve el general; quitar también el general, el del catálogo.

  Los precios de la 0042 y la 0057 se quedan donde están, como precios generales: no
  se copian a ninguna ubicación. La tabla nueva es aparte para que la aplicación
  anterior, que lee precios_por_cliente, nunca vea precios de una ubicación, y para
  que la reversión pueda devolver las funciones anteriores sin perder ninguno.

  Quién puso cada precio: actualizado_por y actualizado_en, como en la 0057. El precio
  queda en la ubicación donde se puso aunque su autor cambie de ubicación.
*/

create table if not exists public.precios_por_ubicacion (
  id              uuid primary key default gen_random_uuid(),
  empresa_id      uuid not null references public.empresas (id),
  cliente_id      uuid not null,
  ubicacion_id    uuid not null,
  producto_id     uuid not null,
  precio          numeric(12,2) not null check (precio > 0),
  creado_en       timestamptz not null default now(),
  actualizado_en  timestamptz not null default now(),
  actualizado_por uuid references public.usuarios (id) on delete set null,

  constraint precios_por_ubicacion_cliente_de_la_empresa
    foreign key (cliente_id, empresa_id) references public.clientes (id, empresa_id) on delete cascade,
  constraint precios_por_ubicacion_ubicacion_de_la_empresa
    foreign key (ubicacion_id, empresa_id) references public.ubicaciones (id, empresa_id),
  constraint precios_por_ubicacion_producto_de_la_empresa
    foreign key (producto_id, empresa_id) references public.productos (id, empresa_id),
  constraint precios_por_ubicacion_unico unique (cliente_id, ubicacion_id, producto_id)
);

create index if not exists idx_precios_por_ubicacion_ubicacion
  on public.precios_por_ubicacion (empresa_id, ubicacion_id);
create index if not exists idx_precios_por_ubicacion_producto
  on public.precios_por_ubicacion (producto_id);

comment on table public.precios_por_ubicacion is
  'Precio especial de un cliente en una ubicación (0059). Va antes que el general (precios_por_cliente) y que el del catálogo.';
comment on column public.precios_por_ubicacion.actualizado_por is
  'Usuario que puso el precio vigente (al crearlo o al cambiar su importe). No es un historial.';

alter table public.precios_por_ubicacion enable row level security;

revoke all on public.precios_por_ubicacion from public, anon, authenticated, service_role;
grant select on public.precios_por_ubicacion to authenticated, service_role;

-- Se ven los del cliente que se ve, y de una ubicación: el administrador y el contador,
-- todas; los demás, solo los de la suya. Los de otra ubicación no llegan al navegador.
drop policy if exists precios_por_ubicacion_lectura on public.precios_por_ubicacion;
create policy precios_por_ubicacion_lectura on public.precios_por_ubicacion
  for select to authenticated
  using (
    empresa_id = (select public.empresa_del_usuario())
    and public.cliente_en_mi_cartera(cliente_id)
    and (
      (select public.usuario_es_admin())
      or (select public.usuario_es_contador())
      or ubicacion_id = (select public.ubicacion_del_usuario())
    )
  );

drop trigger if exists impedir_escritura_del_contador on public.precios_por_ubicacion;
create trigger impedir_escritura_del_contador
  before insert or update or delete or truncate on public.precios_por_ubicacion
  for each statement execute function public.impedir_escritura_del_contador();

/* El precio especial que vale en esa ubicación: el suyo o el general. NULL si no hay. */
create or replace function public.precio_especial(p_empresa uuid, p_cliente uuid, p_producto uuid, p_ubicacion uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select u.precio from public.precios_por_ubicacion u
      where u.empresa_id = p_empresa and u.cliente_id = p_cliente
        and u.producto_id = p_producto and u.ubicacion_id = p_ubicacion),
    (select e.precio from public.precios_por_cliente e
      where e.empresa_id = p_empresa and e.cliente_id = p_cliente and e.producto_id = p_producto)
  )
$$;

revoke execute on function public.precio_especial(uuid, uuid, uuid, uuid) from public, anon, authenticated;

/*
  La de la 0042 con la ubicación que factura: la del usuario que registra la venta,
  leída como la lee registrar_venta_ubicacion() (sus únicas llamadas son esa función y
  recibir_venta_sin_conexion(), que exige que la venta sea de la ubicación de quien la
  sincroniza). Mismos argumentos, respuesta y permisos.
*/
create or replace function public.precio_de_venta(p_empresa uuid, p_cliente uuid, p_producto uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    public.precio_especial(p_empresa, p_cliente, p_producto,
      (select u.ubicacion_id from public.usuarios u where u.auth_id = auth.uid() and u.activo limit 1)),
    (select p.precio from public.productos p
      where p.empresa_id = p_empresa and p.id = p_producto)
  )
$$;

/*
  Guarda la lista de precios especiales de un cliente en UN alcance y deja los demás
  como están: p_ubicacion NULL es el precio general; una ubicación, el de esa ubicación.
  Lo que no viene en la lista se quita de ese alcance (el precio vuelve al general o al
  del catálogo). Un guardado a la vez por cliente.

    · El general: solo el administrador.
    · El de una ubicación: el administrador, o quien tiene «clients» y esa es SU
      ubicación (la lee la base, no la pantalla). El cliente tiene que estar en la
      cartera de esa ubicación.
    · El contador no escribe.

  Errores: LP001 datos; 42501 sin permiso.
*/
create or replace function public.guardar_precios_especiales(p_cliente uuid, p_ubicacion uuid, p_precios jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_empresa uuid := public.empresa_del_usuario();
  v_admin   boolean := coalesce(public.usuario_es_admin(), false);
  v_usuario uuid;
  v_fila    jsonb;
  v_precio  numeric;
  v_vistos  uuid[] := '{}';
  v_prod    uuid;
begin
  if v_empresa is null or coalesce(public.usuario_es_contador(), false)
     or not coalesce(public.usuario_tiene_permiso('clients'), false) then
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

  if p_ubicacion is null then
    if not v_admin then
      raise exception 'Solo el administrador cambia el precio especial general' using errcode = '42501';
    end if;
  else
    if not exists (select 1 from public.ubicaciones u where u.id = p_ubicacion and u.empresa_id = v_empresa) then
      raise exception 'La ubicación no existe en tu empresa' using errcode = '42501';
    end if;

    if not v_admin and p_ubicacion is distinct from public.ubicacion_del_usuario() then
      raise exception 'Solo puedes cambiar los precios especiales de tu ubicación' using errcode = '42501';
    end if;

    if not public.cliente_asociado(p_cliente, p_ubicacion) then
      raise exception 'El cliente no pertenece a la cartera de esa ubicación' using errcode = '42501';
    end if;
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

    if p_ubicacion is null then
      insert into public.precios_por_cliente (empresa_id, cliente_id, producto_id, precio, actualizado_por)
      values (v_empresa, p_cliente, v_prod, v_precio, v_usuario)
      on conflict (cliente_id, producto_id) do update
        set precio = excluded.precio, actualizado_en = now(), actualizado_por = excluded.actualizado_por
        where public.precios_por_cliente.precio <> excluded.precio;
    else
      insert into public.precios_por_ubicacion (empresa_id, cliente_id, ubicacion_id, producto_id, precio, actualizado_por)
      values (v_empresa, p_cliente, p_ubicacion, v_prod, v_precio, v_usuario)
      on conflict (cliente_id, ubicacion_id, producto_id) do update
        set precio = excluded.precio, actualizado_en = now(), actualizado_por = excluded.actualizado_por
        where public.precios_por_ubicacion.precio <> excluded.precio;
    end if;
  end loop;

  -- Solo se quita lo de este alcance: el general y las demás ubicaciones no se tocan.
  if p_ubicacion is null then
    delete from public.precios_por_cliente e
     where e.cliente_id = p_cliente
       and e.empresa_id = v_empresa
       and e.producto_id <> all (v_vistos);
  else
    delete from public.precios_por_ubicacion u
     where u.cliente_id = p_cliente
       and u.empresa_id = v_empresa
       and u.ubicacion_id = p_ubicacion
       and u.producto_id <> all (v_vistos);
  end if;

  return cardinality(v_vistos);
end $$;

revoke execute on function public.guardar_precios_especiales(uuid, uuid, jsonb) from public, anon;
grant execute on function public.guardar_precios_especiales(uuid, uuid, jsonb) to authenticated;

/*
  La de la 0057, para la aplicación anterior: guarda el precio GENERAL, que ahora solo
  cambia el administrador. Esa aplicación no conoce los precios por ubicación: a quien
  no es administrador se le pide actualizarla, en vez de cambiar el general. Mismos
  argumentos, respuesta y permisos.
*/
create or replace function public.guardar_precios_de_cliente(p_cliente uuid, p_precios jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not coalesce(public.usuario_es_admin(), false) then
    raise exception 'Actualiza la aplicación para cambiar los precios especiales de tu ubicación' using errcode = '42501';
  end if;

  return public.guardar_precios_especiales(p_cliente, null, p_precios);
end $$;

revoke execute on function public.guardar_precios_de_cliente(uuid, jsonb) from public, anon;
grant execute on function public.guardar_precios_de_cliente(uuid, jsonb) to authenticated;

/*
  entregar_pedido de la 0045 con un solo cambio: el precio especial es el de la
  ubicación que factura el pedido (el destino) o, si no tiene, el general del cliente.
  Lo demás (existencias, cobros, negociación, idempotencia) no cambia.
*/
create or replace function public.entregar_pedido(
  p_destino            uuid,
  p_cliente_id         uuid,
  p_items              jsonb,
  p_forma_pago         text,
  p_cobros             jsonb default '[]'::jsonb,
  p_con_isv            boolean default true,
  p_fecha_vencimiento  date default null,
  p_rtn_comprador      text default null,
  p_nota               text default '',
  p_clave_idempotencia text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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

  v_isv   := round(v_subtotal * v_tasa / 100, 2);
  v_total := v_subtotal + v_isv;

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
  public.entregar_pedido(uuid, uuid, jsonb, text, jsonb, boolean, date, text, text, text)
from public, anon;

grant execute on function
  public.entregar_pedido(uuid, uuid, jsonb, text, jsonb, boolean, date, text, text, text)
to authenticated;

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
