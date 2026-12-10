import { useState } from "react"

import FormField from "../forms/FormField"
import ModalShell from "../forms/ModalShell"
import { buscarClientePorRtn, textoDeLaBusqueda } from "../../lib/api/carteras"

/*
  Traer a la cartera propia un cliente que ya existe en otra ubicación (0059), solo
  con su RTN exacto. No hay búsqueda por nombre ni por teléfono: así no se puede
  recorrer la cartera ajena. Sin RTN, o si hay más de un cliente con él, lo resuelve
  el administrador. La base limita las búsquedas por hora y anota cada una.
*/
function VincularPorRtn({ onCerrar, onVinculado }) {
  const [rtn, setRtn] = useState("")
  const [resultado, setResultado] = useState(null)
  const [error, setError] = useState("")
  const [buscando, setBuscando] = useState(false)

  const buscar = async (event) => {
    event?.preventDefault()

    if (buscando) return

    setBuscando(true)
    setError("")
    setResultado(null)

    try {
      const respuesta = await buscarClientePorRtn(rtn)

      setResultado(respuesta)

      if (respuesta?.estado === "vinculado" || respuesta?.estado === "ya_en_cartera") await onVinculado?.(respuesta.cliente)
    } catch (fallo) {
      setError(fallo.message)
    } finally {
      setBuscando(false)
    }
  }

  return (
    <ModalShell
      titulo="Agregar cliente existente por RTN"
      onCerrar={onCerrar}
      acciones={
        <>
          <button type="button" className="btn btn-secondary" onClick={onCerrar}>
            Cerrar
          </button>
          <button type="button" className="btn btn-primary" onClick={buscar} disabled={buscando || !rtn.trim()}>
            {buscando ? "Buscando…" : "Buscar"}
          </button>
        </>
      }
    >
      <form onSubmit={buscar}>
        <FormField
          etiqueta="RTN del cliente"
          ayuda="El RTN completo, de 13 o 14 dígitos. Si el cliente ya existe en otra ubicación, queda también en la tuya."
          error={error}
          ancho="full"
        >
          <input id="vincular-rtn" inputMode="numeric" autoComplete="off" value={rtn} onChange={(e) => setRtn(e.target.value)} />
        </FormField>
      </form>

      {resultado && (
        <p className="precios-especiales-nota" role="status">
          {textoDeLaBusqueda(resultado)}
        </p>
      )}
    </ModalShell>
  )
}

export default VincularPorRtn
