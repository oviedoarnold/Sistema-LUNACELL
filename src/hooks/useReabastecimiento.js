import { useContext } from "react"

import { ReabastecimientoContext } from "../context/contexts"
import { ROLES } from "../context/permissions"

/*
  Reabastecimiento (0064): el resumen que consulta ReabastecimientoProvider, para el
  menú, la página y «Nuevo producto». Quien cambia existencias o mínimos desde esta
  pantalla avisa con avisarCambioDeReabastecimiento para no esperar al minuto.
*/
export const EVENTO_REABASTECIMIENTO_CAMBIO = "lunacell:reabastecimiento-cambio"
export const CADA_CUANTO = 60000
export const avisarCambioDeReabastecimiento = () => window.dispatchEvent(new Event(EVENTO_REABASTECIMIENTO_CAMBIO))

// El contador y la sesión sin conexión no tienen el módulo: ni se pregunta.
export function puedeTenerReabastecimiento(user) {
  return Boolean(user) && !user.sinConexion && !user.debeCambiar && user.role !== ROLES.CONTADOR
}

const SIN_PROVEEDOR = { resumen: { acceso: false }, cargado: true, actualizadoEn: null, recargar: () => {} }

// Sin proveedor (pruebas de otras pantallas) el módulo simplemente no existe.
export function useReabastecimiento() {
  return useContext(ReabastecimientoContext) || SIN_PROVEEDOR
}

export default useReabastecimiento
