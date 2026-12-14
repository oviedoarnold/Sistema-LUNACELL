-- Códigos SKU automáticos por categoría: LC-CAR-SAM-10001.
--
--   LC     LUNACELL.
--   CAR    el prefijo de la categoría (2 a 4 letras).
--   SAM    la abreviatura de la marca (2 a 4 letras o cifras).
--   10001  el correlativo de la categoría, dentro de su bloque.
--
-- Decisiones del propietario (FASE B, 2026-12-13):
--   - El correlativo es de la categoría y lo comparten todas sus marcas: LC-CAR-SAM-10001,
--     LC-CAR-APP-10002, LC-CAR-GEN-10003.
--   - Cada categoría ocupa un bloque de 10 000 números: el bloque n va de n·10000+1 a
--     n·10000+9999 (bloque 1: 10001–19999; bloque 10: 100001–109999). Un bloque es de una
--     sola categoría por empresa, así que los rangos no pueden solaparse. Al crear una
--     categoría se sugiere el siguiente bloque libre y el administrador puede elegir otro.
--   - Prefijo y bloque no cambian una vez asignado el primer código; una categoría
--     desactivada los conserva para siempre y una con códigos no se borra.
--   - Un número asignado nunca se vuelve a asignar: ni si el producto cambia de código,
--     ni si se desactiva, ni cambiando la marca. Cada número queda en
--     codigos_de_producto_asignados, que no se edita ni se borra.
--   - Solo el administrador configura categorías y marcas. Genera códigos quien hoy puede
--     crear productos (permiso «products»). El contador no recibe nada.
--   - La migración no carga categorías ni marcas: las crea el administrador.
--
-- Las dos operaciones del formulario:
--   1. sugerir_codigo_de_producto(): lee y calcula el siguiente número. No escribe ni
--      reserva nada; abrir el formulario, pulsar varias veces o cancelar no consume.
--   2. crear_producto_con_codigo(): con la categoría bajo candado, comprueba que el código
--      sugerido siga siendo el siguiente disponible, registra el número, crea el producto,
--      registra su existencia inicial y avanza el correlativo, todo en una transacción. Si
--      otro usuario lo tomó, rechaza (SK004) con el nuevo código en el detalle: nunca lo
--      sustituye en silencio. Lleva una clave de idempotencia: un reintento con la misma
--      clave devuelve el producto ya creado, sin crear otro ni consumir otro número.
--
-- Códigos manuales: siguen como hoy. Un código manual con el formato reservado de una
-- categoría configurada (también desde una versión anterior de la aplicación, que inserta
-- directo en productos) pasa por el disparador codigo_de_producto_reservado: debe estar en
-- mayúsculas, dentro del rango y con un número nunca asignado, y queda registrado.
--
-- Errores nuevos: SK001 dato inválido; SK002 no existe; SK003 desactivada; SK004 el código
-- sugerido ya no está disponible; SK005 rango agotado; SK006 clave usada con otros datos;
-- SK007 código reservado fuera de formato o de rango; SK008 número ya asignado; SK009 ya en
-- uso (nombre, prefijo, bloque o abreviatura); SK010 ya tiene códigos asignados; SK011 un
-- código existente impide la categoría; SK012 registro permanente.
--
-- No modifica filas existentes ni migraciones anteriores. Idempotente.

-- ─────────────────────────────────────────────────────────
-- LAS TABLAS
-- ─────────────────────────────────────────────────────────
create table if not exists public.categorias_producto (
  id             uuid primary key default gen_random_uuid(),
  empresa_id     uuid not null references public.empresas (id),
  nombre         text not null,
  prefijo        text not null,
  bloque         integer not null,
  rango_desde    integer generated always as (bloque * 10000 + 1) stored,
  rango_hasta    integer generated always as (bloque * 10000 + 9999) stored,
  ultimo_numero  integer,
  activa         boolean not null default true,
  creada_en      timestamptz not null default now(),
  creada_por     uuid references public.usuarios (id),
  constraint categorias_producto_nombre_valido check (nombre = btrim(nombre) and length(nombre) between 1 and 60),
  constraint categorias_producto_prefijo_valido check (prefijo ~ '^[A-Z]{2,4}$'),
  constraint categorias_producto_bloque_valido check (bloque between 1 and 99),
  constraint categorias_producto_ultimo_en_rango check (
    ultimo_numero is null or ultimo_numero between bloque * 10000 + 1 and bloque * 10000 + 9999
  ),
  constraint categorias_producto_prefijo_unico unique (empresa_id, prefijo),
  constraint categorias_producto_bloque_unico unique (empresa_id, bloque),
  constraint categorias_producto_id_empresa unique (id, empresa_id)
);

create unique index if not exists categorias_producto_nombre_unico
  on public.categorias_producto (empresa_id, lower(nombre));

create table if not exists public.marcas_producto (
  id           uuid primary key default gen_random_uuid(),
  empresa_id   uuid not null references public.empresas (id),
  nombre       text not null,
  abreviatura  text not null,
  activa       boolean not null default true,
  creada_en    timestamptz not null default now(),
  creada_por   uuid references public.usuarios (id),
  constraint marcas_producto_nombre_valido check (nombre = btrim(nombre) and length(nombre) between 1 and 60),
  constraint marcas_producto_abreviatura_valida check (abreviatura ~ '^[A-Z0-9]{2,4}$'),
  constraint marcas_producto_abreviatura_unica unique (empresa_id, abreviatura),
  constraint marcas_producto_id_empresa unique (id, empresa_id)
);

create unique index if not exists marcas_producto_nombre_unico
  on public.marcas_producto (empresa_id, lower(nombre));

/*
  Cada número asignado de cada categoría, para siempre. producto_id no es llave foránea a
  propósito: si un producto llegara a borrarse, su número sigue ocupado y su rastro queda.
  clave_de_alta y huella son la idempotencia del alta automática.
*/
create table if not exists public.codigos_de_producto_asignados (
  empresa_id     uuid not null,
  categoria_id   uuid not null,
  numero         integer not null,
  codigo         text not null,
  producto_id    uuid not null,
  marca_id       uuid,
  origen         text not null,
  clave_de_alta  uuid,
  huella         text,
  usuario_id     uuid references public.usuarios (id),
  asignado_en    timestamptz not null default now(),
  constraint codigos_asignados_pk primary key (empresa_id, categoria_id, numero),
  constraint codigos_asignados_categoria foreign key (categoria_id, empresa_id)
    references public.categorias_producto (id, empresa_id),
  constraint codigos_asignados_marca foreign key (marca_id, empresa_id)
    references public.marcas_producto (id, empresa_id),
  constraint codigos_asignados_origen check (origen in ('automatico', 'manual')),
  constraint codigos_asignados_alta check (
    (origen = 'automatico' and clave_de_alta is not null and huella is not null)
    or (origen = 'manual' and clave_de_alta is null and huella is null)
  )
);

create unique index if not exists codigos_asignados_codigo_unico
  on public.codigos_de_producto_asignados (empresa_id, codigo);

create unique index if not exists codigos_asignados_clave_unica
  on public.codigos_de_producto_asignados (empresa_id, clave_de_alta)
  where clave_de_alta is not null;

-- La marca del producto: opcional y vacía en todo lo anterior. Es de la misma empresa.
alter table public.productos add column if not exists marca_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'productos_marca_de_la_empresa') then
    alter table public.productos
      add constraint productos_marca_de_la_empresa foreign key (marca_id, empresa_id)
      references public.marcas_producto (id, empresa_id);
  end if;
end $$;

create index if not exists idx_productos_marca on public.productos (marca_id) where marca_id is not null;

-- La sesión lee los productos por columnas (0035, sin el costo): la marca se suma a ellas.
grant select (marca_id) on public.productos to authenticated;

-- ─────────────────────────────────────────────────────────
-- LO QUE NO CAMBIA
-- ─────────────────────────────────────────────────────────
create or replace function public.codigo_asignado_permanente()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Los códigos asignados son permanentes: no se editan ni se borran'
    using errcode = 'SK012';
end $$;

revoke execute on function public.codigo_asignado_permanente() from public, anon, authenticated;

drop trigger if exists codigos_asignados_permanentes on public.codigos_de_producto_asignados;
create trigger codigos_asignados_permanentes
  before update or delete on public.codigos_de_producto_asignados
  for each row execute function public.codigo_asignado_permanente();

drop trigger if exists codigos_de_producto_asignados_sin_vaciar on public.codigos_de_producto_asignados;
create trigger codigos_de_producto_asignados_sin_vaciar
  before truncate on public.codigos_de_producto_asignados
  for each statement execute function public.codigo_asignado_permanente();

/*
  Con códigos asignados, una categoría conserva prefijo, bloque y empresa, y su
  correlativo solo avanza. Una marca usada conserva su abreviatura.
*/
create or replace function public.categoria_con_codigos_fija()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.empresa_id <> old.empresa_id then
    raise exception 'Una categoría no cambia de empresa' using errcode = 'SK010';
  end if;

  if coalesce(new.ultimo_numero, 0) < coalesce(old.ultimo_numero, 0) then
    raise exception 'El correlativo de una categoría solo avanza' using errcode = 'SK010';
  end if;

  if (new.prefijo <> old.prefijo or new.bloque <> old.bloque)
     and exists (select 1 from public.codigos_de_producto_asignados c where c.categoria_id = old.id) then
    raise exception 'La categoría «%» ya tiene códigos asignados: su prefijo y su bloque no cambian', old.nombre
      using errcode = 'SK010';
  end if;

  return new;
end $$;

revoke execute on function public.categoria_con_codigos_fija() from public, anon, authenticated;

drop trigger if exists categorias_con_codigos_fijas on public.categorias_producto;
create trigger categorias_con_codigos_fijas
  before update on public.categorias_producto
  for each row execute function public.categoria_con_codigos_fija();

create or replace function public.marca_usada_fija()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.empresa_id <> old.empresa_id then
    raise exception 'Una marca no cambia de empresa' using errcode = 'SK010';
  end if;

  if new.abreviatura <> old.abreviatura
     and exists (select 1 from public.codigos_de_producto_asignados c where c.marca_id = old.id) then
    raise exception 'La marca «%» ya se usó en códigos asignados: su abreviatura no cambia', old.nombre
      using errcode = 'SK010';
  end if;

  return new;
end $$;

revoke execute on function public.marca_usada_fija() from public, anon, authenticated;

drop trigger if exists marcas_usadas_fijas on public.marcas_producto;
create trigger marcas_usadas_fijas
  before update on public.marcas_producto
  for each row execute function public.marca_usada_fija();

do $$
declare
  v_tabla text;
begin
  -- El contador solo lee (0036): como en cada tabla de public.
  foreach v_tabla in array array['categorias_producto', 'marcas_producto', 'codigos_de_producto_asignados'] loop
    execute format('drop trigger if exists impedir_escritura_del_contador on public.%I', v_tabla);
    execute format('create trigger impedir_escritura_del_contador before insert or update or delete or truncate on public.%I
                    for each statement execute function public.impedir_escritura_del_contador()', v_tabla);
  end loop;
end $$;

/*
  Ninguna de las tres se escribe ni se lee directamente desde la sesión: se escriben solo
  con las funciones de abajo y se leen con catalogo_de_codigos().
*/
alter table public.categorias_producto enable row level security;
alter table public.marcas_producto enable row level security;
alter table public.codigos_de_producto_asignados enable row level security;

revoke all on public.categorias_producto, public.marcas_producto, public.codigos_de_producto_asignados
  from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────
-- LAS PIEZAS COMUNES
-- ─────────────────────────────────────────────────────────
create or replace function public.formato_de_codigo_reservado(p_codigo text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select regexp_match(upper(coalesce(p_codigo, '')), '^LC-([A-Z]{2,4})-([A-Z0-9]{2,4})-([0-9]{5,6})$')
$$;

revoke execute on function public.formato_de_codigo_reservado(text) from public, anon, authenticated;

-- El siguiente número sin asignar de la categoría, o null si el rango se agotó.
create or replace function public.siguiente_numero_de_categoria(p_categoria public.categorias_producto)
returns integer
language sql
stable
set search_path = ''
as $$
  select min(n)
    from generate_series(coalesce(p_categoria.ultimo_numero, p_categoria.rango_desde - 1) + 1, p_categoria.rango_hasta) n
   where not exists (
           select 1 from public.codigos_de_producto_asignados c
            where c.empresa_id = p_categoria.empresa_id and c.categoria_id = p_categoria.id and c.numero = n
         )
$$;

revoke execute on function public.siguiente_numero_de_categoria(public.categorias_producto) from public, anon, authenticated;

-- Cuántos números quedan sin asignar en la categoría.
create or replace function public.numeros_libres_de_categoria(p_categoria public.categorias_producto)
returns integer
language sql
stable
set search_path = ''
as $$
  select (p_categoria.rango_hasta - coalesce(p_categoria.ultimo_numero, p_categoria.rango_desde - 1))
         - (select count(*)::integer from public.codigos_de_producto_asignados c
             where c.empresa_id = p_categoria.empresa_id and c.categoria_id = p_categoria.id
               and c.numero > coalesce(p_categoria.ultimo_numero, p_categoria.rango_desde - 1))
$$;

revoke execute on function public.numeros_libres_de_categoria(public.categorias_producto) from public, anon, authenticated;

-- El usuario activo que opera, o null.
create or replace function public.usuario_de_codigos()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select u.id from public.usuarios u where u.auth_id = auth.uid() and u.activo limit 1
$$;

revoke execute on function public.usuario_de_codigos() from public, anon, authenticated;

/*
  Registra en la categoría los productos que ya tienen un código con su formato (creados
  a mano antes de configurarla). Si alguno no encaja, la categoría no se puede crear o
  cambiar así: se dice cuál, y no se toca ningún producto.
*/
create or replace function public.registrar_codigos_previos(p_categoria public.categorias_producto, p_usuario uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_producto record;
  v_partes   text[];
  v_numero   integer;
  v_marca    uuid;
begin
  for v_producto in
    select p.id, p.codigo
      from public.productos p
     where p.empresa_id = p_categoria.empresa_id
       and (public.formato_de_codigo_reservado(p.codigo))[1] = p_categoria.prefijo
     order by p.creado_en, p.id
  loop
    v_partes := public.formato_de_codigo_reservado(v_producto.codigo);
    v_numero := v_partes[3]::integer;

    if v_producto.codigo <> upper(v_producto.codigo)
       or v_partes[3] <> v_numero::text
       or v_numero not between p_categoria.rango_desde and p_categoria.rango_hasta then
      raise exception 'El código existente % no encaja en el prefijo % con el rango %–%. Corrígelo o elige otro prefijo o bloque.',
        v_producto.codigo, p_categoria.prefijo, p_categoria.rango_desde, p_categoria.rango_hasta
        using errcode = 'SK011';
    end if;

    if exists (select 1 from public.codigos_de_producto_asignados c
                where c.empresa_id = p_categoria.empresa_id and c.categoria_id = p_categoria.id and c.numero = v_numero) then
      raise exception 'Hay más de un código existente con el número % del prefijo %. Corrige uno antes de crear la categoría.',
        v_numero, p_categoria.prefijo
        using errcode = 'SK011';
    end if;

    select m.id into v_marca
      from public.marcas_producto m
     where m.empresa_id = p_categoria.empresa_id and m.abreviatura = v_partes[2];

    insert into public.codigos_de_producto_asignados (empresa_id, categoria_id, numero, codigo, producto_id, marca_id, origen, usuario_id)
    values (p_categoria.empresa_id, p_categoria.id, v_numero, v_producto.codigo, v_producto.id, v_marca, 'manual', p_usuario);
  end loop;
end $$;

revoke execute on function public.registrar_codigos_previos(public.categorias_producto, uuid) from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────
-- EL CÓDIGO MANUAL CON FORMATO RESERVADO
-- ─────────────────────────────────────────────────────────
/*
  Corre en cada alta o cambio de código de productos, venga de esta versión o de una
  anterior. Un código con el formato de una categoría configurada debe ir en mayúsculas,
  dentro del rango y con un número nunca asignado (o el que ya es de este mismo producto
  con este mismo código), y queda registrado. Toma el candado de la categoría: un alta
  manual y una automática simultáneas se ordenan.
*/
create or replace function public.codigo_de_producto_reservado()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_partes    text[];
  v_categoria public.categorias_producto;
  v_numero    integer;
  v_registro  public.codigos_de_producto_asignados;
  v_marca     uuid;
begin
  if tg_op = 'UPDATE' and new.codigo is not distinct from old.codigo then
    return new;
  end if;

  v_partes := public.formato_de_codigo_reservado(new.codigo);

  if v_partes is null then
    return new;
  end if;

  select * into v_categoria
    from public.categorias_producto c
   where c.empresa_id = new.empresa_id and c.prefijo = v_partes[1]
     for update;

  -- Sin categoría con ese prefijo es un código manual como cualquier otro.
  if not found then
    return new;
  end if;

  v_numero := v_partes[3]::integer;

  if new.codigo <> upper(new.codigo) then
    raise exception 'Los códigos con formato LC-% se escriben en mayúsculas: %', v_partes[1], upper(new.codigo)
      using errcode = 'SK007';
  end if;

  if v_partes[3] <> v_numero::text or v_numero not between v_categoria.rango_desde and v_categoria.rango_hasta then
    raise exception 'El número % no pertenece a «%», que usa del % al %', v_partes[3], v_categoria.nombre,
      v_categoria.rango_desde, v_categoria.rango_hasta
      using errcode = 'SK007';
  end if;

  select * into v_registro
    from public.codigos_de_producto_asignados c
   where c.empresa_id = new.empresa_id and c.categoria_id = v_categoria.id and c.numero = v_numero;

  if found then
    if v_registro.producto_id = new.id and v_registro.codigo = new.codigo then
      return new;
    end if;

    raise exception 'El número % de «%» ya se asignó (%) y no se vuelve a usar', v_numero, v_categoria.nombre, v_registro.codigo
      using errcode = 'SK008';
  end if;

  if not v_categoria.activa then
    raise exception 'La categoría «%» está desactivada: no se asignan códigos nuevos con su prefijo', v_categoria.nombre
      using errcode = 'SK003';
  end if;

  select m.id into v_marca
    from public.marcas_producto m
   where m.empresa_id = new.empresa_id and m.abreviatura = v_partes[2];

  insert into public.codigos_de_producto_asignados (empresa_id, categoria_id, numero, codigo, producto_id, marca_id, origen, usuario_id)
  values (new.empresa_id, v_categoria.id, v_numero, new.codigo, new.id, v_marca, 'manual', public.usuario_de_codigos());

  return new;
end $$;

revoke execute on function public.codigo_de_producto_reservado() from public, anon, authenticated;

drop trigger if exists productos_codigo_reservado on public.productos;
create trigger productos_codigo_reservado
  before insert or update of codigo on public.productos
  for each row execute function public.codigo_de_producto_reservado();

-- ─────────────────────────────────────────────────────────
-- LA CONFIGURACIÓN (solo el administrador)
-- ─────────────────────────────────────────────────────────
create or replace function public.empresa_del_administrador()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_empresa uuid := public.empresa_del_usuario();
begin
  if v_empresa is null or not public.usuario_es_admin() then
    raise exception 'Solo el administrador configura categorías y marcas' using errcode = '42501';
  end if;

  return v_empresa;
end $$;

revoke execute on function public.empresa_del_administrador() from public, anon, authenticated;

/*
  Crea (p_id null) o cambia una categoría. Sin bloque se toma el siguiente libre. Nombre,
  prefijo y bloque se validan aquí para dar un mensaje claro; las restricciones únicas
  siguen siendo la garantía final.
*/
create or replace function public.guardar_categoria_de_producto(
  p_id uuid, p_nombre text, p_prefijo text, p_bloque integer, p_activa boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_empresa   uuid := public.empresa_del_administrador();
  v_usuario   uuid := public.usuario_de_codigos();
  v_nombre    text := regexp_replace(btrim(coalesce(p_nombre, '')), '\s+', ' ', 'g');
  v_prefijo   text := upper(btrim(coalesce(p_prefijo, '')));
  v_bloque    integer := p_bloque;
  v_anterior  public.categorias_producto;
  v_categoria public.categorias_producto;
begin
  if length(v_nombre) not between 1 and 60 then
    raise exception 'El nombre de la categoría es obligatorio (hasta 60 caracteres)' using errcode = 'SK001';
  end if;

  if v_prefijo !~ '^[A-Z]{2,4}$' then
    raise exception 'El prefijo lleva de 2 a 4 letras, sin tildes ni cifras' using errcode = 'SK001';
  end if;

  -- Las categorías de la empresa se crean de a una: el bloque libre no se reparte dos veces.
  perform pg_advisory_xact_lock(hashtextextended('categorias_producto:' || v_empresa::text, 0));

  if p_id is not null then
    select * into v_anterior from public.categorias_producto c where c.id = p_id and c.empresa_id = v_empresa for update;

    if not found then
      raise exception 'La categoría no existe' using errcode = 'SK002';
    end if;

    v_bloque := coalesce(v_bloque, v_anterior.bloque);
  end if;

  if v_bloque is null then
    select min(b) into v_bloque
      from generate_series(1, 99) b
     where not exists (select 1 from public.categorias_producto c where c.empresa_id = v_empresa and c.bloque = b);

    if v_bloque is null then
      raise exception 'No quedan bloques libres para otra categoría' using errcode = 'SK005';
    end if;
  end if;

  if v_bloque not between 1 and 99 then
    raise exception 'El bloque va del 1 al 99' using errcode = 'SK001';
  end if;

  if exists (select 1 from public.categorias_producto c
              where c.empresa_id = v_empresa and lower(c.nombre) = lower(v_nombre) and c.id is distinct from p_id) then
    raise exception 'Ya hay una categoría llamada «%»', v_nombre using errcode = 'SK009';
  end if;

  if exists (select 1 from public.categorias_producto c
              where c.empresa_id = v_empresa and c.prefijo = v_prefijo and c.id is distinct from p_id) then
    raise exception 'El prefijo % ya es de otra categoría', v_prefijo using errcode = 'SK009';
  end if;

  if exists (select 1 from public.categorias_producto c
              where c.empresa_id = v_empresa and c.bloque = v_bloque and c.id is distinct from p_id) then
    raise exception 'El bloque % (del % al %) ya es de otra categoría', v_bloque, v_bloque * 10000 + 1, v_bloque * 10000 + 9999
      using errcode = 'SK009';
  end if;

  if p_id is null then
    insert into public.categorias_producto (empresa_id, nombre, prefijo, bloque, activa, creada_por)
    values (v_empresa, v_nombre, v_prefijo, v_bloque, coalesce(p_activa, true), v_usuario)
    returning * into v_categoria;

    perform public.registrar_codigos_previos(v_categoria, v_usuario);
  else
    update public.categorias_producto
       set nombre = v_nombre, prefijo = v_prefijo, bloque = v_bloque, activa = coalesce(p_activa, v_anterior.activa)
     where id = p_id
    returning * into v_categoria;

    if v_categoria.prefijo <> v_anterior.prefijo or v_categoria.bloque <> v_anterior.bloque then
      perform public.registrar_codigos_previos(v_categoria, v_usuario);
    end if;
  end if;

  return jsonb_build_object('id', v_categoria.id, 'bloque', v_categoria.bloque,
                            'rango_desde', v_categoria.rango_desde, 'rango_hasta', v_categoria.rango_hasta);
end $$;

revoke execute on function public.guardar_categoria_de_producto(uuid, text, text, integer, boolean) from public, anon;
grant execute on function public.guardar_categoria_de_producto(uuid, text, text, integer, boolean) to authenticated;

-- Solo una categoría sin códigos asignados se borra; con códigos, se desactiva.
create or replace function public.eliminar_categoria_de_producto(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_empresa   uuid := public.empresa_del_administrador();
  v_categoria public.categorias_producto;
begin
  select * into v_categoria from public.categorias_producto c where c.id = p_id and c.empresa_id = v_empresa for update;

  if not found then
    raise exception 'La categoría no existe' using errcode = 'SK002';
  end if;

  if exists (select 1 from public.codigos_de_producto_asignados c where c.categoria_id = p_id) then
    raise exception 'La categoría «%» ya tiene códigos asignados: no se borra, se desactiva', v_categoria.nombre
      using errcode = 'SK010';
  end if;

  delete from public.categorias_producto where id = p_id;
end $$;

revoke execute on function public.eliminar_categoria_de_producto(uuid) from public, anon;
grant execute on function public.eliminar_categoria_de_producto(uuid) to authenticated;

create or replace function public.guardar_marca_de_producto(
  p_id uuid, p_nombre text, p_abreviatura text, p_activa boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_empresa     uuid := public.empresa_del_administrador();
  v_nombre      text := regexp_replace(btrim(coalesce(p_nombre, '')), '\s+', ' ', 'g');
  v_abreviatura text := upper(btrim(coalesce(p_abreviatura, '')));
  v_anterior    public.marcas_producto;
  v_id          uuid;
begin
  if length(v_nombre) not between 1 and 60 then
    raise exception 'El nombre de la marca es obligatorio (hasta 60 caracteres)' using errcode = 'SK001';
  end if;

  if v_abreviatura !~ '^[A-Z0-9]{2,4}$' then
    raise exception 'La abreviatura lleva de 2 a 4 letras o cifras, sin tildes' using errcode = 'SK001';
  end if;

  if p_id is not null then
    select * into v_anterior from public.marcas_producto m where m.id = p_id and m.empresa_id = v_empresa for update;

    if not found then
      raise exception 'La marca no existe' using errcode = 'SK002';
    end if;
  end if;

  if exists (select 1 from public.marcas_producto m
              where m.empresa_id = v_empresa and lower(m.nombre) = lower(v_nombre) and m.id is distinct from p_id) then
    raise exception 'Ya hay una marca llamada «%»', v_nombre using errcode = 'SK009';
  end if;

  if exists (select 1 from public.marcas_producto m
              where m.empresa_id = v_empresa and m.abreviatura = v_abreviatura and m.id is distinct from p_id) then
    raise exception 'La abreviatura % ya es de otra marca', v_abreviatura using errcode = 'SK009';
  end if;

  if p_id is null then
    insert into public.marcas_producto (empresa_id, nombre, abreviatura, activa, creada_por)
    values (v_empresa, v_nombre, v_abreviatura, coalesce(p_activa, true), public.usuario_de_codigos())
    returning id into v_id;
  else
    update public.marcas_producto
       set nombre = v_nombre, abreviatura = v_abreviatura, activa = coalesce(p_activa, v_anterior.activa)
     where id = p_id
    returning id into v_id;
  end if;

  return jsonb_build_object('id', v_id);
end $$;

revoke execute on function public.guardar_marca_de_producto(uuid, text, text, boolean) from public, anon;
grant execute on function public.guardar_marca_de_producto(uuid, text, text, boolean) to authenticated;

-- ─────────────────────────────────────────────────────────
-- LA LECTURA
-- ─────────────────────────────────────────────────────────
-- Quien opera productos (o el administrador): categorías, marcas y bloques libres.
create or replace function public.catalogo_de_codigos()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_empresa uuid := public.empresa_del_usuario();
begin
  if v_empresa is null or not public.usuario_tiene_permiso('products') then
    raise exception 'No tienes permiso para consultar las categorías y marcas' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'categorias', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'nombre', c.nombre, 'prefijo', c.prefijo, 'bloque', c.bloque,
               'rango_desde', c.rango_desde, 'rango_hasta', c.rango_hasta, 'activa', c.activa,
               'siguiente', public.siguiente_numero_de_categoria(c),
               'libres', public.numeros_libres_de_categoria(c),
               'asignados', (select count(*) from public.codigos_de_producto_asignados a where a.categoria_id = c.id)
             ) order by c.bloque)
        from public.categorias_producto c
       where c.empresa_id = v_empresa
    ), '[]'::jsonb),
    'marcas', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', m.id, 'nombre', m.nombre, 'abreviatura', m.abreviatura, 'activa', m.activa,
               'usada', exists (select 1 from public.codigos_de_producto_asignados a where a.marca_id = m.id)
             ) order by lower(m.nombre))
        from public.marcas_producto m
       where m.empresa_id = v_empresa
    ), '[]'::jsonb),
    'bloques_libres', coalesce((
      select jsonb_agg(b order by b)
        from generate_series(1, 99) b
       where not exists (select 1 from public.categorias_producto c where c.empresa_id = v_empresa and c.bloque = b)
    ), '[]'::jsonb)
  );
end $$;

revoke execute on function public.catalogo_de_codigos() from public, anon;
grant execute on function public.catalogo_de_codigos() to authenticated;

-- ─────────────────────────────────────────────────────────
-- LA GENERACIÓN
-- ─────────────────────────────────────────────────────────
/*
  Valida quién genera, la categoría y la marca, y arma el siguiente código. La comparten la
  sugerencia y el alta para que las dos digan exactamente lo mismo.
*/
create or replace function public.codigo_siguiente(p_empresa uuid, p_categoria public.categorias_producto, p_marca uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_marca  public.marcas_producto;
  v_numero integer;
begin
  if not p_categoria.activa then
    raise exception 'La categoría «%» está desactivada', p_categoria.nombre using errcode = 'SK003';
  end if;

  select * into v_marca from public.marcas_producto m where m.id = p_marca and m.empresa_id = p_empresa;

  if not found then
    raise exception 'Elige una marca registrada' using errcode = 'SK002';
  end if;

  if not v_marca.activa then
    raise exception 'La marca «%» está desactivada', v_marca.nombre using errcode = 'SK003';
  end if;

  v_numero := public.siguiente_numero_de_categoria(p_categoria);

  if v_numero is null then
    raise exception 'La categoría «%» agotó su rango (% a %). Pide al administrador que la revise.',
      p_categoria.nombre, p_categoria.rango_desde, p_categoria.rango_hasta
      using errcode = 'SK005';
  end if;

  return jsonb_build_object(
    'codigo', 'LC-' || p_categoria.prefijo || '-' || v_marca.abreviatura || '-' || v_numero,
    'numero', v_numero,
    'categoria_id', p_categoria.id,
    'categoria', p_categoria.nombre,
    'marca_id', v_marca.id,
    'marca', v_marca.nombre,
    'libres', public.numeros_libres_de_categoria(p_categoria)
  );
end $$;

revoke execute on function public.codigo_siguiente(uuid, public.categorias_producto, uuid) from public, anon, authenticated;

create or replace function public.empresa_que_genera_codigos()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_empresa uuid := public.empresa_del_usuario();
begin
  if v_empresa is null or not public.usuario_tiene_permiso('products') then
    raise exception 'No tienes permiso para crear productos' using errcode = '42501';
  end if;

  return v_empresa;
end $$;

revoke execute on function public.empresa_que_genera_codigos() from public, anon, authenticated;

-- Solo lee: no escribe, no reserva y no consume ningún número.
create or replace function public.sugerir_codigo_de_producto(p_categoria uuid, p_marca uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_empresa   uuid := public.empresa_que_genera_codigos();
  v_categoria public.categorias_producto;
begin
  select * into v_categoria from public.categorias_producto c where c.id = p_categoria and c.empresa_id = v_empresa;

  if not found then
    raise exception 'Elige una categoría del catálogo' using errcode = 'SK002';
  end if;

  return public.codigo_siguiente(v_empresa, v_categoria, p_marca);
end $$;

revoke execute on function public.sugerir_codigo_de_producto(uuid, uuid) from public, anon;
grant execute on function public.sugerir_codigo_de_producto(uuid, uuid) to authenticated;

/*
  El alta con código automático, completa o nada: número registrado, producto, existencia
  inicial y correlativo en una sola transacción, con la categoría bajo candado.

  p_clave la genera el formulario una vez por producto. Si la respuesta se perdió y se
  reintenta con la misma clave y los mismos datos, se devuelve el producto ya creado
  (repetido = true) sin crear otro, sin otra existencia y sin consumir otro número. Con
  otros datos, SK006.

  El costo lo guarda solo el administrador, como en el alta de siempre (0035): esta
  función corre como su dueño, así que la regla se aplica aquí.
*/
create or replace function public.crear_producto_con_codigo(
  p_clave uuid,
  p_categoria uuid,
  p_marca uuid,
  p_codigo text,
  p_nombre text,
  p_precio numeric,
  p_costo numeric,
  p_stock_minimo integer,
  p_proveedor uuid,
  p_ubicacion uuid,
  p_existencia integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_empresa    uuid := public.empresa_que_genera_codigos();
  v_usuario    uuid := public.usuario_de_codigos();
  v_nombre     text := btrim(coalesce(p_nombre, ''));
  v_existencia integer := coalesce(p_existencia, 0);
  v_huella     text;
  v_categoria  public.categorias_producto;
  v_previo     public.codigos_de_producto_asignados;
  v_siguiente  jsonb;
  v_numero     integer;
  v_producto   uuid := gen_random_uuid();
begin
  if p_clave is null or v_nombre = '' or coalesce(p_precio, 0) < 0 or coalesce(p_costo, 0) < 0
     or coalesce(p_stock_minimo, 0) < 0 or v_existencia < 0 then
    raise exception 'Faltan datos del producto o alguno no es válido' using errcode = 'SK001';
  end if;

  if v_existencia > 0 and p_ubicacion is null then
    raise exception 'Elige en qué ubicación se registra la existencia' using errcode = 'SK001';
  end if;

  if p_proveedor is not null
     and not exists (select 1 from public.proveedores pr where pr.id = p_proveedor and pr.empresa_id = v_empresa) then
    raise exception 'El proveedor no es de tu empresa' using errcode = 'SK001';
  end if;

  v_huella := md5(jsonb_build_array(
    p_categoria, p_marca, p_codigo, v_nombre, coalesce(p_precio, 0), coalesce(p_costo, 0),
    coalesce(p_stock_minimo, 0), p_proveedor, p_ubicacion, v_existencia
  )::text);

  select * into v_categoria from public.categorias_producto c
   where c.id = p_categoria and c.empresa_id = v_empresa
     for update;

  if not found then
    raise exception 'Elige una categoría del catálogo' using errcode = 'SK002';
  end if;

  -- Bajo el candado: un reintento simultáneo con la misma clave espera y ve el primero.
  select * into v_previo from public.codigos_de_producto_asignados a
   where a.empresa_id = v_empresa and a.clave_de_alta = p_clave;

  if found then
    if v_previo.huella = v_huella then
      return jsonb_build_object('producto_id', v_previo.producto_id, 'codigo', v_previo.codigo,
                                'numero', v_previo.numero, 'repetido', true);
    end if;

    raise exception 'Este formulario ya registró el producto % con otros datos. Revísalo en la lista antes de volver a guardar.',
      v_previo.codigo
      using errcode = 'SK006';
  end if;

  v_siguiente := public.codigo_siguiente(v_empresa, v_categoria, p_marca);
  v_numero := (v_siguiente->>'numero')::integer;

  if p_codigo is distinct from v_siguiente->>'codigo' then
    raise exception 'El código % ya no está disponible. El siguiente disponible es %.', coalesce(p_codigo, '(vacío)'), v_siguiente->>'codigo'
      using errcode = 'SK004', detail = v_siguiente->>'codigo';
  end if;

  -- Primero el número: el disparador de productos lo encuentra ya a nombre de este producto.
  insert into public.codigos_de_producto_asignados (
    empresa_id, categoria_id, numero, codigo, producto_id, marca_id, origen, clave_de_alta, huella, usuario_id
  ) values (
    v_empresa, v_categoria.id, v_numero, p_codigo, v_producto, p_marca, 'automatico', p_clave, v_huella, v_usuario
  );

  insert into public.productos (
    id, empresa_id, codigo, nombre, categoria, precio, costo, stock_minimo, proveedor_id, marca_id
  ) values (
    v_producto, v_empresa, p_codigo, v_nombre, v_categoria.nombre, coalesce(p_precio, 0),
    case when public.usuario_es_admin() then coalesce(p_costo, 0) else 0 end,
    coalesce(p_stock_minimo, 0), p_proveedor, p_marca
  );

  update public.categorias_producto set ultimo_numero = v_numero where id = v_categoria.id;

  -- La misma función que el alta de siempre: sus permisos y validaciones, en esta transacción.
  if v_existencia > 0 then
    perform public.registrar_movimiento_ubicacion(v_producto, p_ubicacion, 'entrada', v_existencia, 'Existencia inicial');
  end if;

  return jsonb_build_object('producto_id', v_producto, 'codigo', p_codigo, 'numero', v_numero, 'repetido', false);
end $$;

revoke execute on function public.crear_producto_con_codigo(uuid, uuid, uuid, text, text, numeric, numeric, integer, uuid, uuid, integer) from public, anon;
grant execute on function public.crear_producto_con_codigo(uuid, uuid, uuid, text, text, numeric, numeric, integer, uuid, uuid, integer) to authenticated;
