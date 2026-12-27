import { useCallback, useState } from "react"

import { guardarPapel, leerPapel } from "../utils/papelDeFactura"

// La preferencia de papel de este dispositivo, leída una vez y guardada al cambiarla.
export function usePapelDeFactura() {
  const [papel, setPapel] = useState(leerPapel)

  const cambiarPapel = useCallback((nuevo) => setPapel(guardarPapel(nuevo)), [])

  return [papel, cambiarPapel]
}
