import { useCallback, useEffect, useState } from "react"

import { traerClientesParaPedido } from "../lib/api/pedidos"

const NINGUNO = []

// La base explica por qué no se puede pedir a ese destino (PI002, PI003, 42501…); un fallo
// de red o desconocido no dice nada útil: basta con invitar a reintentar.
const SIN_EXPLICACION = new Set(["desconocido", "sin-respuesta"])
const detalleDe = (problema) =>
  problema?.motivo && !SIN_EXPLICACION.has(problema.motivo) && problema.message
    ? problema.message
    : "Revisa la conexión e inténtalo de nuevo."

/*
  La cartera activa de la ubicación que factura un pedido (0060), para el selector de
  clientes del POS en «Enviar pedido». La decide la base: el mismo alcance para el
  administrador y el vendedor, y nunca los clientes de otra ubicación.

  Cada respuesta se guarda con el destino que la pidió: si el destino cambia mientras
  una consulta viaja, la respuesta tardía no se muestra. `listo` distingue una cartera
  vacía (listo, sin clientes) de una que todavía carga o que falló (`error`).
*/
export function useClientesDelDestino(destinoId) {
  const [resultado, setResultado] = useState({ clave: null, clientes: NINGUNO, error: "" })
  const [vuelta, setVuelta] = useState(0)
  const clave = destinoId ? `${destinoId}|${vuelta}` : null

  useEffect(() => {
    if (!destinoId) return undefined

    let vigente = true

    void traerClientesParaPedido(destinoId).then(
      (clientes) => {
        if (vigente) setResultado({ clave, clientes, error: "" })
      },
      (problema) => {
        if (vigente) setResultado({ clave, clientes: NINGUNO, error: detalleDe(problema) })
      }
    )

    return () => {
      vigente = false
    }
  }, [clave, destinoId])

  const recargar = useCallback(() => setVuelta((n) => n + 1), [])

  if (!destinoId) return { clientes: NINGUNO, cargando: false, listo: false, error: "", recargar }

  if (resultado.clave !== clave) return { clientes: NINGUNO, cargando: true, listo: false, error: "", recargar }

  return {
    clientes: resultado.clientes,
    cargando: false,
    listo: !resultado.error,
    error: resultado.error,
    recargar,
  }
}
