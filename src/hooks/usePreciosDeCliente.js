import { useEffect, useState } from "react"

import { traerPreciosDeCliente } from "../lib/api/preciosPorCliente"

const SIN_PRECIOS = {}

/*
  Los precios especiales del cliente elegido en el POS que valen en `ubicacionId`, la
  ubicación que factura (la del usuario): { productoId: precio }, el de esa ubicación
  sobre el general (0059). Sin conexión salen de la copia local, que los trae ya
  calculados para su ubicación.

  Mientras cargan, o si no se pudieron leer, no se puede facturar: el servidor
  cobraría el precio especial y la pantalla estaría mostrando el general.

  `conocidos` ({ clienteId, precios }): los que ya trajo el servidor. En un pedido
  para otra ubicación el cliente es de la cartera del destino y su lista no se puede
  leer desde aquí (0059); buscar_cliente_por_rtn() la devuelve al identificarlo.
*/
export function usePreciosDeCliente({ clienteId, ubicacionId = null, sinConexion = false, copia = null, conocidos = null }) {
  const [resultado, setResultado] = useState({ clave: null, precios: SIN_PRECIOS, fallo: false })
  const clave = clienteId ? `${clienteId}|${ubicacionId || ""}` : null

  const yaConocidos = Boolean(clienteId) && conocidos?.clienteId === clienteId

  useEffect(() => {
    if (!clienteId || sinConexion || yaConocidos) return undefined

    let vigente = true

    void traerPreciosDeCliente(clienteId, ubicacionId).then(
      (precios) => {
        if (vigente) setResultado({ clave: `${clienteId}|${ubicacionId || ""}`, precios, fallo: false })
      },
      () => {
        if (vigente) setResultado({ clave: `${clienteId}|${ubicacionId || ""}`, precios: SIN_PRECIOS, fallo: true })
      }
    )

    return () => {
      vigente = false
    }
  }, [clienteId, ubicacionId, sinConexion, yaConocidos])

  if (!clienteId) return { precios: SIN_PRECIOS, cargando: false, fallo: false }

  if (yaConocidos && !sinConexion) return { precios: conocidos.precios, cargando: false, fallo: false }

  if (sinConexion) {
    return { precios: copia?.preciosPorCliente?.[clienteId] || SIN_PRECIOS, cargando: false, fallo: false }
  }

  if (resultado.clave !== clave) return { precios: SIN_PRECIOS, cargando: true, fallo: false }

  return { precios: resultado.precios, cargando: false, fallo: resultado.fallo }
}
