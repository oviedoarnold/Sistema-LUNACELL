import { useCallback, useEffect, useState } from "react"

import { traerPreciosDeCliente } from "../lib/api/preciosPorCliente"
import { traerPreciosDePedido } from "../lib/api/pedidos"

const SIN_PRECIOS = {}

/*
  Los precios especiales del cliente elegido en el POS que valen en la ubicación que
  factura: { productoId: precio }, el de esa ubicación sobre el general (0059).

    · Vender aquí: factura la ubicación del usuario (`ubicacionId`). Sin conexión salen
      de la copia local, que los trae ya calculados para su ubicación.
    · Enviar pedido (`destinoId`): factura el destino. Su lista no se puede leer desde
      el origen; la da precios_de_pedido() (0060), que exige que el cliente sea de la
      cartera del destino. Es el mismo precio que guardará entregar_pedido().

  Mientras cargan, o si no se pudieron leer, no se puede facturar: el servidor cobraría
  el precio especial y la pantalla estaría mostrando el general. `recargar` los vuelve a
  pedir (por ejemplo, si al revalidar antes de enviar el servidor ya tiene otros).
*/
export function usePreciosDeCliente({ clienteId, ubicacionId = null, destinoId = null, sinConexion = false, copia = null }) {
  const [resultado, setResultado] = useState({ clave: null, precios: SIN_PRECIOS, fallo: false })
  const [vuelta, setVuelta] = useState(0)
  const alcance = destinoId ? `pedido:${destinoId}` : `venta:${ubicacionId || ""}`
  const clave = clienteId ? `${clienteId}|${alcance}|${vuelta}` : null

  useEffect(() => {
    if (!clienteId || sinConexion) return undefined

    let vigente = true
    const pedir = destinoId ? traerPreciosDePedido(clienteId, destinoId) : traerPreciosDeCliente(clienteId, ubicacionId)

    void pedir.then(
      (precios) => {
        if (vigente) setResultado({ clave, precios, fallo: false })
      },
      () => {
        if (vigente) setResultado({ clave, precios: SIN_PRECIOS, fallo: true })
      }
    )

    return () => {
      vigente = false
    }
  }, [clave, clienteId, ubicacionId, destinoId, sinConexion])

  const recargar = useCallback(() => setVuelta((n) => n + 1), [])

  if (!clienteId) return { precios: SIN_PRECIOS, cargando: false, fallo: false, recargar }

  if (sinConexion) {
    return { precios: copia?.preciosPorCliente?.[clienteId] || SIN_PRECIOS, cargando: false, fallo: false, recargar }
  }

  if (resultado.clave !== clave) return { precios: SIN_PRECIOS, cargando: true, fallo: false, recargar }

  return { precios: resultado.precios, cargando: false, fallo: resultado.fallo, recargar }
}
