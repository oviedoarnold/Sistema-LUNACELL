import { supabase } from "../supabase"
import { traerTodo, porFechaDescendente } from "./paginar"

import { pedirCorrelativo } from "./ventas"

/*
  Acceso a cotizaciones.

  Una cotización no toca el inventario: es una oferta con fecha de
  vencimiento, no una salida de mercadería. Por eso aquí no hay
  movimientos, a diferencia de las ventas.
*/

const COLUMNAS = `
  *,
  detalle_cotizacion (*)
`

function fallo(error, queHacia) {
  console.error(`No se pudo ${queHacia}:`, error)

  if (error?.code === "42501") {
    throw new Error(`No tienes permiso para ${queHacia}.`)
  }

  throw new Error(`No se pudo ${queHacia}.`)
}

const aFechaLocal = (iso) =>
  new Date(iso).toLocaleDateString("es-HN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  })

const aRenglonDeApp = (fila) => ({
  productId: fila.producto_id,
  id: fila.producto_id,
  code: fila.codigo || "",
  name: fila.nombre,
  category: "",
  qty: Number(fila.cantidad),
  quantity: Number(fila.cantidad),
  price: Number(fila.precio),
  subtotal: Number(fila.subtotal),
  // 0069: el precio final, si la ubicación cotizó con el ISV incluido.
  ...(fila.precio_con_isv === null || fila.precio_con_isv === undefined ? {} : { finalPrice: Number(fila.precio_con_isv) }),
})

export const numeroDeCotizacion = (correlativo) =>
  `COT-${String(correlativo).padStart(5, "0")}`

export function aCotizacionDeApp(fila, empresa) {
  const nombreCliente = fila.nombre_cliente || "Cliente General"

  return {
    id: fila.id,
    quoteNumber: fila.numero,
    correlativo: Number(fila.correlativo),

    date: aFechaLocal(fila.fecha),
    isoDate: fila.fecha,
    timestamp: new Date(fila.fecha).getTime(),

    clientId: fila.cliente_id,
    clientName: nombreCliente,
    clientPhone: "",
    clientAddress: "",
    rtn: fila.rtn_cliente || "",

    validity: fila.valida_hasta || "",
    notes: fila.notas || "",

    includeTax: fila.incluye_isv,
    taxRate: Number(fila.tasa_isv),
    subtotal: Number(fila.subtotal),
    tax: Number(fila.isv),
    total: Number(fila.total),

    items: (fila.detalle_cotizacion || []).map(aRenglonDeApp),

    saleId: fila.venta_id,

    // 0059: la ubicación de la cotización. Vacía en las anteriores (ubicación no determinada).
    locationId: fila.ubicacion_id || "",

    company: {
      name: empresa?.name || "",
      address: empresa?.address || "",
      phone: empresa?.phone || "",
      currency: empresa?.currency || "L",
      taxRate: Number(fila.tasa_isv),
    },
  }
}

export async function traerCotizaciones() {
  try {
    const filas = await traerTodo(() => supabase.from("cotizaciones").select(COLUMNAS))

    return filas.sort(porFechaDescendente("fecha"))
  } catch (error) {
    fallo(error, "cargar las cotizaciones")
  }
}

export const conFormaDeApp = (filas, empresa) =>
  filas
    .map((fila) => aCotizacionDeApp(fila, empresa))
    .sort((a, b) => b.timestamp - a.timestamp)

async function cotizacionConClave(clave, empresaId) {
  if (!clave) return null

  const { data } = await supabase
    .from("cotizaciones")
    .select("id")
    .eq("empresa_id", empresaId)
    .eq("clave_idempotencia", clave)
    .maybeSingle()

  return data?.id || null
}

export async function crearCotizacion(
  cotizacion,
  { empresaId, usuarioId, clave = null }
) {
  // Antes de pedir correlativo: repetirlo quemaria un numero para nada.
  const yaGuardada = await cotizacionConClave(clave, empresaId)

  if (yaGuardada) return yaGuardada

  const correlativo = await pedirCorrelativo("cotizacion")

  const { data: cabecera, error } = await supabase
    .from("cotizaciones")
    .insert({
      empresa_id: empresaId,
      cliente_id: cotizacion.clientId || null,
      usuario_id: usuarioId || null,

      numero: numeroDeCotizacion(correlativo),
      correlativo,

      valida_hasta: cotizacion.validity || null,

      nombre_cliente: cotizacion.clientName || "Cliente General",
      rtn_cliente: cotizacion.rtn || "",

      incluye_isv: cotizacion.includeTax !== false,
      subtotal: cotizacion.subtotal,
      isv: cotizacion.tax,
      tasa_isv: cotizacion.taxRate,
      total: cotizacion.total,

      notas: cotizacion.notes || "",
      clave_idempotencia: clave,
    })
    .select("id")
    .single()

  if (error?.code === "23505" && clave) {
    const guardadaPorOtroIntento = await cotizacionConClave(clave, empresaId)

    if (guardadaPorOtroIntento) return guardadaPorOtroIntento
  }

  if (error) fallo(error, "guardar la cotización")

  try {
    await guardarRenglones(cabecera.id, cotizacion.items, empresaId)
  } catch (problema) {
    await supabase.from("cotizaciones").delete().eq("id", cabecera.id)

    throw problema
  }

  return cabecera.id
}

async function guardarRenglones(cotizacionId, items, empresaId) {
  const { error } = await supabase.from("detalle_cotizacion").insert(
    items.map((item) => ({
      empresa_id: empresaId,
      cotizacion_id: cotizacionId,
      producto_id: item.productId,
      nombre: item.name,
      codigo: item.code || "",
      cantidad: item.qty ?? item.quantity,
      precio: item.price,
      subtotal: item.subtotal,
      // Solo con el ISV incluido (0069): sin esa migración la columna no existe.
      ...(typeof item.finalPrice === "number" ? { precio_con_isv: item.finalPrice } : {}),
    }))
  )

  if (error) fallo(error, "guardar el detalle de la cotización")
}

/*
  Solo su autor o un administrador la borra (0025). A cualquier otro la base
  no le alcanza la fila y responde sin error: se pide de vuelta lo borrado
  para no dar por hecho lo que no pasó.
*/
export async function eliminarCotizacion(id) {
  const { data, error } = await supabase
    .from("cotizaciones")
    .delete()
    .eq("id", id)
    .select("id")

  if (error) fallo(error, "eliminar la cotización")
  if (!data?.length) throw new Error("No tienes permiso para eliminar la cotización.")
}

/*
  Deja anotado que la cotización terminó en venta, para poder distinguir
  las que se cerraron de las que solo vencieron.
*/
export async function marcarComoVendida(cotizacionId, ventaId) {
  const { error } = await supabase
    .from("cotizaciones")
    .update({ venta_id: ventaId })
    .eq("id", cotizacionId)

  if (error) fallo(error, "enlazar la cotización con la venta")
}

/*
  El administrador asigna su ubicación a una cotización anterior a la 0059, que no la
  tiene. Una sola vez: la base no deja cambiarla después. Sin fila actualizada no se
  asignó nada (ya tenía ubicación o no es de la empresa).
*/
export async function asignarUbicacionACotizacion(id, ubicacionId) {
  const { data, error } = await supabase.from("cotizaciones").update({ ubicacion_id: ubicacionId }).eq("id", id).select("id")

  if (error) fallo(error, "asignar la ubicación de la cotización")
  if (!data?.length) throw new Error("No se asignó la ubicación: la cotización ya tiene una o no está disponible.")
}
