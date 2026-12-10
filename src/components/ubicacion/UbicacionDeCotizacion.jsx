import { useState } from "react"

/*
  De qué ubicación es una cotización, en el historial del administrador (0059). Las
  anteriores a la 0059 no la tienen: se dicen «Ubicación no determinada» y el
  administrador la asigna una sola vez (la base no deja cambiarla después). Quien la
  creó no es una excepción: la ve quien esté en esa ubicación.
*/
function UbicacionDeCotizacion({ cotizacion, ubicaciones = [], onAsignar }) {
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState("")

  if (cotizacion.locationId) {
    const nombre = ubicaciones.find((u) => String(u.id) === String(cotizacion.locationId))?.name

    return nombre ? <span className="sale-anulacion">{nombre}</span> : null
  }

  const asignar = async (ubicacionId) => {
    if (!ubicacionId || enviando) return

    setEnviando(true)
    setError("")

    try {
      await onAsignar(cotizacion.id, ubicacionId)
    } catch (fallo) {
      setError(fallo.message)
    } finally {
      setEnviando(false)
    }
  }

  return (
    <span className="sale-anulacion">
      Ubicación no determinada ·{" "}
      <select
        className="filter-select"
        aria-label={`Asignar la ubicación de la cotización ${cotizacion.quoteNumber}`}
        value=""
        disabled={enviando}
        onChange={(event) => asignar(event.target.value)}
      >
        <option value="">Asignar ubicación…</option>
        {ubicaciones.map((u) => (
          <option key={u.id} value={u.id}>
            {u.name}
          </option>
        ))}
      </select>
      {error && <span role="alert"> {error}</span>}
    </span>
  )
}

export default UbicacionDeCotizacion
