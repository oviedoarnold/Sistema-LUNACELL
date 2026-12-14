import { useCallback, useEffect, useState } from "react"

import { traerPedidosAbiertos } from "../lib/api/pedidos"

const VACIO = { consolidados: [], pedidos: [] }

/*
  Los pedidos abiertos del cliente en la ubicación que factura (0061), para «Agregar a
  un pedido existente» en «Enviar pedido»: sus consolidados abiertos y sus envíos
  individuales pendientes. Solo se consulta con `activo` (cuando se va a elegir).

  La respuesta se guarda con el destino y el cliente que la pidieron: si cambian
  mientras viaja, la respuesta tardía no se muestra.
*/
export function usePedidosAbiertos(destinoId, clienteId, activo) {
  const [resultado, setResultado] = useState({ clave: null, abiertos: VACIO, error: "" })
  const [vuelta, setVuelta] = useState(0)
  const clave = activo && destinoId && clienteId ? `${destinoId}|${clienteId}|${vuelta}` : null

  useEffect(() => {
    if (!clave) return undefined

    let vigente = true

    void traerPedidosAbiertos(destinoId, clienteId).then(
      (abiertos) => {
        if (vigente) setResultado({ clave, abiertos, error: "" })
      },
      (problema) => {
        const sinExplicacion = !problema?.motivo || problema.motivo === "desconocido" || problema.motivo === "sin-respuesta"

        if (vigente) setResultado({ clave, abiertos: VACIO, error: sinExplicacion ? "Revisa la conexión e inténtalo de nuevo." : problema.message })
      }
    )

    return () => {
      vigente = false
    }
  }, [clave, destinoId, clienteId])

  const recargar = useCallback(() => setVuelta((n) => n + 1), [])

  if (!clave) return { opciones: [], cargando: false, error: "", recargar }
  if (resultado.clave !== clave) return { opciones: [], cargando: true, error: "", recargar }

  return { opciones: [...resultado.abiertos.consolidados, ...resultado.abiertos.pedidos], cargando: false, error: resultado.error, recargar }
}
