-- Categorías y marcas administradas desde Inventario por quien tiene «products».
--
-- Hasta aquí (0062) solo el administrador cambiaba, desactivaba, reactivaba o
-- eliminaba categorías y marcas, desde Configuración; quien tenía «products» solo las
-- creaba desde el formulario de producto (0063). La regla nueva es que se administran
-- solo en Inventario, y las administra todo usuario con «products».
--
-- Lo que cambia, y nada más:
--
-- - guardar_categoria_de_producto, eliminar_categoria_de_producto y
--   guardar_marca_de_producto piden el permiso «products» con la misma comprobación que
--   ya usan crear_categoria_de_producto y crear_marca_de_producto (0063):
--   empresa_que_genera_codigos() y usuario_que_crea_categorias(). El administrador
--   sigue pudiendo todo; sin el permiso, de otra empresa, inactivo, con la contraseña
--   por cambiar o anónimo, se rechaza (42501). El contador sigue sin escribir: el
--   disparador impedir_escritura_del_contador (0036, 0062) rechaza su escritura aunque
--   tuviera el permiso marcado.
-- - Al corregir el nombre de una categoría, los productos de la empresa que la usan
--   (guardan la categoría como texto en productos.categoria) pasan al nombre nuevo en
--   la misma operación. Se reconoce el texto como lo hace el formulario de producto:
--   sin distinguir mayúsculas y sin contar espacios de más. No se tocan códigos,
--   precios, costos, existencias, marcas ni ventas. La respuesta dice cuántos productos
--   cambiaron (`productos`).
--
-- Se conservan todas las reglas: nombre, prefijo y bloque sin repetir en la empresa;
-- prefijo y bloque fijos con códigos asignados y abreviatura fija en una marca usada
-- (los disparadores de la 0062, que no cambian); una categoría con códigos no se
-- elimina, se desactiva. Las tablas siguen sin escritura ni lectura directa desde la
-- sesión, y los permisos de ejecución quedan como estaban.
--
-- No cambia tablas, políticas, filas existentes ni ninguna otra función.
-- empresa_del_administrador() queda sin uso y sin cambios. Idempotente.

-- ─────────────────────────────────────────────────────────
-- CATEGORÍAS
-- ─────────────────────────────────────────────────────────
create or replace function public.guardar_categoria_de_producto(
  p_id uuid, p_nombre text, p_prefijo text, p_bloque integer, p_activa boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_empresa   uuid := public.empresa_que_genera_codigos();
  v_usuario   uuid := public.usuario_que_crea_categorias();
  v_nombre    text := regexp_replace(btrim(coalesce(p_nombre, '')), '\s+', ' ', 'g');
  v_prefijo   text := upper(btrim(coalesce(p_prefijo, '')));
  v_bloque    integer := p_bloque;
  v_anterior  public.categorias_producto;
  v_categoria public.categorias_producto;
  v_productos integer := 0;
begin
  if length(v_nombre) not between 1 and 60 then
    raise exception 'El nombre de la categoría es obligatorio (hasta 60 caracteres)' using errcode = 'SK001';
  end if;

  if v_prefijo !~ '^[A-Z]{2,4}$' then
    raise exception 'El prefijo lleva de 2 a 4 letras, sin tildes ni cifras' using errcode = 'SK001';
  end if;

  -- Las categorías de la empresa se crean y cambian de a una: el bloque libre no se reparte dos veces.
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

    -- El nombre corregido llega a los productos que usaban el anterior; nada más de ellos cambia.
    if v_categoria.nombre <> v_anterior.nombre then
      update public.productos p
         set categoria = v_categoria.nombre
       where p.empresa_id = v_empresa
         and lower(btrim(regexp_replace(p.categoria, '\s+', ' ', 'g'))) = lower(v_anterior.nombre)
         and p.categoria is distinct from v_categoria.nombre;

      get diagnostics v_productos = row_count;
    end if;
  end if;

  return jsonb_build_object('id', v_categoria.id, 'bloque', v_categoria.bloque,
                            'rango_desde', v_categoria.rango_desde, 'rango_hasta', v_categoria.rango_hasta,
                            'productos', v_productos);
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
  v_empresa   uuid := public.empresa_que_genera_codigos();
  v_categoria public.categorias_producto;
begin
  -- Como al crear: solo un usuario activo con «products».
  perform public.usuario_que_crea_categorias();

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

-- ─────────────────────────────────────────────────────────
-- MARCAS
-- ─────────────────────────────────────────────────────────
-- Los productos guardan la marca por su id: corregir el nombre no les cambia nada.
create or replace function public.guardar_marca_de_producto(
  p_id uuid, p_nombre text, p_abreviatura text, p_activa boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_empresa     uuid := public.empresa_que_genera_codigos();
  v_usuario     uuid := public.usuario_que_crea_categorias();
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
    values (v_empresa, v_nombre, v_abreviatura, coalesce(p_activa, true), v_usuario)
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
