import { useEffect, useState } from "react"

import { hayCancelacionDeTraslados } from "../lib/api/traslados"

/*
  Si la base ya tiene la 0072: cancelar traslados y el permiso «Eliminar
  productos». Mientras no se sabe, o si la base no la tiene, es falso y la
  pantalla no ofrece lo nuevo: la aplicación sigue funcionando como antes.

  `activo` en falso no consulta (por ejemplo, sin conexión).
*/
export function useCancelacionDeTraslados(activo = true) {
  const [instalada, setInstalada] = useState(false)

  useEffect(() => {
    if (!activo) return undefined

    let vigente = true

    hayCancelacionDeTraslados()
      .then((si) => vigente && setInstalada(si))
      .catch(() => vigente && setInstalada(false))

    return () => {
      vigente = false
    }
  }, [activo])

  return activo && instalada
}

export default useCancelacionDeTraslados
