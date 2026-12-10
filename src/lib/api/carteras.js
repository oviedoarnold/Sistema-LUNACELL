import { supabase } from "../supabase"
import { traerTodo } from "./paginar"

/*
  Las carteras de clientes por ubicación (0059). Un cliente es uno solo en la empresa
  y está en la cartera de una o varias ubicaciones; la base decide quién lo ve. Aquí
  solo se lee (cada quien recibe lo que le toca) y se llaman las funciones que
  cambian una cartera, que vuelven a comprobar todo en la base.
*/

/* { clienteId: [ubicacionId, …] } con las asociaciones activas que el usuario puede ver. */
export async function traerCarteras() {
  const filas = await traerTodo(() => supabase.from("clientes_ubicaciones").select("id, cliente_id, ubicacion_id").eq("activa", true))
  const porCliente = {}

  for (const fila of filas) {
    porCliente[fila.cliente_id] = [...(porCliente[fila.cliente_id] || []), fila.ubicacion_id]
  }

  return porCliente
}

/*
  Los rechazos de la base traen un mensaje escrito para quien lo lee (falta un dato,
  demasiadas búsquedas, tiene saldo en esa ubicación, sin permiso): se muestra tal
  cual. Cualquier otro fallo se dice sin detalles técnicos.
*/
const CON_MENSAJE = new Set(["CU001", "CU002", "CU003", "CU004", "CU005", "CU006", "42501"])

async function llamar(funcion, argumentos, queHacia) {
  const { data, error } = await supabase.rpc(funcion, argumentos)

  if (error) {
    console.error(`No se pudo ${queHacia}:`, error)

    throw new Error(CON_MENSAJE.has(error.code) ? error.message : `No se pudo ${queHacia}.`, { cause: error })
  }

  return data
}

export const asociarClienteAUbicacion = (clienteId, ubicacionId) =>
  llamar("asociar_cliente_a_ubicacion", { p_cliente: clienteId, p_ubicacion: ubicacionId }, "asignar el cliente a la ubicación")

export const desasociarClienteDeUbicacion = (clienteId, ubicacionId, motivo) =>
  llamar(
    "desasociar_cliente_de_ubicacion",
    { p_cliente: clienteId, p_ubicacion: ubicacionId, p_motivo: String(motivo || "").trim() },
    "quitar el cliente de la ubicación"
  )

/*
  Busca un cliente por su RTN exacto (13 o 14 dígitos; guiones y espacios no cuentan).
  Sin destino, si existe en otra cartera lo vincula a la de quien busca. Con destino
  (un pedido para otra ubicación) solo lo identifica y trae sus precios especiales,
  sin vincularlo. Devuelve { estado, cliente?, precios? }: «vinculado», «ya_en_cartera»,
  «encontrado», «no_encontrado» o «ambiguo».
*/
export const buscarClientePorRtn = (rtn, destinoId = null) =>
  llamar("buscar_cliente_por_rtn", { p_rtn: String(rtn || ""), p_destino: destinoId || null }, "buscar el cliente por RTN")

/* Lo que se le dice a quien buscó, según lo que respondió la base. */
export function textoDeLaBusqueda(resultado) {
  switch (resultado?.estado) {
    case "vinculado":
      return `${resultado.cliente.nombre} quedó en la cartera de tu ubicación.`
    case "ya_en_cartera":
      return `${resultado.cliente.nombre} ya está en la cartera de tu ubicación.`
    case "encontrado":
      return `Cliente identificado: ${resultado.cliente.nombre}.`
    case "ambiguo":
      return "Hay más de un cliente con ese RTN. Pide al administrador que lo asigne a tu ubicación."
    default:
      return "No hay ningún cliente con ese RTN. Revisa el número o regístralo como cliente nuevo."
  }
}
