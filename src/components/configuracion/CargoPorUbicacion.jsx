import { useContext, useEffect, useState } from "react"
import Swal from "sweetalert2"

import { LocationsContext } from "../../context/contexts"
import { useAuth } from "../../hooks/useAuth"
import { traerCambiosDeCargoPorUbicacion } from "../../lib/api/ubicaciones"
import { getLocationTypeLabel } from "../../utils/locations"
import { etiquetaDelMedio, textoDePorcentaje } from "../../utils/mediosDePago"
import { fechaYHoraEnHonduras } from "../../utils/reporteDiario"

/*
  Dónde se cobra el porcentaje adicional (0067), ubicación por ubicación.

  Los porcentajes son los de la empresa; el interruptor solo decide dónde se
  cobran. Lo cambia solo un administrador, y la base lo vuelve a comprobar: a quien
  no lo es se lo rechaza aunque llegara a enviar. Cada cambio queda en el historial
  con quién, cuándo, qué ubicación, el valor anterior y el nuevo. Lo ya cobrado
  conserva su cargo.

  Sin la 0067 la base no tiene la marca: no se muestra nada y se cobra en todas.
*/

const porcentajesDe = (cargos) =>
  ["tarjeta", "enlace"]
    .filter((medio) => typeof cargos?.[medio] === "number")
    .map((medio) => `${etiquetaDelMedio(medio)} ${textoDePorcentaje(cargos[medio])}`)
    .join(", ")

function CargoPorUbicacion({ cargos }) {
  const { locations = [], cambiarCargoDeUbicacion } = useContext(LocationsContext) || {}
  const { isAdmin } = useAuth()

  const [cambiando, setCambiando] = useState(null)
  const [cambios, setCambios] = useState([])
  // Sube al guardar, para volver a leer el historial.
  const [version, setVersion] = useState(0)

  const disponible = locations.some((u) => u.cargoConfigurable)
  const activas = locations.filter((u) => u.active)

  useEffect(() => {
    if (!isAdmin || !disponible) return

    let vigente = true

    traerCambiosDeCargoPorUbicacion()
      .then((lista) => {
        if (vigente) setCambios(lista)
      })
      .catch(() => {})

    return () => {
      vigente = false
    }
  }, [isAdmin, disponible, version])

  if (!disponible) return null

  const nombreDe = (id) => locations.find((u) => String(u.id) === String(id))?.name || "Ubicación"

  const cambiar = async (ubicacion) => {
    if (!isAdmin || cambiando) return

    const cobrara = !ubicacion.chargesFee
    const porcentajes = porcentajesDe(cargos)

    const respuesta = await Swal.fire({
      icon: "question",
      title: cobrara
        ? `¿Cobrar el porcentaje adicional en «${ubicacion.name}»?`
        : `¿Dejar de cobrar el porcentaje adicional en «${ubicacion.name}»?`,
      text: cobrara
        ? `Las ventas, abonos y pedidos que se cobren desde ahora ahí con tarjeta o enlace llevarán el porcentaje adicional${porcentajes ? ` (${porcentajes})` : ""}. Lo ya cobrado no cambia.`
        : "Las ventas, abonos y pedidos que se cobren desde ahora ahí con tarjeta o enlace no llevarán el porcentaje adicional. Lo ya cobrado conserva su cargo.",
      showCancelButton: true,
      confirmButtonText: cobrara ? "Sí, cobrarlo" : "Sí, dejar de cobrarlo",
      cancelButtonText: "Volver",
    })

    if (!respuesta.isConfirmed) return

    setCambiando(ubicacion.id)

    try {
      await cambiarCargoDeUbicacion(ubicacion.id, cobrara)
      setVersion((v) => v + 1)

      Swal.fire({
        icon: "success",
        title: "Guardado",
        text: cobrara
          ? `«${ubicacion.name}» cobra el porcentaje adicional.`
          : `«${ubicacion.name}» ya no cobra el porcentaje adicional.`,
      })
    } catch (error) {
      Swal.fire({ icon: "error", title: "No se guardó el cambio", text: error.message })
    } finally {
      setCambiando(null)
    }
  }

  return (
    <div className="config-subseccion">
      <h3 className="config-subtitulo">Dónde se cobra</h3>

      <p className="config-descripcion">
        Los porcentajes son los mismos para toda la empresa. Aquí se decide en qué ubicaciones se cobran: donde está
        apagado, tarjeta y enlace no suman nada.
      </p>

      <ul className="config-cargo-ubicaciones" aria-label="Ubicaciones que cobran el porcentaje adicional">
        {activas.map((u) => (
          <li key={u.id}>
            <label className="config-cargo-ubicacion">
              <span className="config-cargo-nombre">
                {u.name}
                <span className="config-cargo-tipo">{getLocationTypeLabel(u.type)}</span>
              </span>

              <span className="config-cargo-interruptor">
                <input
                  type="checkbox"
                  role="switch"
                  checked={u.chargesFee}
                  disabled={!isAdmin || Boolean(cambiando)}
                  aria-label={`Cobra el porcentaje adicional en ${u.name}`}
                  onChange={() => cambiar(u)}
                />
                <span aria-hidden="true">{u.chargesFee ? "Cobra" : "No cobra"}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>

      {!isAdmin && <p className="config-descripcion config-nota">Solo un administrador puede cambiarlo.</p>}

      {isAdmin && cambios.length > 0 && (
        <ul className="config-historial" aria-label="Últimos cambios de dónde se cobra el porcentaje adicional">
          {cambios.map((c) => (
            <li key={c.id}>
              <span>{fechaYHoraEnHonduras(c.en)}</span>
              <span>
                {nombreDe(c.ubicacionId)}: {c.cobraba ? "cobraba" : "no cobraba"} → {c.cobra ? "cobra" : "no cobra"}
              </span>
              <span>{c.por}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default CargoPorUbicacion
