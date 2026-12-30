-- Marcas para buscar productos (0071): el nombre de la marca de cada producto, para el
-- filtro por marca de los buscadores.
--
-- Todos leen `productos.marca_id` (política productos_lectura), pero el nombre de la
-- marca solo sale de catalogo_de_codigos(), que exige «products»: un vendedor de ruta o
-- un contador no lo veía. Esta función da solo lo que el filtro necesita.
--
-- - marcas_para_buscar_productos(): una fila por producto activo de la empresa del
--   usuario, con su id y el nombre de su marca (null si no tiene). Una marca desactivada
--   que todavía tiene productos sale igual.
-- - Para cualquier usuario activo de la empresa, con o sin «products», también el
--   contador. Inactivo, con contraseña por cambiar o sin empresa: 42501. Nada de otra
--   empresa. Sin acceso para anon.
-- - Solo lectura (stable). Sin abreviaturas, códigos, bloques, costos ni existencias.
--
-- No cambia: tablas, datos, políticas, productos_con_stock ni catalogo_de_codigos().

create or replace function public.marcas_para_buscar_productos()
returns table (id uuid, marca text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_empresa uuid := public.empresa_del_usuario();
begin
  if v_empresa is null then
    raise exception 'No tienes acceso a las marcas de los productos' using errcode = '42501';
  end if;

  return query
    select p.id, m.nombre
      from public.productos p
      left join public.marcas_producto m
        on m.id = p.marca_id
       and m.empresa_id = p.empresa_id
     where p.empresa_id = v_empresa
       and p.activo;
end $$;

comment on function public.marcas_para_buscar_productos() is
  'Id y nombre de la marca de cada producto activo de la empresa del usuario (0071). Solo lectura, para el filtro de los buscadores.';

revoke execute on function public.marcas_para_buscar_productos() from public, anon, authenticated;
grant execute on function public.marcas_para_buscar_productos() to authenticated;
