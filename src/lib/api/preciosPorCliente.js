import { supabase } from "../supabase"
import { traerTodo } from "./paginar"

/*
  Precios especiales del cliente, en dos niveles (0059):

    · el general del cliente (precios_por_cliente): vale en todas las ubicaciones de su
      cartera y solo lo cambia el administrador;
    · el de una ubicación (precios_por_ubicacion): vale solo ahí; lo cambia el
      administrador o, con el permiso de Clientes, el vendedor de esa ubicación.

  Vale el de la ubicación que factura, luego el general y luego el del catálogo. La base
  decide qué se ve: el vendedor recibe el general y los de SU ubicación, nunca los de
  otra. Se guardan con guardar_precios_especiales(), que reemplaza la lista de UN
  alcance en una transacción y anota quién puso cada precio. El precio de cada venta
  lo decide el servidor.
*/

function fallo(error, queHacia) {
  console.error(`No se pudo ${queHacia}:`, error)

  throw new Error(`No se pudo ${queHacia}.`)
}

const aMapa = (filas) => Object.fromEntries(filas.map((f) => [f.producto_id, Number(f.precio)]))

/* Los precios que valen en una ubicación: los suyos sobre los generales. */
export const preciosQueValen = ({ general = {}, porUbicacion = {} }, ubicacionId) => ({
  ...general,
  ...(ubicacionId ? porUbicacion[ubicacionId] : null),
})

/*
  Los dos niveles de un cliente, tal como los deja ver la base:
  { general: { productoId: precio }, porUbicacion: { ubicacionId: { productoId: precio } } }.
*/
export async function traerPreciosEspeciales(clienteId) {
  const [general, porUbicacion] = await Promise.all([
    supabase.from("precios_por_cliente").select("producto_id, precio").eq("cliente_id", clienteId),
    supabase.from("precios_por_ubicacion").select("ubicacion_id, producto_id, precio").eq("cliente_id", clienteId),
  ])

  if (general.error) fallo(general.error, "cargar los precios del cliente")
  if (porUbicacion.error) fallo(porUbicacion.error, "cargar los precios del cliente")

  const ubicaciones = {}

  for (const fila of porUbicacion.data || []) {
    ubicaciones[fila.ubicacion_id] = { ...ubicaciones[fila.ubicacion_id], [fila.producto_id]: Number(fila.precio) }
  }

  return { general: aMapa(general.data || []), porUbicacion: ubicaciones }
}

/* Para el POS: { productoId: precio } que valen en la ubicación que factura. */
export async function traerPreciosDeCliente(clienteId, ubicacionId) {
  return preciosQueValen(await traerPreciosEspeciales(clienteId), ubicacionId)
}

/*
  Para la copia sin conexión: { clienteId: { productoId: precio } } que valen en la
  ubicación de la copia, sin límite de filas. Solo pide los de esa ubicación: la copia
  nunca guarda precios de otra.
*/
export async function traerTodosLosPrecios(ubicacionId) {
  let generales
  let propios

  try {
    ;[generales, propios] = await Promise.all([
      traerTodo(() => supabase.from("precios_por_cliente").select("id, cliente_id, producto_id, precio")),
      ubicacionId
        ? traerTodo(() =>
            supabase.from("precios_por_ubicacion").select("id, cliente_id, producto_id, precio").eq("ubicacion_id", ubicacionId)
          )
        : [],
    ])
  } catch (error) {
    fallo(error, "cargar los precios por cliente")
  }

  const porCliente = {}

  // Primero los generales y encima los de la ubicación.
  for (const fila of [...generales, ...propios]) {
    porCliente[fila.cliente_id] = { ...porCliente[fila.cliente_id], [fila.producto_id]: Number(fila.precio) }
  }

  return porCliente
}

/*
  `ubicacionId`: null para el precio general; una ubicación para el de esa ubicación.
  `filas`: [{ productoId, precio }]. Lo que no venga se quita de ESE alcance; los demás
  no cambian.
*/
export async function guardarPreciosEspeciales(clienteId, ubicacionId, filas) {
  const { error } = await supabase.rpc("guardar_precios_especiales", {
    p_cliente: clienteId,
    p_ubicacion: ubicacionId || null,
    p_precios: filas.map((f) => ({ producto_id: f.productoId, precio: Number(f.precio) })),
  })

  if (error) {
    throw new Error(
      error.code === "42501" || error.code === "LP001"
        ? error.message
        : "No se pudieron guardar los precios especiales."
    )
  }
}
