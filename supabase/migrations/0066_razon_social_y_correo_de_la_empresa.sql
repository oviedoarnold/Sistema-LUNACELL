-- Razón social y correo de la empresa para la factura (0066).
--
-- La factura en formato ticket imprime el nombre comercial, la razón social,
-- el RTN, la dirección, el teléfono y el correo del emisor. `empresas` no
-- tenía dónde guardar la razón social ni el correo: el nombre comercial
-- («nombre») no siempre es la razón social registrada en el SAR.
--
-- Lo que hace: agrega las dos columnas, vacías por omisión, con un largo
-- máximo. Nada más.
--
-- Lo que NO hace: no rellena ningún dato (los escribe el administrador en
-- Configuración), no toca ventas, facturas, contadores, CAI, rango, precios
-- ni impuestos, y no cambia permisos: la política empresas_update (0001) ya
-- deja editar la fila solo al administrador de la empresa, y el disparador
-- de la 0032 sigue protegiendo los contadores.
--
-- La aplicación funciona sin esta migración: si las columnas no existen,
-- Configuración no muestra los campos y no los envía al guardar.
--
-- Idempotente.

alter table public.empresas
  add column if not exists razon_social text not null default '',
  add column if not exists correo text not null default '';

alter table public.empresas drop constraint if exists empresas_razon_social_largo;
alter table public.empresas add constraint empresas_razon_social_largo
  check (char_length(razon_social) <= 200);

alter table public.empresas drop constraint if exists empresas_correo_largo;
alter table public.empresas add constraint empresas_correo_largo
  check (char_length(correo) <= 120);
