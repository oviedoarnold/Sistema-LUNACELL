-- Reabastecimiento automático por ubicación: stock mínimo por producto y ubicación, y la
-- lista de lo que llegó a su mínimo, calculada en cada consulta.
--
-- Decisiones del propietario (FASE B, 2026-12-14):
--   - Solo stock mínimo, independiente por producto y ubicación. Sin stock objetivo.
--   - Las ubicaciones se habilitan por id, solo el administrador, y nunca durante la
--     instalación: esta migración no habilita ninguna.
--   - Acceso automático por la asignación vigente: todo vendedor activo cuya ubicación
--     está habilitada (y activa) consulta y configura los mínimos de SU ubicación, sin
--     permisos nuevos, sin «products» y sin intervención del administrador. Al cambiar
--     de ubicación, el acceso sigue a la ubicación. Rutas, contador, inactivos, usuarios
--     con contraseña temporal y otras empresas: sin acceso.
--   - El administrador ve todas las ubicaciones habilitadas, el consolidado, configura
--     mínimos en cualquiera de ellas y habilita o deshabilita ubicaciones.
--   - Sin costos: ninguna función de esta migración devuelve costo alguno.
--   - El mínimo global (productos.stock_minimo) no se toca ni se copia.
--
-- La lista no se guarda: calculo_de_reabastecimiento() cruza en cada consulta la
-- existencia (inventario_ubicacion, la fuente de verdad), el mínimo y lo que viene en
-- traslados sin recibir. Ventas, traslados, pedidos, devoluciones, ajustes y entradas
-- cambian la existencia con sus propias funciones, que no cambian; la lista los ve sola.
--
-- Mínimos sin sobrescrituras silenciosas: cada mínimo lleva una versión. Quien guarda
-- dice qué versión vio (null = «no había mínimo»); si otro lo cambió entretanto, se
-- rechaza (RB004) y se dice el valor vigente. Repetir el mismo valor no cambia nada y no
-- falla: un reintento después de un corte de conexión es seguro.
--
-- Errores: RB001 dato no válido, RB002 producto, RB003 ubicación no habilitada,
-- RB004 cambio concurrente, 42501 sin acceso.
--
-- No modifica tablas, filas, políticas, funciones ni migraciones anteriores. Idempotente.

-- ─────────────────────────────────────────────────────────
-- TABLAS
-- ─────────────────────────────────────────────────────────

-- Una fila por ubicación configurada alguna vez. Sin fila, o con habilitada = false: no.
create table if not exists public.ubicaciones_reabastecimiento (
  ubicacion_id            uuid primary key,
  empresa_id              uuid not null references public.empresas (id) on delete cascade,
  habilitada              boolean not null,
  actualizado_por         uuid,
  actualizado_por_nombre  text not null,
  actualizado_en          timestamptz not null default now(),
  constraint ubicaciones_reabastecimiento_de_mi_empresa foreign key (ubicacion_id, empresa_id)
    references public.ubicaciones (id, empresa_id) on delete cascade
);

/*
  El mínimo de un producto en una ubicación. Uno solo por par: la llave primaria impide
  configuraciones duplicadas aunque dos vendedores guarden a la vez. Sin fila: «Sin
  configurar». version crece con cada cambio y es la que evita pisar un cambio ajeno.
*/
create table if not exists public.minimos_de_reabastecimiento (
  ubicacion_id            uuid not null,
  producto_id             uuid not null,
  empresa_id              uuid not null references public.empresas (id) on delete cascade,
  minimo                  integer not null,
  version                 integer not null default 1,
  creado_por              uuid,
  creado_en               timestamptz not null default now(),
  actualizado_por         uuid,
  actualizado_por_nombre  text not null,
  actualizado_en          timestamptz not null default now(),
  constraint minimos_de_reabastecimiento_pk primary key (ubicacion_id, producto_id),
  constraint minimos_de_reabastecimiento_ubicacion foreign key (ubicacion_id, empresa_id)
    references public.ubicaciones (id, empresa_id) on delete cascade,
  constraint minimos_de_reabastecimiento_producto foreign key (producto_id, empresa_id)
    references public.productos (id, empresa_id) on delete cascade,
  constraint minimos_de_reabastecimiento_minimo_valido check (minimo >= 0),
  constraint minimos_de_reabastecimiento_version_valida check (version >= 1)
);

create index if not exists minimos_de_reabastecimiento_empresa
  on public.minimos_de_reabastecimiento (empresa_id, ubicacion_id);

/*
  Auditoría: cada mínimo puesto o cambiado y cada ubicación habilitada o deshabilitada,
  con quién y cuándo. Sin llaves foráneas a propósito: el rastro queda aunque el producto
  o la ubicación desaparezcan. Solo crece.
*/
create table if not exists public.cambios_de_reabastecimiento (
  id              bigint generated always as identity primary key,
  empresa_id      uuid not null,
  ubicacion_id    uuid not null,
  producto_id     uuid,
  tipo            text not null,
  minimo_anterior integer,
  minimo_nuevo    integer,
  habilitada      boolean,
  usuario_id      uuid,
  usuario_nombre  text not null,
  cambiado_en     timestamptz not null default now(),
  constraint cambios_de_reabastecimiento_tipo check (
    (tipo = 'minimo' and producto_id is not null and minimo_nuevo is not null and habilitada is null)
    or (tipo = 'ubicacion' and producto_id is null and minimo_anterior is null and minimo_nuevo is null and habilitada is not null)
  )
);

create index if not exists cambios_de_reabastecimiento_producto
  on public.cambios_de_reabastecimiento (empresa_id, ubicacion_id, producto_id);

do $$
declare
  v_tabla text;
begin
  -- El contador solo lee (0036): como en cada tabla de public.
  foreach v_tabla in array array['ubicaciones_reabastecimiento', 'minimos_de_reabastecimiento', 'cambios_de_reabastecimiento'] loop
    execute format('drop trigger if exists impedir_escritura_del_contador on public.%I', v_tabla);
    execute format('create trigger impedir_escritura_del_contador before insert or update or delete or truncate on public.%I
                    for each statement execute function public.impedir_escritura_del_contador()', v_tabla);
  end loop;
end $$;

-- Ninguna se lee ni se escribe directamente desde la sesión: solo con las funciones de abajo.
alter table public.ubicaciones_reabastecimiento enable row level security;
alter table public.minimos_de_reabastecimiento enable row level security;
alter table public.cambios_de_reabastecimiento enable row level security;

revoke all on public.ubicaciones_reabastecimiento, public.minimos_de_reabastecimiento, public.cambios_de_reabastecimiento
  from public, anon, authenticated;

-- La secuencia de la auditoría tampoco: los privilegios por omisión de Supabase la abrirían.
revoke all on sequence public.cambios_de_reabastecimiento_id_seq from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────
-- QUIÉN VE QUÉ
-- ─────────────────────────────────────────────────────────

/*
  Las ubicaciones habilitadas que este usuario puede ver ahora, por su asignación
  vigente: el administrador, todas las de su empresa; un vendedor, la suya si está
  habilitada y activa. Nadie más. Se lee en cada llamada: no hay acceso guardado que
  revocar.
*/
create or replace function public.ubicaciones_de_reabastecimiento_del_usuario()
returns table (ubicacion_id uuid, nombre text)
language sql
stable
security definer
set search_path = ''
as $$
  with yo as (
    select u.empresa_id, u.rol, u.ubicacion_id
      from public.usuarios u
     where u.auth_id = auth.uid() and u.activo and not u.debe_cambiar_contrasena
     limit 1
  )
  select l.id, l.nombre
    from yo
    join public.ubicaciones_reabastecimiento r on r.empresa_id = yo.empresa_id and r.habilitada
    join public.ubicaciones l on l.id = r.ubicacion_id and l.empresa_id = yo.empresa_id and l.activa
   where yo.rol = 'admin'
      or (yo.rol = 'vendedor' and l.id = yo.ubicacion_id)
$$;

revoke execute on function public.ubicaciones_de_reabastecimiento_del_usuario() from public, anon, authenticated;

-- Quien llama: id, nombre, empresa y si es administrador; o rechazo.
create or replace function public.quien_usa_reabastecimiento()
returns table (usuario_id uuid, nombre text, empresa_id uuid, es_admin boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return query
    select u.id, u.nombre, u.empresa_id, u.rol = 'admin'
      from public.usuarios u
     where u.auth_id = auth.uid() and u.activo and not u.debe_cambiar_contrasena
       and u.rol in ('admin', 'vendedor')
     limit 1;

  if not found then
    raise exception 'Reabastecimiento no está disponible para tu usuario' using errcode = '42501';
  end if;
end $$;

revoke execute on function public.quien_usa_reabastecimiento() from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────
-- EL CÁLCULO
-- ─────────────────────────────────────────────────────────

/*
  Una fila por (ubicación pedida, producto activo de la empresa). Interna: la empresa y
  las ubicaciones las pone quien llama, ya comprobadas.

    existencia     la celda de inventario_ubicacion; 0 si el producto aún no tiene celda
    en_transito    lo que viene en traslados enviados sin recibir (pendiente o con
                   incidencia). No es existencia: solo cubre el faltante
    faltante       máx(0, mínimo − existencia)
    faltante_neto  máx(0, mínimo − existencia − en tránsito)
    estado         sin_configurar | agotado (0) | bajo (≤ mínimo) | normal (> mínimo)
    cubierto       está en su mínimo o por debajo, pero lo que viene cubre el faltante
*/
create or replace function public.calculo_de_reabastecimiento(p_empresa uuid, p_ubicaciones uuid[])
returns table (
  ubicacion_id uuid, ubicacion text, producto_id uuid, codigo text, producto text, categoria text,
  existencia integer, tiene_celda boolean, minimo integer, version integer,
  faltante integer, en_transito integer, faltante_neto integer, estado text, cubierto boolean,
  actualizado_por_nombre text, actualizado_en timestamptz
)
language sql
stable
set search_path = ''
as $$
  with ubicaciones as (
    select l.id, l.nombre
      from public.ubicaciones l
     where l.empresa_id = p_empresa and l.id = any (p_ubicaciones)
  ),
  transito as (
    select t.destino_id, d.producto_id, sum(d.cantidad)::integer as cantidad
      from public.traslados t
      join public.traslado_detalle d on d.traslado_id = t.id and d.empresa_id = t.empresa_id
     where t.empresa_id = p_empresa
       and t.estado in ('pendiente', 'con_incidencia')
       and t.destino_id = any (p_ubicaciones)
     group by t.destino_id, d.producto_id
  ),
  base as (
    select u.id as ubicacion_id, u.nombre as ubicacion, p.id as producto_id, p.codigo, p.nombre as producto,
           p.categoria, coalesce(i.cantidad, 0) as existencia, i.producto_id is not null as tiene_celda,
           m.minimo, m.version, coalesce(tr.cantidad, 0) as en_transito,
           m.actualizado_por_nombre, m.actualizado_en
      from ubicaciones u
      join public.productos p on p.empresa_id = p_empresa and p.activo
      left join public.inventario_ubicacion i on i.ubicacion_id = u.id and i.producto_id = p.id
      left join public.minimos_de_reabastecimiento m on m.ubicacion_id = u.id and m.producto_id = p.id
      left join transito tr on tr.destino_id = u.id and tr.producto_id = p.id
  )
  select b.ubicacion_id, b.ubicacion, b.producto_id, b.codigo, b.producto, b.categoria,
         b.existencia, b.tiene_celda, b.minimo, b.version,
         case when b.minimo is null then null else greatest(0, b.minimo - b.existencia) end,
         b.en_transito,
         case when b.minimo is null then null else greatest(0, b.minimo - b.existencia - b.en_transito) end,
         case
           when b.minimo is null then 'sin_configurar'
           when b.existencia <= 0 then 'agotado'
           when b.existencia <= b.minimo then 'bajo'
           else 'normal'
         end,
         b.minimo is not null and b.existencia <= b.minimo and b.en_transito > 0
           and b.minimo - b.existencia - b.en_transito <= 0,
         b.actualizado_por_nombre, b.actualizado_en
    from base b
$$;

revoke execute on function public.calculo_de_reabastecimiento(uuid, uuid[]) from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────
-- LO QUE LLAMA LA APLICACIÓN
-- ─────────────────────────────────────────────────────────

/*
  Si el usuario tiene el módulo, qué ubicaciones ve y los contadores. No falla por falta
  de acceso: dice acceso = false, para que el menú no muestre el módulo. Los contadores
  separan productos únicos (un producto cuenta una vez aunque falte en dos ubicaciones)
  de necesidades (cada par ubicación–producto).
*/
create or replace function public.resumen_de_reabastecimiento()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_yo          record;
  v_ubicaciones jsonb;
  v_ids         uuid[];
  v_propia      jsonb;
  v_cuentas     jsonb;
begin
  select u.id, u.empresa_id, u.rol, u.ubicacion_id into v_yo
    from public.usuarios u
   where u.auth_id = auth.uid() and u.activo and not u.debe_cambiar_contrasena
   limit 1;

  if not found or v_yo.rol not in ('admin', 'vendedor') then
    return jsonb_build_object('acceso', false);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', v.ubicacion_id, 'nombre', v.nombre) order by v.nombre), '[]'::jsonb),
         array_agg(v.ubicacion_id)
    into v_ubicaciones, v_ids
    from public.ubicaciones_de_reabastecimiento_del_usuario() v;

  if v_yo.rol = 'vendedor' and v_ids is null then
    return jsonb_build_object('acceso', false);
  end if;

  select jsonb_build_object('id', v.ubicacion_id, 'nombre', v.nombre) into v_propia
    from public.ubicaciones_de_reabastecimiento_del_usuario() v
   where v.ubicacion_id = v_yo.ubicacion_id;

  select jsonb_build_object(
           'productos_por_reabastecer', count(distinct c.producto_id) filter (where c.estado in ('agotado', 'bajo')),
           'necesidades',               count(*) filter (where c.estado in ('agotado', 'bajo')),
           'productos_agotados',        count(distinct c.producto_id) filter (where c.estado = 'agotado'),
           'necesidades_agotadas',      count(*) filter (where c.estado = 'agotado'),
           'cubiertos',                 count(*) filter (where c.cubierto),
           'faltante',                  coalesce(sum(c.faltante) filter (where c.estado in ('agotado', 'bajo')), 0),
           'faltante_neto',             coalesce(sum(c.faltante_neto) filter (where c.estado in ('agotado', 'bajo')), 0),
           'en_transito',               coalesce(sum(c.en_transito), 0),
           'productos_sin_configurar',  count(distinct c.producto_id) filter (where c.estado = 'sin_configurar'),
           'sin_configurar',            count(*) filter (where c.estado = 'sin_configurar')
         )
    into v_cuentas
    from public.calculo_de_reabastecimiento(v_yo.empresa_id, coalesce(v_ids, '{}'::uuid[])) c;

  return jsonb_build_object(
    'acceso', true,
    'administrador', v_yo.rol = 'admin',
    'propia', v_propia,
    'ubicaciones', v_ubicaciones
  ) || v_cuentas;
end $$;

revoke execute on function public.resumen_de_reabastecimiento() from public, anon;
grant execute on function public.resumen_de_reabastecimiento() to authenticated;

/*
  La lista de una ubicación (p_ubicacion) o de todas las que el usuario ve (null). Un
  vendedor solo puede pedir la suya: cualquier otra es 42501, igual que si la pide quien
  no tiene el módulo.
*/
create or replace function public.necesidades_de_reabastecimiento(p_ubicacion uuid default null)
returns table (
  ubicacion_id uuid, ubicacion text, producto_id uuid, codigo text, producto text, categoria text,
  existencia integer, tiene_celda boolean, minimo integer, version integer,
  faltante integer, en_transito integer, faltante_neto integer, estado text, cubierto boolean,
  actualizado_por_nombre text, actualizado_en timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_yo  record;
  v_ids uuid[];
begin
  select * into v_yo from public.quien_usa_reabastecimiento();

  select array_agg(v.ubicacion_id) into v_ids from public.ubicaciones_de_reabastecimiento_del_usuario() v;

  if v_ids is null and not v_yo.es_admin then
    raise exception 'Reabastecimiento no está habilitado para tu ubicación' using errcode = '42501';
  end if;

  if p_ubicacion is not null then
    if not (p_ubicacion = any (coalesce(v_ids, '{}'::uuid[]))) then
      raise exception 'No puedes consultar el reabastecimiento de esa ubicación' using errcode = '42501';
    end if;

    v_ids := array[p_ubicacion];
  end if;

  return query
    select c.*
      from public.calculo_de_reabastecimiento(v_yo.empresa_id, coalesce(v_ids, '{}'::uuid[])) c
     order by c.ubicacion,
              case c.estado when 'agotado' then 0 when 'bajo' then 1 when 'normal' then 2 else 3 end,
              c.producto, c.producto_id;
end $$;

revoke execute on function public.necesidades_de_reabastecimiento(uuid) from public, anon;
grant execute on function public.necesidades_de_reabastecimiento(uuid) to authenticated;

/*
  Pone o cambia el mínimo de un producto en una ubicación habilitada que el usuario ve:
  el vendedor, la suya; el administrador, cualquiera habilitada de su empresa.
  p_version es la versión que vio quien edita (null si estaba «Sin configurar»).
*/
create or replace function public.guardar_minimo_de_reabastecimiento(
  p_producto uuid,
  p_ubicacion uuid,
  p_minimo integer,
  p_version integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo      record;
  v_actual  public.minimos_de_reabastecimiento;
  v_nueva   public.minimos_de_reabastecimiento;
  v_activo  boolean;
begin
  select * into v_yo from public.quien_usa_reabastecimiento();

  if p_minimo is null or p_minimo < 0 then
    raise exception 'El stock mínimo es una cantidad entera de 0 en adelante' using errcode = 'RB001';
  end if;

  if p_ubicacion is null
     or not exists (select 1 from public.ubicaciones_de_reabastecimiento_del_usuario() v where v.ubicacion_id = p_ubicacion) then
    if p_ubicacion is not null and v_yo.es_admin
       and exists (select 1 from public.ubicaciones l where l.id = p_ubicacion and l.empresa_id = v_yo.empresa_id) then
      raise exception 'Esa ubicación no tiene Reabastecimiento habilitado' using errcode = 'RB003';
    end if;

    raise exception 'No puedes configurar mínimos en esa ubicación' using errcode = '42501';
  end if;

  select p.activo into v_activo
    from public.productos p
   where p.id = p_producto and p.empresa_id = v_yo.empresa_id;

  if not found then
    raise exception 'El producto no existe' using errcode = 'RB002';
  end if;

  if not v_activo then
    raise exception 'El producto está inactivo' using errcode = 'RB002';
  end if;

  loop
    select * into v_actual
      from public.minimos_de_reabastecimiento m
     where m.ubicacion_id = p_ubicacion and m.producto_id = p_producto
       for update;

    exit when found;

    -- No había: se crea. Si otro lo creó en el mismo instante, se vuelve a leer el suyo.
    insert into public.minimos_de_reabastecimiento (
      ubicacion_id, producto_id, empresa_id, minimo, version, creado_por, actualizado_por, actualizado_por_nombre
    ) values (
      p_ubicacion, p_producto, v_yo.empresa_id, p_minimo, 1, v_yo.usuario_id, v_yo.usuario_id, v_yo.nombre
    )
    on conflict (ubicacion_id, producto_id) do nothing
    returning * into v_nueva;

    if v_nueva.producto_id is not null then
      insert into public.cambios_de_reabastecimiento (
        empresa_id, ubicacion_id, producto_id, tipo, minimo_anterior, minimo_nuevo, usuario_id, usuario_nombre
      ) values (
        v_yo.empresa_id, p_ubicacion, p_producto, 'minimo', null, p_minimo, v_yo.usuario_id, v_yo.nombre
      );

      return jsonb_build_object('producto_id', p_producto, 'ubicacion_id', p_ubicacion, 'minimo', p_minimo,
                                'version', 1, 'anterior', null, 'sin_cambios', false);
    end if;
  end loop;

  -- El mismo valor que ya tiene: nada que cambiar (y un reintento no falla).
  if v_actual.minimo = p_minimo then
    return jsonb_build_object('producto_id', p_producto, 'ubicacion_id', p_ubicacion, 'minimo', v_actual.minimo,
                              'version', v_actual.version, 'anterior', v_actual.minimo, 'sin_cambios', true);
  end if;

  if p_version is distinct from v_actual.version then
    raise exception '% cambió este mínimo a % mientras lo editabas. Revisa el valor actual antes de guardar.',
      v_actual.actualizado_por_nombre, v_actual.minimo
      using errcode = 'RB004',
            detail = jsonb_build_object('minimo', v_actual.minimo, 'version', v_actual.version,
                                        'por', v_actual.actualizado_por_nombre)::text;
  end if;

  update public.minimos_de_reabastecimiento m
     set minimo = p_minimo,
         version = m.version + 1,
         actualizado_por = v_yo.usuario_id,
         actualizado_por_nombre = v_yo.nombre,
         actualizado_en = now()
   where m.ubicacion_id = p_ubicacion and m.producto_id = p_producto
  returning * into v_nueva;

  insert into public.cambios_de_reabastecimiento (
    empresa_id, ubicacion_id, producto_id, tipo, minimo_anterior, minimo_nuevo, usuario_id, usuario_nombre
  ) values (
    v_yo.empresa_id, p_ubicacion, p_producto, 'minimo', v_actual.minimo, p_minimo, v_yo.usuario_id, v_yo.nombre
  );

  return jsonb_build_object('producto_id', p_producto, 'ubicacion_id', p_ubicacion, 'minimo', v_nueva.minimo,
                            'version', v_nueva.version, 'anterior', v_actual.minimo, 'sin_cambios', false);
end $$;

revoke execute on function public.guardar_minimo_de_reabastecimiento(uuid, uuid, integer, integer) from public, anon;
grant execute on function public.guardar_minimo_de_reabastecimiento(uuid, uuid, integer, integer) to authenticated;

-- Las ubicaciones activas de la empresa y si tienen el módulo. Solo el administrador.
create or replace function public.configuracion_de_reabastecimiento()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_yo record;
begin
  select * into v_yo from public.quien_usa_reabastecimiento();

  if not v_yo.es_admin then
    raise exception 'Solo el administrador configura Reabastecimiento' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', l.id,
             'nombre', l.nombre,
             'tipo', l.tipo,
             'habilitada', coalesce(r.habilitada, false),
             'actualizado_por_nombre', r.actualizado_por_nombre,
             'actualizado_en', r.actualizado_en,
             'vendedores', (select count(*) from public.usuarios u
                             where u.empresa_id = v_yo.empresa_id and u.ubicacion_id = l.id
                               and u.rol = 'vendedor' and u.activo)
           ) order by l.nombre)
      from public.ubicaciones l
      left join public.ubicaciones_reabastecimiento r on r.ubicacion_id = l.id
     where l.empresa_id = v_yo.empresa_id and l.activa
  ), '[]'::jsonb);
end $$;

revoke execute on function public.configuracion_de_reabastecimiento() from public, anon;
grant execute on function public.configuracion_de_reabastecimiento() to authenticated;

-- Habilita o deshabilita una ubicación. Solo el administrador; repetir no cambia nada.
create or replace function public.configurar_ubicacion_de_reabastecimiento(p_ubicacion uuid, p_habilitada boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo     record;
  v_ubic   record;
  v_actual boolean;
begin
  select * into v_yo from public.quien_usa_reabastecimiento();

  if not v_yo.es_admin then
    raise exception 'Solo el administrador habilita o deshabilita ubicaciones' using errcode = '42501';
  end if;

  if p_habilitada is null then
    raise exception 'Indica si la ubicación queda habilitada' using errcode = 'RB001';
  end if;

  select l.id, l.nombre, l.activa into v_ubic
    from public.ubicaciones l
   where l.id = p_ubicacion and l.empresa_id = v_yo.empresa_id
     for share;

  if not found then
    raise exception 'La ubicación no pertenece a tu empresa' using errcode = '42501';
  end if;

  if p_habilitada and not v_ubic.activa then
    raise exception 'La ubicación «%» está desactivada: actívala antes de habilitarla', v_ubic.nombre using errcode = 'RB003';
  end if;

  select r.habilitada into v_actual
    from public.ubicaciones_reabastecimiento r
   where r.ubicacion_id = p_ubicacion
     for update;

  if coalesce(v_actual, false) = p_habilitada then
    return jsonb_build_object('ubicacion_id', p_ubicacion, 'habilitada', p_habilitada, 'sin_cambios', true);
  end if;

  insert into public.ubicaciones_reabastecimiento (ubicacion_id, empresa_id, habilitada, actualizado_por, actualizado_por_nombre)
  values (p_ubicacion, v_yo.empresa_id, p_habilitada, v_yo.usuario_id, v_yo.nombre)
  on conflict (ubicacion_id) do update
    set habilitada = excluded.habilitada,
        actualizado_por = excluded.actualizado_por,
        actualizado_por_nombre = excluded.actualizado_por_nombre,
        actualizado_en = now();

  insert into public.cambios_de_reabastecimiento (empresa_id, ubicacion_id, tipo, habilitada, usuario_id, usuario_nombre)
  values (v_yo.empresa_id, p_ubicacion, 'ubicacion', p_habilitada, v_yo.usuario_id, v_yo.nombre);

  return jsonb_build_object('ubicacion_id', p_ubicacion, 'habilitada', p_habilitada, 'sin_cambios', false);
end $$;

revoke execute on function public.configurar_ubicacion_de_reabastecimiento(uuid, boolean) from public, anon;
grant execute on function public.configurar_ubicacion_de_reabastecimiento(uuid, boolean) to authenticated;
