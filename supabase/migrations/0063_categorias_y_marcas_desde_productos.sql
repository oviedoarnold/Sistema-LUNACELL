-- Categorías y marcas nuevas desde el formulario de producto, para quien tiene «products».
--
-- Decisiones del propietario (FASE B, 2026-12-14):
--   - Todo usuario con el permiso «products», en cualquier ubicación, crea categorías y
--     marcas nuevas desde «Nuevo producto». No hay permiso nuevo.
--   - El administrador conserva lo demás: cambiar nombre, prefijo o bloque, desactivar,
--     reactivar, borrar una categoría sin códigos y elegir el bloque a mano. Eso sigue
--     siendo de guardar_categoria_de_producto, guardar_marca_de_producto y
--     eliminar_categoria_de_producto (0062), que no cambian.
--   - Sin límite de altas por usuario.
--
-- Dos funciones nuevas, solo de alta:
--   crear_categoria_de_producto(nombre, prefijo)  la categoría, activa, en el bloque que
--                                                 le toca (abajo).
--   crear_marca_de_producto(nombre, abreviatura)  la marca, activa.
-- No reciben id, bloque ni estado: con ellas no se cambia, desactiva ni reactiva nada.
-- Validan y avisan igual que las de la 0062 (SK001, SK005, SK009, SK011); las
-- restricciones únicas de la 0062 siguen siendo la garantía final. Un SK009 lleva en el
-- detalle qué se repite (nombre, prefijo, bloque o abreviatura), para que el formulario
-- distinga «ya existe esa categoría» de «ese prefijo es de otra».
--
-- El bloque de una categoría nueva:
--   1. La asignación inicial recomendada (docs/codigos-de-producto.md) guarda los bloques
--      1 a 6 para CAR, CAB, AUD, VID, COB y PAR. Con uno de esos prefijos, la categoría
--      toma su bloque si está libre.
--   2. Si no, el bloque libre más bajo que no esté guardado. Un bloque deja de estar
--      guardado en cuanto su prefijo existe en la empresa, en el bloque que sea.
--   3. Si solo quedan bloques guardados, el más bajo de ellos: no se pierde capacidad.
--   Sin bloques libres: SK005. No se insertan categorías ni marcas.
--
-- No modifica tablas, filas, políticas, funciones ni migraciones anteriores. Idempotente.

-- El bloque que toma una categoría nueva de la empresa con ese prefijo, o null si no
-- queda ninguno. Interna: solo la llama crear_categoria_de_producto, con el candado.
create or replace function public.bloque_para_categoria_nueva(p_empresa uuid, p_prefijo text)
returns integer
language sql
stable
set search_path = ''
as $$
  with recomendados (prefijo, bloque) as (
    values ('CAR', 1), ('CAB', 2), ('AUD', 3), ('VID', 4), ('COB', 5), ('PAR', 6)
  ),
  libres as (
    select b
      from generate_series(1, 99) b
     where not exists (select 1 from public.categorias_producto c where c.empresa_id = p_empresa and c.bloque = b)
  ),
  guardados as (
    select r.bloque
      from recomendados r
     where not exists (select 1 from public.categorias_producto c where c.empresa_id = p_empresa and c.prefijo = r.prefijo)
  )
  select coalesce(
    (select l.b from libres l join recomendados r on r.bloque = l.b where r.prefijo = p_prefijo),
    (select min(l.b) from libres l where not exists (select 1 from guardados g where g.bloque = l.b)),
    (select min(l.b) from libres l)
  )
$$;

revoke execute on function public.bloque_para_categoria_nueva(uuid, text) from public, anon, authenticated;

-- El usuario activo que crea, o rechazo: el alta queda siempre a nombre de alguien.
create or replace function public.usuario_que_crea_categorias()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_usuario uuid := public.usuario_de_codigos();
begin
  if v_usuario is null then
    raise exception 'No tienes permiso para crear productos' using errcode = '42501';
  end if;

  return v_usuario;
end $$;

revoke execute on function public.usuario_que_crea_categorias() from public, anon, authenticated;

create or replace function public.crear_categoria_de_producto(p_nombre text, p_prefijo text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_empresa     uuid := public.empresa_que_genera_codigos();
  v_usuario     uuid := public.usuario_que_crea_categorias();
  v_nombre      text := regexp_replace(btrim(coalesce(p_nombre, '')), '\s+', ' ', 'g');
  v_prefijo     text := upper(btrim(coalesce(p_prefijo, '')));
  v_bloque      integer;
  v_existente   public.categorias_producto;
  v_categoria   public.categorias_producto;
  v_restriccion text;
begin
  if length(v_nombre) not between 1 and 60 then
    raise exception 'El nombre de la categoría es obligatorio (hasta 60 caracteres)' using errcode = 'SK001';
  end if;

  if v_prefijo !~ '^[A-Z]{2,4}$' then
    raise exception 'El prefijo lleva de 2 a 4 letras, sin tildes ni cifras' using errcode = 'SK001';
  end if;

  -- El mismo candado que guardar_categoria_de_producto: el bloque libre no se reparte dos veces.
  perform pg_advisory_xact_lock(hashtextextended('categorias_producto:' || v_empresa::text, 0));

  select * into v_existente from public.categorias_producto c
   where c.empresa_id = v_empresa and lower(c.nombre) = lower(v_nombre);

  if found and v_existente.activa then
    raise exception 'Ya hay una categoría llamada «%»', v_existente.nombre using errcode = 'SK009', detail = 'nombre';
  elsif found then
    raise exception 'Ya hay una categoría llamada «%», desactivada: pide al administrador que la reactive', v_existente.nombre
      using errcode = 'SK009', detail = 'nombre';
  end if;

  select * into v_existente from public.categorias_producto c
   where c.empresa_id = v_empresa and c.prefijo = v_prefijo;

  if found then
    raise exception 'El prefijo % ya es de la categoría «%». Elige otro.', v_prefijo, v_existente.nombre
      using errcode = 'SK009', detail = 'prefijo';
  end if;

  v_bloque := public.bloque_para_categoria_nueva(v_empresa, v_prefijo);

  if v_bloque is null then
    raise exception 'No quedan bloques libres para otra categoría' using errcode = 'SK005';
  end if;

  -- Con el candado no debería repetirse nada; si pasa, se dice qué y no se crea.
  begin
    insert into public.categorias_producto (empresa_id, nombre, prefijo, bloque, activa, creada_por)
    values (v_empresa, v_nombre, v_prefijo, v_bloque, true, v_usuario)
    returning * into v_categoria;
  exception when unique_violation then
    get stacked diagnostics v_restriccion = constraint_name;

    raise exception 'La categoría no se creó: su %', case v_restriccion
        when 'categorias_producto_prefijo_unico' then 'prefijo ya es de otra categoría'
        when 'categorias_producto_bloque_unico' then 'bloque ya es de otra categoría'
        else 'nombre ya existe' end
      using errcode = 'SK009', detail = case v_restriccion
        when 'categorias_producto_prefijo_unico' then 'prefijo'
        when 'categorias_producto_bloque_unico' then 'bloque'
        else 'nombre' end;
  end;

  -- Como el alta del administrador: los códigos que ya tenían este prefijo quedan registrados.
  perform public.registrar_codigos_previos(v_categoria, v_usuario);

  return jsonb_build_object('id', v_categoria.id, 'nombre', v_categoria.nombre, 'prefijo', v_categoria.prefijo,
                            'bloque', v_categoria.bloque, 'rango_desde', v_categoria.rango_desde,
                            'rango_hasta', v_categoria.rango_hasta);
end $$;

revoke execute on function public.crear_categoria_de_producto(text, text) from public, anon;
grant execute on function public.crear_categoria_de_producto(text, text) to authenticated;

create or replace function public.crear_marca_de_producto(p_nombre text, p_abreviatura text)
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
  v_existente   public.marcas_producto;
  v_marca       public.marcas_producto;
  v_restriccion text;
begin
  if length(v_nombre) not between 1 and 60 then
    raise exception 'El nombre de la marca es obligatorio (hasta 60 caracteres)' using errcode = 'SK001';
  end if;

  if v_abreviatura !~ '^[A-Z0-9]{2,4}$' then
    raise exception 'La abreviatura lleva de 2 a 4 letras o cifras, sin tildes' using errcode = 'SK001';
  end if;

  -- Dos altas de la misma marca a la vez: la segunda espera y recibe el aviso claro.
  perform pg_advisory_xact_lock(hashtextextended('marcas_producto:' || v_empresa::text, 0));

  select * into v_existente from public.marcas_producto m
   where m.empresa_id = v_empresa and lower(m.nombre) = lower(v_nombre);

  if found and v_existente.activa then
    raise exception 'Ya hay una marca llamada «%»', v_existente.nombre using errcode = 'SK009', detail = 'nombre';
  elsif found then
    raise exception 'Ya hay una marca llamada «%», desactivada: pide al administrador que la reactive', v_existente.nombre
      using errcode = 'SK009', detail = 'nombre';
  end if;

  select * into v_existente from public.marcas_producto m
   where m.empresa_id = v_empresa and m.abreviatura = v_abreviatura;

  if found then
    raise exception 'La abreviatura % ya es de la marca «%». Elige otra.', v_abreviatura, v_existente.nombre
      using errcode = 'SK009', detail = 'abreviatura';
  end if;

  -- guardar_marca_de_producto no toma el candado: las restricciones únicas cubren ese cruce.
  begin
    insert into public.marcas_producto (empresa_id, nombre, abreviatura, activa, creada_por)
    values (v_empresa, v_nombre, v_abreviatura, true, v_usuario)
    returning * into v_marca;
  exception when unique_violation then
    get stacked diagnostics v_restriccion = constraint_name;

    raise exception 'La marca no se creó: su %', case v_restriccion
        when 'marcas_producto_abreviatura_unica' then 'abreviatura ya es de otra marca'
        else 'nombre ya existe' end
      using errcode = 'SK009', detail = case v_restriccion
        when 'marcas_producto_abreviatura_unica' then 'abreviatura'
        else 'nombre' end;
  end;

  return jsonb_build_object('id', v_marca.id, 'nombre', v_marca.nombre, 'abreviatura', v_marca.abreviatura);
end $$;

revoke execute on function public.crear_marca_de_producto(text, text) from public, anon;
grant execute on function public.crear_marca_de_producto(text, text) to authenticated;
