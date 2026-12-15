import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { useAuth } from "../hooks/useAuth"
import { useAlVolverALaApp } from "../hooks/useAlVolverALaApp"
import { EVENTO_TRASLADOS_CAMBIARON } from "../hooks/useTrasladosPorRecibir"
import { CADA_CUANTO, EVENTO_REABASTECIMIENTO_CAMBIO, puedeTenerReabastecimiento } from "../hooks/useReabastecimiento"
import { traerResumen } from "../lib/api/reabastecimiento"
import { EVENTO_VENTAS_SINCRONIZADAS } from "../lib/sinConexion/eventos"
import { ReabastecimientoContext } from "./contexts"

/*
  Reabastecimiento (0064): si el usuario tiene el módulo y sus contadores, en un solo
  lugar para el menú, la página y «Nuevo producto». Una sola consulta para todos.

  El acceso lo decide la base por la ubicación asignada en cada consulta: se pregunta
  al abrir, al volver a la aplicación, cada minuto mientras está a la vista y con
  conexión, y cuando algo de esta misma pantalla cambió existencias o mínimos. Sin
  conexión no se consulta y la página lo dice: no se muestra lo último como si fuera
  actual. Si una consulta falla, se queda lo último que se supo con su hora.
*/
const SIN_ACCESO = { acceso: false }

export default function ReabastecimientoProvider({ children }) {
  const { user } = useAuth()
  const activo = puedeTenerReabastecimiento(user)
  const clave = activo ? `${user.id}|${user.role}|${user.locationId || ""}` : ""

  const [estado, setEstado] = useState({ clave: "", resumen: SIN_ACCESO, actualizadoEn: null, cargado: false })
  const ultima = useRef(0)
  const enCurso = useRef(0)

  /*
    Solo vale la respuesta de la última consulta pedida, y solo para este usuario. Si
    falla, se queda lo último que se supo de este usuario (con su hora); si no se supo
    nada, el módulo no se muestra.
  */
  const consultar = useCallback(() => {
    if (!clave || navigator.onLine === false) return Promise.resolve()

    const numero = ++ultima.current
    enCurso.current += 1

    return traerResumen()
      .then(
        (resumen) => {
          if (numero === ultima.current) setEstado({ clave, resumen, actualizadoEn: new Date(), cargado: true })
        },
        () => {
          if (numero === ultima.current) setEstado((actual) => (actual.clave === clave ? actual : { clave, resumen: SIN_ACCESO, actualizadoEn: null, cargado: true }))
        }
      )
      .finally(() => {
        enCurso.current -= 1
      })
  }, [clave])

  const consultarSiHaceFalta = useCallback(() => {
    if (enCurso.current === 0) void consultar()
  }, [consultar])

  useEffect(() => {
    if (!clave) return undefined

    void consultar()

    const reloj = window.setInterval(() => {
      if (document.visibilityState === "visible") consultarSiHaceFalta()
    }, CADA_CUANTO)

    const eventos = [EVENTO_REABASTECIMIENTO_CAMBIO, EVENTO_TRASLADOS_CAMBIARON, EVENTO_VENTAS_SINCRONIZADAS, "online"]
    eventos.forEach((nombre) => window.addEventListener(nombre, consultar))

    return () => {
      ultima.current += 1
      window.clearInterval(reloj)
      eventos.forEach((nombre) => window.removeEventListener(nombre, consultar))
    }
  }, [clave, consultar, consultarSiHaceFalta])

  useAlVolverALaApp(consultarSiHaceFalta, { activo: Boolean(clave) })

  const vigente = estado.clave === clave && clave !== ""

  const valor = useMemo(
    () => ({
      resumen: vigente ? estado.resumen : SIN_ACCESO,
      cargado: vigente && estado.cargado,
      actualizadoEn: vigente ? estado.actualizadoEn : null,
      recargar: consultar,
    }),
    [vigente, estado, consultar]
  )

  return <ReabastecimientoContext.Provider value={valor}>{children}</ReabastecimientoContext.Provider>
}
