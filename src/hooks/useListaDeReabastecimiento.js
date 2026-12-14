import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"

import { traerNecesidades } from "../lib/api/reabastecimiento"

/*
  La lista de Reabastecimiento de todas las ubicaciones que el usuario ve (la base
  decide cuáles). Se vuelve a pedir cada vez que el resumen del menú se actualiza
  (marca), así la página y el contador nunca cuentan cosas distintas por mucho rato.
  Solo vale la respuesta de la última consulta.
*/
export function useListaDeReabastecimiento({ clave, marca }) {
  const [estado, setEstado] = useState({ clave: "", filas: [], cargando: true, error: "", actualizadoEn: null })
  const ultima = useRef(0)

  const cargar = useCallback(() => {
    if (!clave) return Promise.resolve()

    const numero = ++ultima.current

    return traerNecesidades(null).then(
      (filas) => {
        if (numero === ultima.current) setEstado({ clave, filas, cargando: false, error: "", actualizadoEn: new Date() })
      },
      (e) => {
        if (numero !== ultima.current) return

        setEstado((actual) =>
          actual.clave === clave
            ? { ...actual, cargando: false, error: e.message }
            : { clave, filas: [], cargando: false, error: e.message, actualizadoEn: null }
        )
      }
    )
  }, [clave])

  useEffect(() => {
    void cargar()
  }, [cargar, marca])

  useEffect(() => () => {
    ultima.current += 1
  }, [])

  const vigente = estado.clave === clave

  return {
    filas: vigente ? estado.filas : [],
    cargando: !vigente || estado.cargando,
    error: vigente ? estado.error : "",
    actualizadoEn: vigente ? estado.actualizadoEn : null,
    recargar: cargar,
  }
}

const suscribirConexion = (avisar) => {
  window.addEventListener("online", avisar)
  window.addEventListener("offline", avisar)

  return () => {
    window.removeEventListener("online", avisar)
    window.removeEventListener("offline", avisar)
  }
}

// Si el navegador dice que hay conexión. Sin ella la lista no se presenta como actual.
export function useEnLinea() {
  return useSyncExternalStore(
    suscribirConexion,
    () => navigator.onLine !== false,
    () => true
  )
}
