import { useState } from "react"

import FormField from "../forms/FormField"
import { asociarClienteAUbicacion, desasociarClienteDeUbicacion } from "../../lib/api/carteras"

/*
  En qué ubicaciones está el cliente (0059), dentro de su ficha. Solo la ve el
  administrador: asigna el cliente a otra ubicación o lo quita de una, con motivo.
  Quitarlo no borra nada (facturas, saldos, pagos y precios siguen igual) y la base
  lo impide si en esa ubicación tiene saldo inicial o facturas a crédito pendientes.
  Cada cambio se guarda en el acto y queda en la bitácora.
*/
function CarteraDelCliente({ clienteId, ubicacionesDelCliente = [], ubicaciones = [], onCambio }) {
  const [nueva, setNueva] = useState("")
  const [quitando, setQuitando] = useState(null)
  const [motivo, setMotivo] = useState("")
  const [aviso, setAviso] = useState("")
  const [enviando, setEnviando] = useState(false)

  const nombreDe = (id) => ubicaciones.find((u) => String(u.id) === String(id))?.name || "Ubicación"
  const disponibles = ubicaciones.filter((u) => u.active !== false && !ubicacionesDelCliente.includes(u.id))

  const hacer = async (operacion) => {
    setEnviando(true)
    setAviso("")

    try {
      await operacion()
      setQuitando(null)
      setMotivo("")
      setNueva("")
      await onCambio?.()
    } catch (fallo) {
      setAviso(fallo.message)
    } finally {
      setEnviando(false)
    }
  }

  return (
    <section className="precios-especiales" aria-labelledby="cartera-del-cliente-titulo">
      <h3 id="cartera-del-cliente-titulo" className="precios-especiales-titulo">Ubicaciones de la cartera</h3>

      {aviso && (
        <p className="precios-especiales-aviso" role="alert">
          {aviso}
        </p>
      )}

      {ubicacionesDelCliente.length === 0 ? (
        <p className="precios-especiales-nota">Sin ubicación asignada: ningún vendedor lo ve hasta que lo asignes.</p>
      ) : (
        <ul className="precios-especiales-lista">
          {ubicacionesDelCliente.map((id) => (
            <li key={id}>
              <div className="precios-especiales-producto">
                <strong>{nombreDe(id)}</strong>
              </div>

              {quitando === id ? (
                <div className="form-grid">
                  <FormField etiqueta={`Motivo para quitarlo de ${nombreDe(id)}`} ancho="full">
                    <input id={`cartera-motivo-${id}`} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
                  </FormField>

                  <div className="row-actions">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setQuitando(null)} disabled={enviando}>
                      Cancelar
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={enviando || !motivo.trim()}
                      onClick={() => hacer(() => desasociarClienteDeUbicacion(clienteId, id, motivo))}
                    >
                      Quitar de la cartera
                    </button>
                  </div>
                </div>
              ) : (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setQuitando(id)} disabled={enviando}>
                  Quitar
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {disponibles.length > 0 && (
        <div className="form-grid">
          <FormField etiqueta="Asignar a otra ubicación">
            <select id="cartera-nueva-ubicacion" value={nueva} onChange={(e) => setNueva(e.target.value)}>
              <option value="">Elige una ubicación</option>
              {disponibles.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </FormField>

          <div className="row-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={enviando || !nueva}
              onClick={() => hacer(() => asociarClienteAUbicacion(clienteId, nueva))}
            >
              Asignar
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

export default CarteraDelCliente
