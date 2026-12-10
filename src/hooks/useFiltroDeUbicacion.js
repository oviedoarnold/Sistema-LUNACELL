import { useCallback, useState } from "react"

import { useAuth } from "./useAuth"

export const TODAS_LAS_UBICACIONES = "todas"
export const SIN_UBICACION = "sin-ubicacion"

/*
  El filtro de ubicación del administrador (0059). Ve todo, pero empieza en su
  ubicación; puede elegir otra o «Todas las ubicaciones». Sin ubicación propia
  empieza en todas (y la pantalla lo avisa). No cambia su ubicación operativa: solo
  qué se muestra. Al vendedor no se le ofrece: la base ya le da solo lo suyo, y
  `filtrar` le devuelve la lista tal cual.

  `ubicacionDe` dice de qué ubicación (o ubicaciones) es cada fila; SIN_UBICACION
  elige las que no tienen (cotizaciones anteriores a la 0059, clientes sin cartera).
*/
export function useFiltroDeUbicacion() {
  const { user, isAdmin } = useAuth()
  const propia = user?.locationId || ""
  const [elegida, setElegida] = useState(null)

  const ubicacion = isAdmin ? (elegida ?? (propia || TODAS_LAS_UBICACIONES)) : null

  const filtrar = useCallback(
    (lista, ubicacionDe = (fila) => fila.locationId) => {
      if (!ubicacion || ubicacion === TODAS_LAS_UBICACIONES) return lista

      // Una fila puede ser de varias ubicaciones (un cliente en varias carteras).
      const ubicacionesDe = (fila) => [ubicacionDe(fila)].flat().filter(Boolean).map(String)

      if (ubicacion === SIN_UBICACION) return lista.filter((fila) => ubicacionesDe(fila).length === 0)

      return lista.filter((fila) => ubicacionesDe(fila).includes(String(ubicacion)))
    },
    [ubicacion]
  )

  return {
    visible: Boolean(isAdmin),
    ubicacion,
    propia,
    elegir: setElegida,
    sinUbicacionPropia: Boolean(isAdmin) && !propia,
    filtrar,
  }
}
