import { useState } from "react"

import { buscarClientePorRtn, textoDeLaBusqueda } from "../../lib/api/carteras"

/*
  En un pedido para otra ubicación el cliente es de la cartera de la ubicación que
  factura (0059), y desde aquí no se ve. Se identifica con su RTN exacto: la base
  devuelve solo su id, nombre, RTN y precios especiales, no lo agrega a esta cartera
  y anota la consulta. Así el pedido conserva el cliente original y sus precios, sin
  duplicarlo ni exponer el resto de la cartera ajena.
*/
function ClienteDelDestino({ destinoId, onIdentificado }) {
  const [rtn, setRtn] = useState("")
  const [mensaje, setMensaje] = useState(null)
  const [buscando, setBuscando] = useState(false)

  const buscar = async () => {
    if (buscando || !rtn.trim() || !destinoId) return

    setBuscando(true)
    setMensaje(null)

    try {
      const resultado = await buscarClientePorRtn(rtn, destinoId)

      setMensaje({ texto: textoDeLaBusqueda(resultado), error: resultado?.estado !== "encontrado" })

      if (resultado?.estado === "encontrado") onIdentificado(resultado.cliente, resultado.precios || {})
    } catch (fallo) {
      setMensaje({ texto: fallo.message, error: true })
    } finally {
      setBuscando(false)
    }
  }

  return (
    <div className="field pos-campo">
      <label htmlFor="pos-rtn-cliente-destino">Cliente de la ubicación que factura (RTN)</label>

      <div className="pos-cliente-destino">
        <input
          id="pos-rtn-cliente-destino"
          inputMode="numeric"
          autoComplete="off"
          value={rtn}
          disabled={!destinoId}
          onChange={(evento) => setRtn(evento.target.value)}
          onKeyDown={(evento) => {
            if (evento.key === "Enter") {
              evento.preventDefault()
              void buscar()
            }
          }}
        />

        <button type="button" className="btn btn-secondary btn-sm" onClick={buscar} disabled={buscando || !rtn.trim() || !destinoId}>
          {buscando ? "Buscando…" : "Identificar"}
        </button>
      </div>

      {mensaje && (
        <p className={mensaje.error ? "pos-aviso-precios is-error" : "pos-aviso-precios"} role={mensaje.error ? "alert" : "status"}>
          {mensaje.texto}
        </p>
      )}
    </div>
  )
}

export default ClienteDelDestino
