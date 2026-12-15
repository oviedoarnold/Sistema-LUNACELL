import { useCallback, useRef, useState } from "react"

import { guardarMinimo } from "../lib/api/reabastecimiento"
import { leerMinimo } from "../utils/reabastecimiento"
import { avisarCambioDeReabastecimiento, useReabastecimiento } from "./useReabastecimiento"

/*
  El stock mínimo de Reabastecimiento (0064) dentro de «Nuevo producto».

  Es el mínimo de UNA ubicación: la del vendedor, o para el administrador la ubicación
  elegida para la existencia si está habilitada. En una ubicación no habilitada no se
  ofrece. Vacío es «configurarlo después» y el producto queda «Sin configurar».

  Se guarda justo después de crear el producto (alCrear). Si falla, el producto y su
  existencia ya quedaron: se dice qué faltó y dónde terminarlo, sin crearlo otra vez.
  Un reintento con el mismo valor no duplica nada (la base responde «sin cambios»).
*/
export function useMinimoDelAlta({ esNuevo, ubicacionId }) {
  const { resumen } = useReabastecimiento()
  const [texto, setTexto] = useState("")
  const resultado = useRef(null)

  let ubicacion = null

  if (esNuevo && resumen.acceso) {
    ubicacion = resumen.administrador ? resumen.ubicaciones.find((u) => u.id === ubicacionId) || null : resumen.propia
  }

  const lectura = leerMinimo(texto)
  const valor = ubicacion && lectura.valido ? lectura.valor : null

  const reiniciar = useCallback(() => {
    setTexto("")
    resultado.current = null
  }, [])

  /*
    No lanza nunca: deja el resultado para después de guardar. Se llama con el id del
    producto ya creado.
  */
  const alCrear = useCallback(
    async (productoId) => {
      resultado.current = null

      if (valor === null) return

      try {
        await guardarMinimo({ productoId, ubicacionId: ubicacion.id, minimo: valor, version: null })
        resultado.current = { ok: true, ubicacion: ubicacion.name, minimo: valor }
      } catch (e) {
        resultado.current = { ok: false, ubicacion: ubicacion.name, mensaje: e.message }
      }
    },
    [valor, ubicacion]
  )

  // Lo que pasó con el mínimo en el último alta, y se avisa al menú.
  const tomarResultado = useCallback(() => {
    const r = resultado.current

    resultado.current = null
    avisarCambioDeReabastecimiento()

    return r
  }, [])

  return {
    ubicacion,
    texto,
    setTexto,
    valido: !ubicacion || lectura.valido,
    alCrear: valor === null ? null : alCrear,
    reiniciar,
    tomarResultado,
  }
}

export default useMinimoDelAlta
